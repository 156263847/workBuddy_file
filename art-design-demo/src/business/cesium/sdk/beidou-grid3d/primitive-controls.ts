/**
 * BeidouGrid3DControls — BeidouGrid3DPrimitive 的集成控制。
 *
 * 把九级规则切格、自动级别（相机高度 LOD）、跟随视域、垂直分层、
 * 视锥剔除、编码标签与点选高亮内置进 SDK：业务方只需 new 一个
 * primitive 并传入 options，之后调用对应方法或注册回调即可，
 * 无需自己维护体素生成 / 相机联动 / 标签 / 拾取逻辑。
 */
import {
    Cartesian2,
    Cartesian3,
    Cartesian4,
    Cartographic,
    Color,
    DistanceDisplayCondition,
    Ellipsoid,
    HorizontalOrigin,
    IntersectionTests,
    LabelCollection,
    Math as CesiumMath,
    Ray,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    VerticalOrigin
} from 'cesium';
import {
    getGeographicGridCode,
    getGeographicGridDefinition,
    type GeographicGridLevel
} from '../grid/grid-code';
import { createBeidouGridLevelCells } from './geographic-cells';
import type { BeidouGrid3DPrimitive } from './BeidouGrid3DPrimitive';
import type {
    BeidouGrid3DCell,
    BeidouGrid3DLevelRange,
    BeidouGrid3DOptions,
    BeidouGrid3DPickInfo,
    SceneLike
} from './types';

/** 默认自动级别 LOD 区间（相机距地面高度 → 九级）。 */
export const DEFAULT_BEIDOU_GRID_LEVEL_RANGES: readonly BeidouGrid3DLevelRange[] = Object.freeze([
    { level: 1, heightMin: 1200000, heightMax: Infinity },
    { level: 2, heightMin: 350000, heightMax: 1200000 },
    { level: 3, heightMin: 80000, heightMax: 350000 },
    { level: 4, heightMin: 12000, heightMax: 80000 },
    { level: 5, heightMin: 3500, heightMax: 12000 },
    { level: 6, heightMin: 1200, heightMax: 3500 },
    { level: 7, heightMin: 300, heightMax: 1200 },
    { level: 8, heightMin: 100, heightMax: 300 },
    { level: 9, heightMin: 0, heightMax: 100 }
]);

/** 级别过渡比例：边界附近 15% 过渡区间（滞回防抖）。 */
const LOD_BLEND_FACTOR = 0.15;
/** 自动级别轮询节流（毫秒）。 */
const AUTO_LEVEL_TICK_MS = 500;
/** 视锥剔除节流（毫秒）：相机移动时最多每 100ms 全量更新一次可见集。 */
const FRUSTUM_UPDATE_DEBOUNCE_MS = 100;
/** 编码标签最大显示距离（米）。 */
const CODE_LABEL_MAX_DISTANCE = 25000;
/** 编码标签数量上限（超出后按展示层抽稀）。 */
const DEFAULT_MAX_CODE_LABELS = 1000;
/** 默认点选高亮透明度。 */
const DEFAULT_SELECTED_OPACITY = 0.2;

/** Cesium Scene 的集成控制所需接口子集（运行时不校验，缺成员时对应能力自动降级）。 */
interface ControlSceneLike extends SceneLike {
    camera?: {
        changed?: ControlEventTarget;
        moveEnd?: ControlEventTarget;
        positionCartographic?: Cartographic | undefined;
        positionWC?: Cartesian3;
        directionWC?: Cartesian3;
        upWC?: Cartesian3;
        computeViewRectangle?(ellipsoid: Ellipsoid): { west: number; south: number; east: number; north: number } | undefined;
        getPickRay?(position: Cartesian2): Ray | undefined;
        frustum?: {
            computeCullingVolume?(
                positionWC: Cartesian3,
                directionWC: Cartesian3,
                upWC: Cartesian3
            ): { planes: Cartesian4[] } | undefined;
        };
    };
    globe?: {
        ellipsoid?: Ellipsoid;
        getHeight?(cartographic: Cartographic): number | undefined;
    };
    canvas?: HTMLCanvasElement;
    pickPosition?(windowPosition: Cartesian2): Cartesian3 | undefined;
    primitives?: {
        add(value: unknown): void;
        remove(value: unknown): boolean;
    };
    postRender?: ControlEventTarget;
}

