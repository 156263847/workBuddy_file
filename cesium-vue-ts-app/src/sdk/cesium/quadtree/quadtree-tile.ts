import { Cartographic } from 'cesium';
import type { QuadtreeTileBounds, QuadtreeTileState } from './types';

interface QuadtreeTileConstructorOptions {
    level: number;
    x: number;
    y: number;
    bounds: QuadtreeTileBounds;
    parent: QuadtreeTile | null;
    /** 创建子瓦片的工厂，由调度器注入以统一走缓存与创建回调。 */
    createChild: (
        level: number,
        x: number,
        y: number,
        bounds: QuadtreeTileBounds,
        parent: QuadtreeTile,
    ) => QuadtreeTile;
}

/**
 * 四叉树瓦片节点。
 *
 * 只负责网格本身（层级、行列号、经纬度范围）的维护，瓦片对应的业务数据
 * 由业务方挂载到 `data` 字段，加载完成后调用 `markRenderable()`。
 * 子瓦片按需构建：第一次访问 getChildren 时才生成，避免一次性维护庞大层级。
 */
export class QuadtreeTile {
    /** 层级，0 为根层。 */
    readonly level: number;
    /** 列号（x 方向，西→东）。 */
    readonly x: number;
    /** 行号（y 方向，南→北）。 */
    readonly y: number;
    /** 经纬度范围（弧度）。 */
    readonly bounds: QuadtreeTileBounds;
    /** 范围中心（弧度），调度时用于距离与可见性计算。 */
    readonly center: Cartographic;
    /** 父瓦片，根瓦片为 null。 */
    readonly parent: QuadtreeTile | null;
    /** 业务数据载体。 */
    data: unknown;
    /** 每帧由调度器计算并缓存的相机到瓦片距离（米）。 */
    distanceToCamera: number;

    private _state: QuadtreeTileState = 'loading';
    private _southwestChild?: QuadtreeTile;
    private _southeastChild?: QuadtreeTile;
    private _northwestChild?: QuadtreeTile;
    private _northeastChild?: QuadtreeTile;
    private readonly _createChild: QuadtreeTileConstructorOptions['createChild'];

    constructor(options: QuadtreeTileConstructorOptions) {
        this.level = options.level;
        this.x = options.x;
        this.y = options.y;
        this.bounds = options.bounds;
        this.parent = options.parent;
        this.distanceToCamera = 0;
        this._createChild = options.createChild;
        this.center = new Cartographic(
            (options.bounds.west + options.bounds.east) / 2,
            (options.bounds.south + options.bounds.north) / 2,
            0,
        );
    }

    /** 当前加载状态。 */
    get state(): QuadtreeTileState {
        return this._state;
    }

    /** 是否需要加载数据。 */
    get needsLoading(): boolean {
        return this._state !== 'renderable';
    }

    /** 是否已可渲染。 */
    get renderable(): boolean {
        return this._state === 'renderable';
    }

    /** 四个子瓦片（首次访问时按需创建），顺序固定：西南、东南、西北、东北。 */
    getChildren(): [QuadtreeTile, QuadtreeTile, QuadtreeTile, QuadtreeTile] {
        if (this._southwestChild === undefined) {
            const { west, south, east, north } = this.bounds;
            const midLon = (west + east) / 2;
            const midLat = (south + north) / 2;
            this._southwestChild = this._createChild(
                this.level + 1,
                this.x * 2,
                this.y * 2,
                { west, south, east: midLon, north: midLat },
                this,
            );
            this._southeastChild = this._createChild(
                this.level + 1,
                this.x * 2 + 1,
                this.y * 2,
                { west: midLon, south, east, north: midLat },
                this,
            );
            this._northwestChild = this._createChild(
                this.level + 1,
                this.x * 2,
                this.y * 2 + 1,
                { west, south: midLat, east: midLon, north },
                this,
            );
            this._northeastChild = this._createChild(
                this.level + 1,
                this.x * 2 + 1,
                this.y * 2 + 1,
                { west: midLon, south: midLat, east, north },
                this,
            );
        }
        return [
            this._southwestChild!,
            this._southeastChild!,
            this._northwestChild!,
            this._northeastChild!,
        ];
    }

    /** 标记数据加载完成，可被渲染。 */
    markRenderable(): void {
        this._state = 'renderable';
    }

    /** 标记需要重新加载数据。 */
    markLoading(): void {
        this._state = 'loading';
    }

    /** 该经纬度（弧度）是否落在瓦片范围内。 */
    contains(longitude: number, latitude: number): boolean {
        const { west, south, east, north } = this.bounds;
        return (
            longitude >= west &&
            longitude < east &&
            latitude >= south &&
            latitude < north
        );
    }

    /** 递归释放子瓦片引用；由调度器统一管理缓存时调用。 */
    destroy(): void {
        this._southwestChild?.destroy();
        this._southeastChild?.destroy();
        this._northwestChild?.destroy();
        this._northeastChild?.destroy();
        this._southwestChild = undefined;
        this._southeastChild = undefined;
        this._northwestChild = undefined;
        this._northeastChild = undefined;
        this.data = undefined;
    }
}
