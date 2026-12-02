import {
    Cartesian3,
    Cartographic,
    Ellipsoid,
    PerspectiveFrustum,
    Math as CesiumMath,
    type Camera,
    type Scene,
} from 'cesium';
import { QuadtreeTile } from './quadtree-tile';
import type {
    QuadtreePrimitiveOptions,
    QuadtreePrimitiveStats,
    QuadtreeTileBounds,
} from './types';

interface TraversalDetails {
    /** 子树中本次选中的所有瓦片是否都可渲染。 */
    allRenderable: boolean;
    /** 子树中是否有任何瓦片进入渲染队列。 */
    anyRenderable: boolean;
}

/**
 * 经纬度四叉树瓦片调度器（参考 Cesium QuadtreePrimitive 的算法思想实现）。
 *
 * 地球表面按经纬度剖分为四叉树瓦片：第 0 层两个根瓦片（东、西半球），
 * 每个瓦片「田字格」四分为四个子瓦片、层级 +1。每帧调度流程：
 *
 * 1. 根瓦片按相机距离由近到远排序后开始遍历；
 * 2. 每个瓦片计算屏幕空间误差（LOD 判据），公式：
 *    `error = maxGeometricError × height / (distance × sseDenominator)`，
 *    其中 `sseDenominator = 2 × tan(fovy / 2)`；
 * 3. 误差满足阈值 → 进入渲染队列；不满足 → 细分到四个子瓦片继续遍历；
 * 4. 子瓦片数据未就绪 → 先渲染当前瓦片「凑合」，子级排入加载队列等待接替；
 * 5. 不可见（距离过远/背面）的瓦片被剔除。
 *
 * 数据加载由业务方通过 `loadTile` 回调完成，加载完成后调用
 * `tile.markRenderable()`；渲染队列通过 `tilesToRender` / `onTileSelected` 消费。
 */
export class QuadtreePrimitive {
    /** 允许的最大屏幕空间误差（像素），默认 2。 */
    maximumScreenSpaceError: number;
    /** 瓦片缓存上限，默认 100。 */
    tileCacheSize: number;
    /** 等待后代加载的上限，超过则只加载当前瓦片，默认 20。 */
    loadingDescendantLimit: number;
    /** 是否预加载渲染瓦片的祖先，默认 true。 */
    preloadAncestors: boolean;
    /** 是否预加载被剔除瓦片的兄弟，默认 false。 */
    preloadSiblings: boolean;
    /** 最大剖分层级，默认 22。 */
    maxLevel: number;

    private readonly _scene: Scene;
    private readonly _ellipsoid: Ellipsoid;
    private readonly _loadTimeSlice: number;
    private readonly _maxVisibleDistance: number;
    private readonly _getLevelMaximumGeometricError: (level: number) => number;
    private readonly _canRefine: (tile: QuadtreeTile) => boolean;
    private readonly _computeTileLoadPriority?: (tile: QuadtreeTile) => number;
    private readonly _loadTile?: (tile: QuadtreeTile) => void;
    private readonly _onTileCreate?: (tile: QuadtreeTile) => void;
    private readonly _onTileEvict?: (tile: QuadtreeTile) => void;
    private readonly _onTileSelected?: (tiles: readonly QuadtreeTile[]) => void;

    private _levelZeroTiles?: QuadtreeTile[];
    private readonly _tileCache = new Map<string, QuadtreeTile>();
    private readonly _tilesToRender: QuadtreeTile[] = [];
    private readonly _tileLoadQueueHigh: QuadtreeTile[] = [];
    private readonly _tileLoadQueueMedium: QuadtreeTile[] = [];
    private readonly _tileLoadQueueLow: QuadtreeTile[] = [];
    private readonly _queuedThisFrame = new Set<QuadtreeTile>();
    private readonly _stats: QuadtreePrimitiveStats = {
        tilesVisited: 0,
        tilesCulled: 0,
        tilesRendered: 0,
        maxDepthVisited: 0,
        tilesWaitingForChildren: 0,
    };
    private _preRenderHandler?: () => void;
    private _destroyed = false;