interface ControlEventTarget {
    addEventListener(callback: () => void): () => void;
    removeEventListener?(callback: () => void): void;
}

interface FollowExtent {
    west: number;
    south: number;
    east: number;
    north: number;
    columns: number;
    rows: number;
}

type CellWithLayer = BeidouGrid3DCell & { layer: number };

/**
 * 集成控制：持有全部控制状态与相机/标签/点选资源，
 * 通过 primitive 的公开 API 完成体素构建与高亮。
 */
export class BeidouGrid3DControls {
    // ── 控制状态 ──
    private levelState: GeographicGridLevel;
    private autoLevelState: boolean;
    private followViewState: boolean;
    private multiplierState: number;
    private centerState: { longitude: number; latitude: number };
    private columnsState: number;
    private rowsState: number;
    private readonly maxFollowColumns: number;
    private readonly minFollowColumns: number;
    private baseElevationState: number;
    private layerHeightState: number;
    private totalLayersState: number;
    private displayLayersState: number[];
    private readonly levelRanges: readonly BeidouGrid3DLevelRange[];
    private frustumCullingState: boolean;
    private pickEnabledState: boolean;
    private showCodesState: boolean;
    private readonly maxCodeLabels: number;
    private codeColorState: Color;
    private highlightColorState: Color;
    private readonly selectedOpacity: number;

    // ── 回调 ──
    private readonly onLevelChange?: (level: GeographicGridLevel) => void;
    private readonly onPick?: (info: BeidouGrid3DPickInfo | undefined) => void;
    private readonly onCellsUpdated?: (info: import('./types').BeidouGrid3DCellsInfo) => void;
    private readonly onVisibilityUpdated?: (visible: number) => void;

    // ── 运行缓存 ──
    private gridCells: CellWithLayer[] = [];
    private gridWorldCenters: Cartesian3[] = [];
    private labelCollection?: LabelCollection;
    private clickHandler?: ScreenSpaceEventHandler;
    private selectedIndex: number | null = null;
    private selectedCode = '';
    private removeChangedListener?: () => void;
    private removeMoveEndListener?: () => void;
    private removePostRenderListener?: () => void;
    private visibilityTimer?: ReturnType<typeof setTimeout>;
    private lastMonitorStamp = 0;
    private lastExtent?: FollowExtent;
    private attached = false;

    constructor(
        private readonly primitive: BeidouGrid3DPrimitive,
        private readonly scene: SceneLike,
        options: BeidouGrid3DOptions
    ) {
        this.levelState = options.level ?? 4;
        this.autoLevelState = options.autoLevel ?? false;
        this.followViewState = options.followView ?? false;
        this.multiplierState = options.multiplier ?? 1;
        this.centerState = {
            longitude: options.center?.longitude ?? 116.4,
            latitude: options.center?.latitude ?? 39.9
        };
        this.columnsState = options.columns ?? 5;
        this.rowsState = options.rows ?? 5;
        this.maxFollowColumns = options.maxFollowColumns ?? 60;
        this.minFollowColumns = options.minFollowColumns ?? 3;
        this.baseElevationState = options.baseElevation ?? 0;
        this.layerHeightState = options.layerHeight ?? 100;
        this.totalLayersState = options.totalLayers ?? 1;
        this.displayLayersState = [...(options.displayLayers ?? [1])];
        this.levelRanges = options.levelRanges ?? DEFAULT_BEIDOU_GRID_LEVEL_RANGES;
        this.frustumCullingState = options.frustumCulling ?? true;
        this.pickEnabledState = options.pickEnabled ?? false;
        this.showCodesState = options.showCodes ?? false;
        this.maxCodeLabels = options.maxCodeLabels ?? DEFAULT_MAX_CODE_LABELS;
        this.codeColorState = resolveColor(options.codeColor, Color.WHITE);
        this.highlightColorState = resolveColor(options.highlightColor, '#ff9500');
        this.selectedOpacity = options.selectedOpacity ?? DEFAULT_SELECTED_OPACITY;
        this.onLevelChange = options.onLevelChange;
        this.onPick = options.onPick;
        this.onCellsUpdated = options.onCellsUpdated;
        this.onVisibilityUpdated = options.onVisibilityUpdated;
    }