    constructor(options: QuadtreePrimitiveOptions) {
        this._scene = options.scene;
        this._ellipsoid = options.ellipsoid ?? Ellipsoid.WGS84;
        this.maximumScreenSpaceError = options.maximumScreenSpaceError ?? 2;
        this.tileCacheSize = options.tileCacheSize ?? 100;
        this.loadingDescendantLimit = options.loadingDescendantLimit ?? 20;
        this.preloadAncestors = options.preloadAncestors ?? true;
        this.preloadSiblings = options.preloadSiblings ?? false;
        this.maxLevel = options.maxLevel ?? 22;
        this._loadTimeSlice = options.loadTimeSlice ?? 5;
        this._maxVisibleDistance = options.maxVisibleDistance ?? 20_000_000;
        this._getLevelMaximumGeometricError =
            options.getLevelMaximumGeometricError ??
            ((level: number) => this.defaultGeometricError(level));
        this._canRefine = options.canRefine ?? (() => true);
        this._computeTileLoadPriority = options.computeTileLoadPriority;
        this._loadTile = options.loadTile;
        this._onTileCreate = options.onTileCreate;
        this._onTileEvict = options.onTileEvict;
        this._onTileSelected = options.onTileSelected;

        if (options.autoUpdate !== false) {
            const handler = (): void => this.update();
            this._preRenderHandler = handler;
            this._scene.preRender.addEventListener(handler);
        }
    }

    /** 本帧进入渲染队列的瓦片（按由近到远排序，只读）。 */
    get tilesToRender(): readonly QuadtreeTile[] {
        return this._tilesToRender;
    }

    /** 最近一帧的调度统计。 */
    get stats(): Readonly<QuadtreePrimitiveStats> {
        return { ...this._stats };
    }

    /** 第 0 层根瓦片（调度开始后可用）。 */
    get levelZeroTiles(): readonly QuadtreeTile[] | undefined {
        return this._levelZeroTiles;
    }

    /** 默认几何误差：瓦片最大跨度（赤道半周长）按层级折半，单位米。 */
    defaultGeometricError(level: number): number {
        return (this._ellipsoid.maximumRadius * Math.PI) / Math.pow(2, level);
    }

    /** 从缓存获取指定瓦片，不存在时返回 undefined。 */
    getTile(level: number, x: number, y: number): QuadtreeTile | undefined {
        return this._tileCache.get(`${level}/${x}/${y}`);
    }

    /**
     * 执行一帧调度：划分瓦片、处理加载队列，并回调 onTileSelected。
     * autoUpdate 时由 scene.preRender 自动调用。
     */
    update(camera: Camera = this._scene.camera): void {
        if (this._destroyed) {
            throw new Error('[QuadtreePrimitive] 调度器已销毁。');
        }
        this.selectTilesForRendering(camera);
        this.processTileLoadQueue();
        this._onTileSelected?.(this._tilesToRender);
    }

    /** 清空全部瓦片与队列，下次调度从根层重建。 */
    invalidateAllTiles(): void {
        this._tileLoadQueueHigh.length = 0;
        this._tileLoadQueueMedium.length = 0;
        this._tileLoadQueueLow.length = 0;
        this._queuedThisFrame.clear();
        this._tilesToRender.length = 0;
        for (const tile of this._tileCache.values()) {
            this._onTileEvict?.(tile);
            tile.destroy();
        }
        this._tileCache.clear();
        this._levelZeroTiles = undefined;
    }

    /** 释放全部资源并解除场景事件监听；销毁后不可再使用。 */
    destroy(): void {
        if (this._destroyed) return;
        this.invalidateAllTiles();
        if (this._preRenderHandler) {
            this._scene.preRender.removeEventListener(this._preRenderHandler);
            this._preRenderHandler = undefined;
        }
        this._destroyed = true;
    }

    /** 是否已销毁。 */
    isDestroyed(): boolean {
        return this._destroyed;
    }

    // ------------------------------------------------------------------
    // 调度：selectTilesForRendering
    // ------------------------------------------------------------------

    private selectTilesForRendering(camera: Camera): void {
        const stats = this._stats;
        stats.tilesVisited = 0;
        stats.tilesCulled = 0;
        stats.tilesRendered = 0;
        stats.maxDepthVisited = 0;
        stats.tilesWaitingForChildren = 0;

        this._tilesToRender.length = 0;
        this._tileLoadQueueHigh.length = 0;
        this._tileLoadQueueMedium.length = 0;
        this._tileLoadQueueLow.length = 0;
        this._queuedThisFrame.clear();

        if (this._levelZeroTiles === undefined) {
            this._levelZeroTiles = this.createLevelZeroTiles();
        }

        // 根瓦片按相机位置由近到远排序（第 0 层不是整齐田字格，逐一定序）。
        const cameraCartographic = camera.positionCartographic;
        const levelZeroTiles = [...this._levelZeroTiles].sort((a, b) => {
            const da = this.distanceToCameraCartographic(a, cameraCartographic);
            const db = this.distanceToCameraCartographic(b, cameraCartographic);
            return da - db;
        });

        for (const tile of levelZeroTiles) {
            if (tile.needsLoading) {
                this.queueLoad(this._tileLoadQueueHigh, tile);
                stats.tilesWaitingForChildren++;
            } else {
                this.visitTile(tile, camera);
            }
        }

        // 兜底：相机处于极端位置（如贴地/背面视角）时根瓦片可能全部被剔除，
        // 此时渲染距离最近的根瓦片，保证画面始终有内容。
        if (this._tilesToRender.length === 0 && levelZeroTiles.length > 0) {
            const fallbackTile = levelZeroTiles[0];
            if (fallbackTile !== undefined) {
                this.addTileToRenderList(fallbackTile);
                this.queueLoad(this._tileLoadQueueHigh, fallbackTile);
            }
        }

        this.trimTileCache();
    }

    /** 计算瓦片中心到相机经纬度位置的粗略角距离（用于根层排序）。 */
    private distanceToCameraCartographic(
        tile: QuadtreeTile,
        cameraCartographic: Cartographic,
    ): number {
        const lon = tile.center.longitude - cameraCartographic.longitude;
        const lat = tile.center.latitude - cameraCartographic.latitude;
        return lon * lon + lat * lat;
    }

    private visitTile(tile: QuadtreeTile, camera: Camera): TraversalDetails {
        const stats = this._stats;
        stats.tilesVisited++;
        if (tile.level > stats.maxDepthVisited) {
            stats.maxDepthVisited = tile.level;
        }
        this.markTileRendered(tile);

        // 相机到瓦片中心的距离（米），SSE 与可见性共用。
        const centerCartesian = this._ellipsoid.cartographicToCartesian(
            tile.center,
        );
        tile.distanceToCamera = Cartesian3.distance(
            camera.positionWC,
            centerCartesian,
        );

        if (!this.computeVisibility(tile, camera, centerCartesian)) {
            stats.tilesCulled++;
            // 被剔除的根瓦片或启用 preloadSiblings 时以低优先级预载。
            if (tile.level === 0 || this.preloadSiblings) {
                this.queueLoad(this._tileLoadQueueLow, tile);
            }
            return { allRenderable: true, anyRenderable: false };
        }

        const meetsSse =
            this.computeScreenSpaceError(tile, camera) <
            this.maximumScreenSpaceError;

        if (meetsSse) {
            // 精度满足：直接渲染，未加载则以中优先级加载。
            this.addTileToRenderList(tile);
            this.queueLoad(this._tileLoadQueueMedium, tile);
            return { allRenderable: tile.renderable, anyRenderable: true };
        }

        const canRefine =
            tile.level < this.maxLevel && this._canRefine(tile);
        if (!canRefine) {
            // 无法继续细分：渲染当前瓦片并以高优先级加载（细化阻塞）。
            this.addTileToRenderList(tile);
            this.queueLoad(this._tileLoadQueueHigh, tile);
            return { allRenderable: tile.renderable, anyRenderable: true };
        }

        const children = tile.getChildren();
        const anyLoading = children.some((child) => child.needsLoading);
        if (anyLoading) {
            // 子级数据未就绪：先渲染当前瓦片「凑合」，子级排队加载等待接替。
            this.addTileToRenderList(tile);
            this.queueLoad(this._tileLoadQueueHigh, tile);
            for (const child of children) {
                this.queueLoad(this._tileLoadQueueMedium, child);
            }
            stats.tilesWaitingForChildren++;
            return { allRenderable: tile.renderable, anyRenderable: true };
        }

        // 子级全部就绪：按相机位置由近到远遍历。
        const firstRenderedIndex = this._tilesToRender.length;
        const details: TraversalDetails = {
            allRenderable: true,
            anyRenderable: false,
        };
        this.visitChildrenNearToFar(children, camera, details);

        if (this._tilesToRender.length === firstRenderedIndex) {
            // 后代全部被剔除：渲染当前瓦片兜底，避免出现空洞。
            this.addTileToRenderList(tile);
            details.allRenderable = tile.renderable;
            details.anyRenderable = true;
        } else if (this.preloadAncestors) {
            this.queueLoad(this._tileLoadQueueLow, tile);
        }
        return details;
    }