    /** 注册相机监听与标签/点选资源（幂等）。 */
    attach(): void {
        if (this.attached) return;
        this.attached = true;
        const scene = this.scene as unknown as ControlSceneLike;
        this.removeChangedListener = scene.camera?.changed?.addEventListener(() =>
            this.scheduleVisibilityUpdate()
        );
        this.removeMoveEndListener = scene.camera?.moveEnd?.addEventListener(() => this.safeCall(this.onCameraMoveEnd));
        this.removePostRenderListener = scene.postRender?.addEventListener(() => this.safeCall(this.onPostRender));
        if (this.pickEnabledState && scene.canvas) {
            this.clickHandler = new ScreenSpaceEventHandler(scene.canvas);
            this.clickHandler.setInputAction(
                (event: { position: Cartesian2 }) => this.safeCall(() => this.onMapClick(event.position)),
                ScreenSpaceEventType.LEFT_CLICK
            );
        }
        this.updateCodeLabels();
    }

    /** 注销全部监听并释放标签/点选资源。 */
    detach(): void {
        this.removeChangedListener?.();
        this.removeMoveEndListener?.();
        this.removePostRenderListener?.();
        if (this.visibilityTimer !== undefined) {
            clearTimeout(this.visibilityTimer);
            this.visibilityTimer = undefined;
        }
        this.removeChangedListener = undefined;
        this.removeMoveEndListener = undefined;
        this.removePostRenderListener = undefined;
        this.clickHandler?.destroy();
        this.clickHandler = undefined;
        this.destroyLabels();
        this.attached = false;
    }

    // ── 状态读取 ──
    get level(): GeographicGridLevel {
        return this.levelState;
    }

    get autoLevel(): boolean {
        return this.autoLevelState;
    }

    get followView(): boolean {
        return this.followViewState;
    }

    get baseElevation(): number {
        return this.baseElevationState;
    }

    get layerHeight(): number {
        return this.layerHeightState;
    }

    get totalLayers(): number {
        return this.totalLayersState;
    }

    get displayLayers(): number[] {
        return [...this.displayLayersState];
    }

    get selectedCodeValue(): string {
        return this.selectedCode;
    }

    // ── 控制方法 ──
    /** 设置对齐级别并重建（自动级别开启时仍可手动覆盖，但下一轮相机判级会接管）。 */
    setLevel(level: GeographicGridLevel): void {
        if (level === this.levelState) return;
        this.levelState = level;
        this.onLevelChange?.(level);
        this.rebuild();
    }

    /** 开启/关闭按相机高度自动切级（仅非跟随视域模式生效）。 */
    setAutoLevel(enabled: boolean): void {
        if (enabled === this.autoLevelState) return;
        this.autoLevelState = enabled;
        if (enabled && !this.followViewState) {
            const level = this.heightToLevel(this.currentCameraHeightM(), this.levelState);
            if (level !== this.levelState) this.setLevel(level);
        }
    }

    /** 开启/关闭跟随相机视域（开启后覆盖范围由相机视域决定）。 */
    setFollowView(enabled: boolean): void {
        if (enabled === this.followViewState) return;
        this.followViewState = enabled;
        this.lastExtent = undefined;
        this.rebuild();
    }

    setMultiplier(multiplier: number): void {
        if (multiplier === this.multiplierState) return;
        this.multiplierState = Math.max(1, multiplier);
        this.rebuild();
    }