    /** 按相机所在象限决定遍历顺序，保证深度优先、由近到远。 */
    private visitChildrenNearToFar(
        children: [QuadtreeTile, QuadtreeTile, QuadtreeTile, QuadtreeTile],
        camera: Camera,
        details: TraversalDetails,
    ): void {
        const [southwest, southeast, northwest, northeast] = children;
        const cameraCartographic = camera.positionCartographic;
        let order: QuadtreeTile[];
        if (cameraCartographic.longitude < southwest.bounds.east) {
            if (cameraCartographic.latitude < southwest.bounds.north) {
                order = [southwest, southeast, northwest, northeast];
            } else {
                order = [northwest, southwest, northeast, southeast];
            }
        } else if (cameraCartographic.latitude < southwest.bounds.north) {
            order = [southeast, southwest, northeast, northwest];
        } else {
            order = [northeast, northwest, southeast, southwest];
        }
        for (const child of order) {
            const childDetails = this.visitTile(child, camera);
            details.allRenderable =
                details.allRenderable && childDetails.allRenderable;
            details.anyRenderable =
                details.anyRenderable || childDetails.anyRenderable;
        }
    }

    // ------------------------------------------------------------------
    // LOD 与可见性
    // ------------------------------------------------------------------

    /**
     * 屏幕空间误差：`maxGeometricError × height / (distance × sseDenominator)`。
     * 值小于 maximumScreenSpaceError 表示精度满足、无需继续细分。
     */
    computeScreenSpaceError(tile: QuadtreeTile, camera: Camera): number {
        const maxGeometricError = this._getLevelMaximumGeometricError(tile.level);
        const distance = tile.distanceToCamera;
        const height = this._scene.canvas?.clientHeight || 768;
        const sseDenominator = this.sseDenominator(camera);
        if (distance <= 0 || sseDenominator <= 0) {
            return Number.POSITIVE_INFINITY;
        }
        return (maxGeometricError * height) / (distance * sseDenominator);
    }

    /** 相机 `2 × tan(fovy / 2)`；非透视相机回退为 1。 */
    sseDenominator(camera: Camera): number {
        const frustum = camera.frustum;
        if (frustum instanceof PerspectiveFrustum) {
            return 2 * Math.tan((frustum.fovy ?? Math.PI / 3) / 2);
        }
        return 1;
    }