    setCenter(longitude: number, latitude: number): void {
        if (longitude === this.centerState.longitude && latitude === this.centerState.latitude) return;
        this.centerState = { longitude, latitude };
        if (!this.followViewState) this.rebuild();
    }

    setColumns(columns: number, rows: number): void {
        if (columns === this.columnsState && rows === this.rowsState) return;
        this.columnsState = Math.max(1, columns);
        this.rowsState = Math.max(1, rows);
        if (!this.followViewState) this.rebuild();
    }

    setBaseElevation(meters: number): void {
        if (meters === this.baseElevationState) return;
        this.baseElevationState = meters;
        this.rebuild();
    }

    setLayerHeight(meters: number): void {
        if (meters === this.layerHeightState) return;
        this.layerHeightState = Math.max(1, meters);
        this.rebuild();
    }

    setTotalLayers(total: number): void {
        const value = Math.max(1, Math.floor(total));
        this.displayLayersState = this.displayLayersState.filter((layer) => layer <= value);
        if (value === this.totalLayersState) return;
        this.totalLayersState = value;
        this.rebuild();
    }

    setDisplayLayers(layers: number[]): void {
        const value = [...layers]
            .filter((layer) => Number.isFinite(layer) && layer >= 1 && layer <= this.totalLayersState)
            .sort((a, b) => a - b);
        this.displayLayersState = value;
        this.rebuild();
    }

    setFrustumCulling(enabled: boolean): void {
        if (enabled === this.frustumCullingState) return;
        this.frustumCullingState = enabled;
        this.applyVisibility();
    }

    setPickEnabled(enabled: boolean): void {
        if (enabled === this.pickEnabledState) return;
        this.pickEnabledState = enabled;
        const scene = this.scene as unknown as ControlSceneLike;
        if (enabled && scene.canvas && !this.clickHandler) {
            this.clickHandler = new ScreenSpaceEventHandler(scene.canvas);
            this.clickHandler.setInputAction(
                (event: { position: Cartesian2 }) => this.safeCall(() => this.onMapClick(event.position)),
                ScreenSpaceEventType.LEFT_CLICK
            );
        } else if (!enabled) {
            this.clickHandler?.destroy();
            this.clickHandler = undefined;
        }
    }

    setShowCodes(show: boolean): void {
        if (show === this.showCodesState) return;
        this.showCodesState = show;
        this.updateCodeLabels();
    }

    setCodeColor(color: string | Color): void {
        this.codeColorState = resolveColor(color, this.codeColorState);
        this.updateCodeLabels();
    }

    setHighlightColor(color: string | Color): void {
        this.highlightColorState = resolveColor(color, this.highlightColorState);
        if (this.selectedIndex !== null) {
            this.primitive.setCellColor(this.selectedIndex, this.highlightColorState, this.selectedOpacity);
        }
    }

    /** 立即按当前配置重建网格体素。 */
    rebuild(): void {
        const started = performance.now();
        const extent = this.currentExtent();
        const cells = createBeidouGridLevelCells({
            level: this.levelState,
            multiplier: this.multiplierState,
            extent: this.followViewState ? extent : undefined,
            center: this.followViewState ? undefined : this.centerState,
            columns: this.followViewState ? undefined : this.columnsState,
            rows: this.followViewState ? undefined : this.rowsState,
            baseElevation: this.baseElevationState,
            layerHeight: this.layerHeightState,
            layers: this.displayLayersState,
            color: this.primitive.fillColor
        });
        this.gridCells = cells;
        this.primitive.setCells(cells);
        this.gridWorldCenters = cells.map((cell) =>
            Cartographic.toCartesian(
                Cartographic.fromDegrees(
                    (cell.west + cell.east) / 2,
                    (cell.south + cell.north) / 2,
                    (cell.bottom + cell.top) / 2
                ),
                Ellipsoid.WGS84
            )
        );
        // 重建后实例索引失效，清空点选状态。
        this.selectedIndex = null;
        this.selectedCode = '';
        this.onPick?.(undefined);
        this.updateCodeLabels();
        this.applyVisibility();
        this.onCellsUpdated?.({
            cellCount: cells.length,
            columns: this.gridColumns(extent),
            rows: this.gridRows(extent),
            elapsedMs: Math.round(performance.now() - started)
        });
    }

    /** 清空点选高亮。 */
    clearSelection(): void {
        if (this.selectedIndex !== null) {
            this.primitive.setCellColor(this.selectedIndex, this.primitive.fillColor);
        }
        this.selectedIndex = null;
        this.selectedCode = '';
        this.onPick?.(undefined);
    }

    // ── 内部：范围计算 ──
    private gridColumns(extent: FollowExtent): number {
        return this.followViewState ? extent.columns : this.columnsState;
    }

    private gridRows(extent: FollowExtent): number {
        return this.followViewState ? extent.rows : this.rowsState;
    }

    /** 当前生效覆盖范围：跟随视域取相机视域四至（向外取整到剖分线并限幅），手动取中心 + 列行。 */
    private currentExtent(): FollowExtent {
        const resolution = this.resolutionDegrees();
        const EPSILON = 1e-9;
        if (!this.followViewState) {
            return {
                west: 0,
                south: 0,
                east: this.columnsState * resolution,
                north: this.rowsState * resolution,
                columns: this.columnsState,
                rows: this.rowsState
            };
        }
        const scene = this.scene as unknown as ControlSceneLike;
        const ellipsoid = scene.globe?.ellipsoid ?? Ellipsoid.WGS84;
        const rectangle = scene.camera?.computeViewRectangle?.(ellipsoid);
        if (!rectangle) {
            return this.lastExtent ?? {
                west: 0,
                south: 0,
                east: this.minFollowColumns * resolution,
                north: this.minFollowColumns * resolution,
                columns: this.minFollowColumns,
                rows: this.minFollowColumns
            };
        }
        const westDeg = CesiumMath.toDegrees(rectangle.west);
        const southDeg = CesiumMath.toDegrees(rectangle.south);
        const eastDeg = CesiumMath.toDegrees(rectangle.east);
        const northDeg = CesiumMath.toDegrees(rectangle.north);

        let west = Math.floor((westDeg + 180) / resolution - EPSILON) * resolution - 180;
        const east = Math.ceil((eastDeg + 180) / resolution + EPSILON) * resolution - 180;
        let south = 90 - Math.ceil((90 - southDeg) / resolution + EPSILON) * resolution;
        const north = 90 - Math.floor((90 - northDeg) / resolution - EPSILON) * resolution;

        let columns = Math.max(this.minFollowColumns, Math.round((east - west) / resolution));
        let rows = Math.max(this.minFollowColumns, Math.round((north - south) / resolution));
        if (columns > this.maxFollowColumns) {
            columns = this.maxFollowColumns;
            const startColumn = Math.round(((west + east) / 2 + 180) / resolution) - Math.floor(columns / 2);
            west = -180 + startColumn * resolution;
        }
        if (rows > this.maxFollowColumns) {
            rows = this.maxFollowColumns;
            const startRow = Math.round((90 - (south + north) / 2) / resolution) - Math.floor(rows / 2);
            south = 90 - startRow * resolution;
        }
        const extent = { west, south, east, north, columns, rows };
        this.lastExtent = extent;
        return extent;
    }

    private resolutionDegrees(): number {
        // 单个体素格边长 = 对齐级别基准分辨率 × 聚合格倍数（与 createBeidouGridLevelCells 一致）。
        const definition = getGeographicGridDefinition(this.levelState);
        return (definition?.resolutionDegrees ?? 1 / 60) * this.multiplierState;
    }

    /** 相机停止移动：视域漂移超过半格或列行数变化时按新视域重建。 */
    private onCameraMoveEnd(): void {
        if (!this.followViewState || !this.lastExtent) {
            if (this.followViewState) this.rebuild();
            return;
        }
        const next = this.computeFollowExtent();
        if (!next) return;
        const last = this.lastExtent;
        const centerDelta =
            Math.abs((next.west + next.east) / 2 - (last.west + last.east) / 2) +
            Math.abs((next.south + next.north) / 2 - (last.south + last.north) / 2);
        const resolution = this.resolutionDegrees();
        const drifted =
            centerDelta > resolution / 2 || next.columns !== last.columns || next.rows !== last.rows;
        if (!drifted) return;
        this.lastExtent = next;
        this.rebuild();
    }