    /**
     * 简化可见性判定：
     * 1. 距离超过 maxVisibleDistance 剔除；
     * 2. 瓦片中心与相机的地心夹角不小于 90°（即瓦片中心不在相机所在半球的背面）。
     *
     * 注意：大瓦片的中心可能位于相机地平线之下但瓦片大部分仍可见，
     * 因此不使用严格的地平线切点判据，避免 level 0 根瓦片被误剔除。
     */
    private computeVisibility(
        tile: QuadtreeTile,
        camera: Camera,
        centerCartesian: Cartesian3,
    ): boolean {
        if (tile.distanceToCamera > this._maxVisibleDistance) {
            return false;
        }
        const surfaceNormal = Cartesian3.normalize(centerCartesian, new Cartesian3());
        const cameraNormal = Cartesian3.normalize(
            camera.positionWC,
            new Cartesian3(),
        );
        return Cartesian3.dot(surfaceNormal, cameraNormal) >= 0;
    }

    // ------------------------------------------------------------------
    // 瓦片创建 / 缓存 / 队列
    // ------------------------------------------------------------------

    private createLevelZeroTiles(): QuadtreeTile[] {
        const toRadians = CesiumMath.toRadians;
        return [
            this.createTile(
                0,
                0,
                0,
                {
                    west: toRadians(-180),
                    south: toRadians(-90),
                    east: 0,
                    north: toRadians(90),
                },
                null,
            ),
            this.createTile(
                0,
                1,
                0,
                {
                    west: 0,
                    south: toRadians(-90),
                    east: toRadians(180),
                    north: toRadians(90),
                },
                null,
            ),
        ];
    }

    private createTile(
        level: number,
        x: number,
        y: number,
        bounds: QuadtreeTileBounds,
        parent: QuadtreeTile | null,
    ): QuadtreeTile {
        const key = `${level}/${x}/${y}`;
        let tile = this._tileCache.get(key);
        if (tile !== undefined) return tile;
        tile = new QuadtreeTile({
            level,
            x,
            y,
            bounds,
            parent,
            createChild: (childLevel, childX, childY, childBounds, childParent) =>
                this.createTile(childLevel, childX, childY, childBounds, childParent),
        });
        this._tileCache.set(key, tile);
        this._onTileCreate?.(tile);
        return tile;
    }

    /** 记录瓦片本帧被使用（缓存 LRU 位移）。 */
    private markTileRendered(tile: QuadtreeTile): void {
        const key = `${tile.level}/${tile.x}/${tile.y}`;
        if (this._tileCache.get(key) === tile) {
            this._tileCache.delete(key);
            this._tileCache.set(key, tile);
        }
    }

    /** 超出缓存上限时从最久未使用开始淘汰。 */
    private trimTileCache(): void {
        while (this._tileCache.size > this.tileCacheSize) {
            const oldestKey = this._tileCache.keys().next().value;
            if (oldestKey === undefined) break;
            const evicted = this._tileCache.get(oldestKey);
            if (evicted !== undefined) {
                this._onTileEvict?.(evicted);
                evicted.destroy();
            }
            this._tileCache.delete(oldestKey);
        }
    }

    private addTileToRenderList(tile: QuadtreeTile): void {
        this._tilesToRender.push(tile);
        this._stats.tilesRendered++;
    }

    private queueLoad(queue: QuadtreeTile[], tile: QuadtreeTile): void {
        if (!tile.needsLoading || this._queuedThisFrame.has(tile)) return;
        this._queuedThisFrame.add(tile);
        queue.push(tile);
    }

    /** 按高→中→低优先级在时间片内处理加载队列。 */
    private processTileLoadQueue(): void {
        if (
            this._tileLoadQueueHigh.length === 0 &&
            this._tileLoadQueueMedium.length === 0 &&
            this._tileLoadQueueLow.length === 0
        ) {
            return;
        }
        const endTime = performance.now() + this._loadTimeSlice;
        for (const queue of [
            this._tileLoadQueueHigh,
            this._tileLoadQueueMedium,
            this._tileLoadQueueLow,
        ]) {
            if (this._computeTileLoadPriority) {
                queue.sort(
                    (a, b) =>
                        this._computeTileLoadPriority!(a) -
                        this._computeTileLoadPriority!(b),
                );
            }
            for (const tile of queue) {
                if (performance.now() >= endTime) break;
                if (tile.needsLoading) {
                    this._loadTile?.(tile);
                }
            }
        }
    }
}