    /** 与 currentExtent 相同的计算，但不写入缓存（用于漂移比较）。 */
    private computeFollowExtent(): FollowExtent | undefined {
        const saved = this.lastExtent;
        this.lastExtent = undefined;
        const extent = this.currentExtent();
        this.lastExtent = saved;
        return extent;
    }

    // ── 内部：视锥剔除 ──
    /** 相机移动期间节流执行视锥剔除，避免逐帧全量 O(n) 重算。 */
    private scheduleVisibilityUpdate(): void {
        if (this.visibilityTimer !== undefined) return;
        this.visibilityTimer = setTimeout(() => {
            this.visibilityTimer = undefined;
            this.safeCall(this.applyVisibility);
        }, FRUSTUM_UPDATE_DEBOUNCE_MS);
    }

    private applyVisibility(): void {
        if (!this.frustumCullingState || this.gridWorldCenters.length === 0) {
            this.primitive.setAllCellsVisible(true);
            this.onVisibilityUpdated?.(this.gridCells.length);
            return;
        }
        const scene = this.scene as unknown as ControlSceneLike;
        const camera = scene.camera;
        if (!camera?.positionWC || !camera.directionWC || !camera.upWC || !camera.frustum?.computeCullingVolume) {
            this.primitive.setAllCellsVisible(true);
            this.onVisibilityUpdated?.(this.gridCells.length);
            return;
        }
        const volume = camera.frustum.computeCullingVolume(camera.positionWC, camera.directionWC, camera.upWC);
        const planes = volume?.planes;
        if (!planes) return;
        const resolution = this.resolutionDegrees();
        const margin = Math.sqrt((resolution * 111320) ** 2 / 4 + (this.layerHeightState / 2) ** 2);
        const targets: number[] = [];
        for (let index = 0; index < this.gridWorldCenters.length; index += 1) {
            const point = this.gridWorldCenters[index];
            if (!point) continue;
            let inside = true;
            for (const plane of planes) {
                if (!plane) continue;
                if (plane.x * point.x + plane.y * point.y + plane.z * point.z + plane.w < -margin) {
                    inside = false;
                    break;
                }
            }
            if (inside) targets.push(index);
        }
        // 一次批量写入 + 一次共享边重算（camera.changed 已按 100ms 节流，
        // 避免移动中逐帧全量重算；避免“全隐藏 + 批量显示”两次全量重算共享边）。
        this.primitive.setCellsVisibility(targets);
        this.onVisibilityUpdated?.(targets.length);
    }

    // ── 内部：编码标签 ──
    private updateCodeLabels(): void {
        this.labelCollection?.removeAll();
        if (!this.showCodesState || this.gridCells.length === 0) return;
        const scene = this.scene as unknown as ControlSceneLike;
        if (!scene.primitives) return;
        if (!this.labelCollection) {
            this.labelCollection = new LabelCollection();
            scene.primitives.add(this.labelCollection);
        }
        // 编码标签抽稀：体素数量大时（跟随视域 60×60×多层 ≈ 上万实例），
        // LabelCollection 对每个标签每帧做屏幕空间计算，几千个标签即可拖垮帧率。
        // 超出 maxCodeLabels 时按展示层均分预算、层内等步长抽样，标签仍均匀覆盖。
        const cells = this.gridCells;
        const cap = this.maxCodeLabels;
        let labelIndices: number[];
        if (cap <= 0 || cells.length <= cap) {
            labelIndices = cells.map((_, index) => index);
        } else {
            const layerGroups: Array<{ layer: number; indices: number[] }> = [];
            for (let i = 0; i < cells.length; i += 1) {
                const cell = cells[i];
                if (!cell) continue;
                const last = layerGroups[layerGroups.length - 1];
                if (last && last.layer === cell.layer) {
                    last.indices.push(i);
                } else {
                    layerGroups.push({ layer: cell.layer, indices: [i] });
                }
            }
            const budgetPerLayer = Math.max(1, Math.floor(cap / layerGroups.length));
            labelIndices = [];
            for (const group of layerGroups) {
                const stride = Math.ceil(group.indices.length / budgetPerLayer);
                for (let k = 0; k < group.indices.length; k += stride) {
                    const index = group.indices[k];
                    if (index !== undefined) labelIndices.push(index);
                }
            }
        }

        const distanceDisplayCondition = new DistanceDisplayCondition(0, CODE_LABEL_MAX_DISTANCE);
        for (const index of labelIndices) {
            const cell = cells[index];
            if (!cell) continue;
            const longitude = (cell.west + cell.east) / 2;
            const latitude = (cell.south + cell.north) / 2;
            const altitude = (cell.bottom + cell.top) / 2;
            this.labelCollection.add({
                position: Cartographic.toCartesian(
                    Cartographic.fromDegrees(longitude, latitude, altitude),
                    Ellipsoid.WGS84
                ),
                text: `${getGeographicGridCode(longitude, latitude, this.levelState)}H${cell.layer}`,
                font: '11px Consolas, monospace',
                fillColor: this.codeColorState,
                horizontalOrigin: HorizontalOrigin.CENTER,
                verticalOrigin: VerticalOrigin.CENTER,
                disableDepthTestDistance: Number.POSITIVE_INFINITY,
                distanceDisplayCondition
            });
        }
    }

    private destroyLabels(): void {
        if (this.labelCollection) {
            (this.scene as unknown as ControlSceneLike).primitives?.remove(this.labelCollection);
            this.labelCollection.destroy();
            this.labelCollection = undefined;
        }
    }

    // ── 内部：点选 ──
    private onMapClick(position: Cartesian2): void {
        const layer = this.pickLayerAtPosition(position);
        if (layer === undefined) return;
        const scene = this.scene as unknown as ControlSceneLike;
        const picked = scene.pickPosition?.(position);
        if (!picked) return;
        const cartographic = Cartographic.fromCartesian(picked);
        const longitude = CesiumMath.toDegrees(cartographic.longitude);
        const latitude = CesiumMath.toDegrees(cartographic.latitude);
        const index = this.gridCells.findIndex(
            (cell) =>
                cell.layer === layer &&
                longitude >= cell.west &&
                longitude < cell.east &&
                latitude >= cell.south &&
                latitude < cell.north
        );
        if (index < 0) return;
        const code = `${getGeographicGridCode(longitude, latitude, this.levelState)}H${layer}`;
        this.toggleSelect(index, code, this.gridCells[index] as CellWithLayer | undefined);
    }

    private pickLayerAtPosition(position: Cartesian2): number | undefined {
        const scene = this.scene as unknown as ControlSceneLike;
        const camera = scene.camera;
        const ellipsoid = scene.globe?.ellipsoid ?? Ellipsoid.WGS84;
        if (!camera?.getPickRay) return undefined;
        const ray = camera.getPickRay(position);
        if (!ray) return undefined;
        const hit = IntersectionTests.rayEllipsoid(ray, ellipsoid);
        if (!hit) return undefined;
        const tGround = hit.start;
        const shown = this.displayLayersState;
        if (shown.length === 0 || tGround < 0) return undefined;
        const cameraHeight = camera.positionCartographic?.height ?? 0;
        const topLayer = Math.max(...shown);
        const target = Math.min(
            this.baseElevationState + (topLayer - 1) * this.layerHeightState + this.layerHeightState / 2,
            cameraHeight - 1
        );
        let lo = 0;
        let hi = tGround;
        for (let i = 0; i < 40; i += 1) {
            const mid = (lo + hi) / 2;
            const carto = ellipsoid.cartesianToCartographic(Ray.getPoint(ray, mid));
            if (carto.height > target) lo = mid;
            else hi = mid;
        }
        const pointCarto = ellipsoid.cartesianToCartographic(Ray.getPoint(ray, (lo + hi) / 2));
        let layer = Math.floor((pointCarto.height - this.baseElevationState) / this.layerHeightState) + 1;
        layer = Math.min(Math.max(layer, 1), this.totalLayersState);
        if (shown.includes(layer)) return layer;
        let bestLayer = shown[0] ?? 1;
        let bestDiff = Number.POSITIVE_INFINITY;
        for (const n of shown) {
            const midHeight = this.baseElevationState + (n - 1) * this.layerHeightState + this.layerHeightState / 2;
            const diff = Math.abs(midHeight - pointCarto.height);
            if (diff < bestDiff) {
                bestDiff = diff;
                bestLayer = n;
            }
        }
        return bestLayer;
    }

    private toggleSelect(index: number, code: string, cell: CellWithLayer | undefined): void {
        if (this.selectedIndex === index) {
            this.primitive.setCellColor(index, this.primitive.fillColor);
            this.selectedIndex = null;
            this.selectedCode = '';
            this.onPick?.(undefined);
            return;
        }
        if (this.selectedIndex !== null) {
            this.primitive.setCellColor(this.selectedIndex, this.primitive.fillColor);
        }
        this.primitive.setCellColor(index, this.highlightColorState, this.selectedOpacity);
        this.selectedIndex = index;
        this.selectedCode = code;
        this.onPick?.(
            cell
                ? { index, code, layer: cell.layer, cell }
                : undefined
        );
    }

    // ── 内部：自动级别 ──
    private onPostRender(): void {
        const now = performance.now();
        if (now - this.lastMonitorStamp < AUTO_LEVEL_TICK_MS) return;
        this.lastMonitorStamp = now;
        if (!this.autoLevelState || this.followViewState) return;
        const level = this.heightToLevel(this.currentCameraHeightM(), this.levelState);
        if (level !== this.levelState) this.setLevel(level);
    }

    private currentCameraHeightM(): number {
        const scene = this.scene as unknown as ControlSceneLike;
        const carto = scene.camera?.positionCartographic;
        if (!carto) return 0;
        const terrain = scene.globe?.getHeight?.(carto) ?? 0;
        return Math.max(carto.height - terrain, 0);
    }

    private heightToLevel(heightM: number, currentLevel: GeographicGridLevel): GeographicGridLevel {
        const exact = this.exactLevelForHeight(heightM);
        if (exact === currentLevel) return exact;
        const currentConfig = this.levelRanges.find((item) => item.level === currentLevel);
        if (!currentConfig) return exact;
        const boundary = exact > currentLevel ? currentConfig.heightMax : currentConfig.heightMin;
        if (!Number.isFinite(boundary)) return exact;
        const range = currentConfig.heightMax - currentConfig.heightMin;
        const blendRange = Number.isFinite(range) ? range * LOD_BLEND_FACTOR : 0;
        if (Math.abs(heightM - boundary) <= blendRange) return currentLevel;
        return exact;
    }

    private exactLevelForHeight(heightM: number): GeographicGridLevel {
        for (const config of this.levelRanges) {
            if (heightM >= config.heightMin && heightM < config.heightMax) return config.level;
        }
        return 1;
    }

    /** 渲染回调异常必须捕获，否则 Cesium 渲染循环会停止。 */
    private safeCall(callback: () => void): void {
        try {
            callback();
        } catch (error) {
            console.error('[BeidouGrid3DPrimitive] 集成控制回调失败：', error);
        }
    }
}

function resolveColor(value: string | Color | undefined, fallback: string | Color): Color {
    if (typeof value === 'string') {
        return Color.fromCssColorString(value) ?? resolveColor(fallback, Color.WHITE);
    }
    if (value) return Color.clone(value);
    return typeof fallback === 'string'
        ? Color.fromCssColorString(fallback) ?? Color.WHITE
        : Color.clone(fallback);
}
