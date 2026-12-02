/**
 * TileManager — 北斗网格瓦片调度器（步骤 3~7）。
 *
 * 以相机位置 + 视域半径决定需要驻留的瓦片范围（1/32° 瓦片网格，见 tile-grid）：
 * - update(cameraLon, cameraLat, level)：计算视域覆盖的瓦片范围，卸载不在
 *   范围内的瓦片（primitive.destroy() 并从场景移除），加载新瓦片；
 * - 瓦片数据通过注入的 requestCells 生成：默认同步调用 buildSchemeTileCells，
 *   可配合 grid-worker-client 的 createWorkerRequestCells 走 Web Worker
 *   （请求 ID 并发、过期结果由 desiredKeys 快照丢弃），纯函数可序列化入参；
 * - 级别切换时清空全部缓存后按新级别重建；
 * - 容量上限 maxTiles：视域范围超限时以相机所在瓦片为中心裁剪，
 *   并按距离由近及远加载；异步结果返回时若已过期（级别/范围变化）直接丢弃；
 * - 交互适配（步骤 5）：pickAt 经纬度/高程反查瓦片体素与九级编码、
 *   highlightCell/clearHighlight 跨瓦片高亮；showCodes 时按 maxCodeLabels
 *   抽稀统一管理编码标签（随瓦片加载/卸载增删）；
 * - 性能调优（步骤 7）：tileSizeDegrees 可调（16~24 等分即 1/32°~1/48°）、
 *   preload() 用 requestIdleCallback 预生成相邻环瓦片数据（cellCache，
 *   命中后直接建 primitive 不再请求）；
 * - 合并渲染（merged 选项）：全部驻留瓦片体素按当前九级级别合并进单个
 *   primitive（draw call 由 2×瓦片数降为 2），视域全量加载时帧率大幅提升；
 *   瓦片仍按 Worker 增量生成与缓存，拾取/高亮/标签经 mergedIndex 自动映射；
 * - 跨瓦片共享边（步骤 6）：边界格由相邻瓦片各自绘制，共享边存在轻微
 *   重复绘制（线宽较小影响不大），按方案接受该冗余；如需完美去重需
 *   瓦片间重叠半格并裁剪，复杂度高，暂不实现。
 */
import {
    BoundingSphere,
    Cartesian3,
    Color,
    DistanceDisplayCondition,
    HorizontalOrigin,
    LabelCollection,
    Math as CesiumMath,
    NearFarScalar,
    VerticalOrigin,
    type Label
} from 'cesium';
import { BeidouGrid3DPrimitive } from './BeidouGrid3DPrimitive';
import {
    buildSchemeTileCells,
    DEFAULT_TILE_SIZE_DEGREES,
    parseTileKey,
    tileColumnRowOf,
    tileKeyOf
} from './tile-grid';
import { TILE_MANAGER_DEFAULT_STYLE } from './tile-manager-config';
import {
    buildFilteredCellsForTile,
    type BeidouGridLevelCell,
    type BeidouGridTileOptions
} from './geographic-cells';
import type { BeidouGrid3DCell, BeidouGrid3DOptions, BeidouGrid3DWireframeOptions, SceneLike } from './types';
import { getGeographicGridCode, type GeographicGridLevel } from '../grid/grid-code';

/** TileManager 所需的场景接口子集（Cesium Scene 天然满足）。 */
export interface TileManagerScene {
    requestRender(): void;
    primitives?: {
        add(value: unknown): void;
        remove(value: unknown): boolean;
    };
}

/** 瓦片生成请求（可结构化克隆，供 Worker 消息）。 */
export interface TileRequest {
    level: GeographicGridLevel;
    col: number;
    row: number;
    layers: number[];
    tileSizeDegrees: number;
    /** 体素生成参数（multiplier/baseElevation/layerHeight/color）。 */
    options: BeidouGridTileOptions;
    /** 生成端体素过滤：只生成命中这些点的体素（轨迹模式）。 */
    filterPoints?: Array<{ longitude: number; latitude: number; height?: number }>;
    /** 生成端整层保留层（叠加模式：这些层整层生成，其余层只保留命中格）。 */
    fullLayers?: number[];
}

/**
 * 点过滤输入：一个或多个经纬度点（可带可选高程）。
 * 支持三种写法：`{ longitude, latitude, height? }`、`[lon, lat]`、`[lon, lat, height]`。
 * 传空数组 `[]` 清除过滤。带高程的点命中体素时还需垂直包含（bottom ≤ height < top）。
 */
export type GridPointFilter = ReadonlyArray<
    | { longitude: number; latitude: number; height?: number }
    | readonly [number, number]
    | readonly [number, number, number?]
>;

/** 几何高亮组：采样点 + 线框/填充样式（多组用于多架飞机轨迹，组间同格后组覆盖前组）。 */
export interface GridHighlightGroup {
    /** 一个或多个经纬度点（可带高程），同 GridPointFilter。 */
    points: GridPointFilter;
    /** 线框颜色，默认高亮色 #ff9500。 */
    color?: string | Color;
    /** 线框透明度，默认 highlightOpacity（0.9）。 */
    opacity?: number;
    /** 填充颜色（可选；不传 = 不填充，填充保持 0）。 */
    fillColor?: string | Color;
    /** 填充透明度（可选，默认 0.5；fillColor 未传时忽略）。 */
    fillOpacity?: number;
}

/** 内部规范化后的高亮组（点已规范化、颜色已解析）。 */
interface HighlightGroupInternal {
    points: Array<{ longitude: number; latitude: number; height?: number }>;
    color: Color;
    opacity: number;
    fillColor?: Color;
    fillOpacity?: number;
}

/** 瓦片驻留记录。 */
export interface ManagedTile {
    /** 瓦片渲染 primitive；合并渲染模式（merged）下为 undefined（体素并入全局合并 primitive）。 */
    primitive?: BeidouGrid3DPrimitive;
    boundingSphere: BoundingSphere;
    /** 瓦片体素数据（拾取/标签/高亮用）。 */
    cells: BeidouGridLevelCell[];
    /** 瓦片编码标签（showCodes 开启时；随瓦片卸载移除）。 */
    labels: Label[];
}

/** 拾取结果：瓦片键 + 实例索引 + 完整编码 + 体素数据。 */
export interface TilePickResult {
    key: string;
    index: number;
    code: string;
    cell: BeidouGridLevelCell;
}

export interface TileManagerOptions {
    /** 场景（requestRender + primitives 接口）。 */
    scene: TileManagerScene;
    /** 视域半径（米）：加载以相机为中心该半径覆盖的瓦片，默认 200 km。 */
    viewRadiusMeters?: number;
    /** 瓦片边长（度），默认 1/32°（DEFAULT_TILE_SIZE_DEGREES）。 */
    tileSizeDegrees?: number;
    /** 同时驻留瓦片数量上限，默认 512；<=0 表示不限制（加载视域内全部瓦片）。 */
    maxTiles?: number;
    /**
     * 合并渲染：把全部驻留瓦片体素按当前九级级别合并进单个
     * BeidouGrid3DPrimitive 渲染（draw call 由 2×瓦片数降为 2，
     * 视域全量加载时帧率大幅提升）。瓦片仍按 Worker 增量生成与缓存，
     * 拾取/高亮/标签自动映射。默认 false（每瓦片一个 primitive）。
     */
    merged?: boolean;
    /**
     * 距离 LOD（默认 false）：开启后同一视域内越远离相机中心的瓦片使用越粗的
     * 九级级别（最多低 3 级、不低于 1 级），减少远景不可分辨细格。拾取/编码标签
     * 会按瓦片实际级别返回，级别切换时全部重建。
     */
    distanceLod?: boolean;
    /** 展示高度层（1 起），默认 [1]。 */
    layers?: number[];
    /** 聚合格倍数，默认 1。 */
    multiplier?: number;
    /** 底面抬升（米），默认 0。 */
    baseElevation?: number;
    /** 每层层高（米），默认 100。 */
    layerHeight?: number;
    /** 体素填充颜色（亦可经 primitiveOptions.color 设置）。 */
    color?: string;
    /** 显示体素编码标签，默认 false。 */
    showCodes?: boolean;
    /** 编码标签颜色，默认白色。 */
    codeColor?: string | Color;
    /** 编码标签总量上限（跨瓦片均分、瓦片内等步长抽稀），默认 1500；<=0 不限。 */
    maxCodeLabels?: number;
    /** 点选高亮颜色，默认 #ff9500。 */
    highlightColor?: string | Color;
    /** 选中体素固定填充透明度，默认 0.2。 */
    selectedOpacity?: number;
    /** 几何高亮（setPointHighlight）线框透明度，默认 0.9。 */
    highlightOpacity?: number;
    /**
     * 瓦片体素生成器：默认同步调用 buildSchemeTileCells；
     * 传入 Worker 封装（返回 Promise）即异步加载。
     */
    requestCells?: (request: TileRequest) => BeidouGridLevelCell[] | Promise<BeidouGridLevelCell[]>;
    /** 传给每个瓦片 BeidouGrid3DPrimitive 的样式选项（不含 level 集成控制）。 */
    primitiveOptions?: Omit<BeidouGrid3DOptions, 'level'>;
    /** 驻留瓦片数量变化回调。 */
    onTileCountChange?: (count: number) => void;
}

/** 默认视域半径（米）。 */
const DEFAULT_VIEW_RADIUS_METERS = 200_000;
/** 默认驻留瓦片上限。 */
const DEFAULT_MAX_TILES = 512;
/** 默认编码标签总量上限。 */
const DEFAULT_MAX_CODE_LABELS = 1500;
/** 默认点选高亮透明度。 */
const DEFAULT_SELECTED_OPACITY = 0.2;
/** 编码标签最大显示距离（米）。 */
const CODE_LABEL_MAX_DISTANCE = 25000;
/** 合并渲染重建静默窗口（毫秒）：瓦片仍持续到达时顺延，避免每片全量重建。 */
const MERGE_REBUILD_QUIET_MS = 100;
/** 合并渲染重建最长等待（毫秒）：超过后即使仍有瓦片在途也强制重建一次。 */
const MERGE_REBUILD_MAX_WAIT_MS = 1000;
/** 预加载缓存容量 = 驻留上限的倍数。 */
const CACHE_CAPACITY_FACTOR = 4;
/**
 * 距离 LOD 归一化距离分段：r = max(|col 偏移| / 半列跨度, |row 偏移| / 半行跨度)。
 * 中心区保持传入级别，外围逐级降分辨率，减少远景区无效细格。
 */
const DISTANCE_LOD_BANDS: ReadonlyArray<{ readonly ratio: number; readonly offset: number }> =
    Object.freeze([
        { ratio: 0.30, offset: 0 },
        { ratio: 0.55, offset: 1 },
        { ratio: 0.75, offset: 2 },
        { ratio: 1.0, offset: 3 }
    ]);

function validatePositive(value: number, name: string): number {
    if (!Number.isFinite(value) || value <= 0) {
        throw new RangeError(`[TileManager] ${name} must be greater than 0: ${value}.`);
    }
    return value;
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

/** 由体素集合计算包围球（AABB 中心 + 半对角线）。 */
function computeTileBoundingSphere(cells: readonly BeidouGrid3DCell[]): BoundingSphere {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;
    for (const cell of cells) {
        for (const longitude of [cell.west, cell.east]) {
            for (const latitude of [cell.south, cell.north]) {
                for (const altitude of [cell.bottom, cell.top]) {
                    const corner = Cartesian3.fromDegrees(longitude, latitude, altitude);
                    minX = Math.min(minX, corner.x);
                    minY = Math.min(minY, corner.y);
                    minZ = Math.min(minZ, corner.z);
                    maxX = Math.max(maxX, corner.x);
                    maxY = Math.max(maxY, corner.y);
                    maxZ = Math.max(maxZ, corner.z);
                }
            }
        }
    }
    const center = new Cartesian3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    const radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2;
    return new BoundingSphere(center, radius);
}

/**
 * 北斗网格瓦片调度器。
 *
 * 用法：
 * ```ts
 * const manager = new TileManager({
 *     scene: viewer.scene,
 *     viewRadiusMeters: 200_000,
 *     layers: [1, 2, 3],
 *     requestCells: (request) => worker.postAndReceive(request) // 或省略走同步
 * });
 * manager.update(116.4, 39.9, 4);
 * ```
 */
export class TileManager {
    private readonly scene: TileManagerScene;
    private tileSizeDegrees: number;
    private maxTiles: number;
    private readonly mergedMode: boolean;
    private readonly distanceLod: boolean;
    private primitiveOptions: Omit<BeidouGrid3DOptions, 'level'>;
    private readonly requestCells: (
        request: TileRequest
    ) => BeidouGridLevelCell[] | Promise<BeidouGridLevelCell[]>;
    private readonly onTileCountChange?: (count: number) => void;
    private readonly tileOptions: BeidouGridTileOptions;
    private readonly maxCodeLabels: number;
    private viewRadiusMeters: number;
    private layersState: number[];
    private showCodesState: boolean;
    private codeColorState: Color;
    private highlightColorState: Color;
    private readonly selectedOpacity: number;
    /** 几何高亮（setPointHighlight）线框透明度。 */
    private readonly highlightOpacity: number;
    /** 点过滤：只显示包含这些经纬度点的体素（空数组 = 不过滤）。 */
    private pointFilter: Array<{ longitude: number; latitude: number; height?: number }> = [];
    /** 几何高亮组（活动）：每组采样点 + 线框/填充样式。 */
    private highlightGroups: HighlightGroupInternal[] = [];
    /** 显示完整网格线的层（飞行模式）：这些层全部显示，其余层只显命中体素；未设置 = 普通高亮。 */
    private highlightShowLayers?: number[];
    /** 固定高亮快照：固定后清除/重建/级别变化都不移除（在活动组之上叠加）。 */
    private pinnedGroups: HighlightGroupInternal[] = [];
    private pinnedShowLayers?: number[];
    /** 生成级体素过滤：只保留命中这些点的体素（轨迹模式大幅减少体素量）；undefined = 全量生成。 */
    private cellGenerationFilter?: Array<{ longitude: number; latitude: number; height?: number }>;
    /** 生成级过滤的整层保留层（叠加模式：这些层整层生成，其余层只保留命中格）。 */
    private cellGenerationFullLayers: number[] = [];
    /** 生成级过滤状态键（过滤点 + 整层数组，未变化跳过重建）。 */
    private cellGenerationKey = '';
    /** 暂停生成：默认不显示网格时不加载任何瓦片（恢复时按最近相机参数调度）。 */
    private paused = false;
    /** 网格整体显隐（关闭网格按钮用）。 */
    private showState = true;

    private readonly tiles = new Map<string, ManagedTile>();
    private readonly loading = new Set<string>();
    /** 已创建编码标签总数（全局限额 maxCodeLabels，与瓦片数无关）。 */
    private labelCount = 0;
    /** 预加载体素缓存（命中后直接建 primitive，不再请求生成）。 */
    private readonly cellCache = new Map<string, BeidouGridLevelCell[]>();
    private readonly cacheCapacity: number;
    private desiredKeys = new Set<string>();
    private labelCollection?: LabelCollection;
    private highlighted?: { key: string; index: number };
    /** 悬浮/选中单格边框高亮（setCellEdgeHighlight 设置；用于叠加网格透明填充时可见）。 */
    private highlightedEdge?: { key: string; index: number; color: Color; alpha: number };
    /** 合并渲染模式：瓦片键 → 体素数据（渲染时并入单个 primitive）。 */
    private readonly tileCells = new Map<string, BeidouGridLevelCell[]>();
    private mergedPrimitive?: BeidouGrid3DPrimitive;
    private mergedCells: BeidouGridLevelCell[] = [];
    /** 瓦片键 → 该瓦片每个体素在合并数组中的全局下标（-1 = 被去重丢弃；拾取/高亮映射）。 */
    private readonly mergedIndex = new Map<string, number[]>();
    private mergedRebuildPending = false;
    private mergedRebuildTimer?: ReturnType<typeof setTimeout>;
    private mergedQueuedSince?: number;
    private levelState?: GeographicGridLevel;
    private lastLongitude?: number;
    private lastLatitude?: number;
    private destroyed = false;

    constructor(options: TileManagerOptions) {
        this.scene = options.scene;
        this.viewRadiusMeters = validatePositive(
            options.viewRadiusMeters ?? DEFAULT_VIEW_RADIUS_METERS,
            'viewRadiusMeters'
        );
        this.tileSizeDegrees = validatePositive(
            options.tileSizeDegrees ?? DEFAULT_TILE_SIZE_DEGREES,
            'tileSizeDegrees'
        );
        this.maxTiles =
            options.maxTiles !== undefined && options.maxTiles <= 0
                ? 0
                : Math.max(1, Math.floor(options.maxTiles ?? DEFAULT_MAX_TILES));
        this.mergedMode = options.merged ?? false;
        this.distanceLod = options.distanceLod ?? false;
        this.layersState = [...(options.layers ?? [1])]
            .filter((layer) => Number.isFinite(layer) && layer >= 1)
            .sort((a, b) => a - b);
        // 默认开启线框（BeidouGrid3DPrimitive 默认 wireframe.show=false，若只传
        // opacity 且填充透明度为 0 会导致网格整体不可见）；传 wireframe 时整体覆盖。
        this.primitiveOptions = {
            wireframe: {
                show: true,
                color: TILE_MANAGER_DEFAULT_STYLE.wireframeColor,
                width: TILE_MANAGER_DEFAULT_STYLE.wireframeWidth,
                opacity: TILE_MANAGER_DEFAULT_STYLE.wireframeOpacity
            },
            ...(options.primitiveOptions ?? {})
        };
        this.requestCells =
            options.requestCells ??
            ((request) =>
                request.filterPoints && request.filterPoints.length > 0
                    ? buildFilteredCellsForTile(
                        request.level,
                        request.col,
                        request.row,
                        request.layers,
                        { ...request.options, tileSizeDegrees: request.tileSizeDegrees },
                        request.filterPoints,
                        request.fullLayers
                    )
                    : buildSchemeTileCells(request.level, request.col, request.row, request.layers, {
                        ...request.options,
                        tileSizeDegrees: request.tileSizeDegrees
                    }));
        this.onTileCountChange = options.onTileCountChange;
        this.tileOptions = {
            multiplier: options.multiplier,
            baseElevation: options.baseElevation,
            layerHeight: options.layerHeight,
            color: options.color
        };
        this.showCodesState = options.showCodes ?? false;
        this.maxCodeLabels = options.maxCodeLabels ?? DEFAULT_MAX_CODE_LABELS;
        this.codeColorState = resolveColor(options.codeColor, Color.WHITE);
        this.highlightColorState = resolveColor(options.highlightColor, '#ff9500');
        this.selectedOpacity = options.selectedOpacity ?? DEFAULT_SELECTED_OPACITY;
        this.highlightOpacity = options.highlightOpacity ?? 0.9;
        this.cacheCapacity = this.maxTiles * CACHE_CAPACITY_FACTOR;
    }

    /** 当前驻留瓦片数量。 */
    get tileCount(): number {
        return this.tiles.size;
    }

    /**
     * 当前已生成体素总数：合并渲染 = 去重后的合并体素数（与命中格对应）；
     * 非合并 = 跨瓦片求和（含瓦片共享边重复）。
     */
    get cellCount(): number {
        if (this.mergedMode) return this.mergedCells.length;
        let count = 0;
        for (const record of this.tiles.values()) {
            count += record.cells.length;
        }
        return count;
    }

    /** 当前渲染 primitive 数量（非合并模式 = 每瓦片一个；合并模式 = 1 个合并 primitive）。 */
    get primitiveCount(): number {
        if (this.mergedMode) return this.mergedPrimitive ? 1 : 0;
        let count = 0;
        for (const record of this.tiles.values()) {
            if (record.primitive) count += 1;
        }
        return count;
    }

    /** 当前级别（未调用过 update 时为 undefined）。 */
    get level(): GeographicGridLevel | undefined {
        return this.levelState;
    }

    /** 当前驻留瓦片（只读，供调试/监控）。 */
    get managedTiles(): ReadonlyMap<string, ManagedTile> {
        return this.tiles;
    }

    /**
     * 按相机位置与级别调度瓦片。
     * - 级别变化：清空全部缓存后按新级别重建；
     * - 卸载不在视域范围内的瓦片；
     * - 加载新瓦片（距相机近者优先，受 maxTiles 限制）。
     */
    update(longitude: number, latitude: number, level: GeographicGridLevel): void {
        if (this.destroyed) return;
        this.lastLongitude = longitude;
        this.lastLatitude = latitude;
        if (this.paused) {
            // 暂停：不加载任何瓦片，但记录级别，恢复后可直接按最近相机参数调度。
            this.levelState = level;
            return;
        }
        if (level !== this.levelState) {
            this.clear();
            this.levelState = level;
        }
        this.desiredKeys = this.computeDesiredKeys(longitude, latitude, level);

        // 卸载不再需要的瓦片。
        for (const key of [...this.tiles.keys()]) {
            if (!this.desiredKeys.has(key)) this.unloadTile(key);
        }

        // 距相机中心近者优先加载缺失瓦片（不限制时加载全部视域瓦片）。
        const center = tileColumnRowOf(longitude, latitude, this.tileSizeDegrees);
        const missing = [...this.desiredKeys].filter(
            (key) => !this.tiles.has(key) && !this.loading.has(key)
        );
        missing.sort((a, b) => this.tileDistanceSq(a, center) - this.tileDistanceSq(b, center));
        for (const key of missing) {
            if (this.maxTiles > 0 && this.tiles.size + this.loading.size >= this.maxTiles) break;
            this.loadTile(key);
        }
        this.scene.requestRender();
    }

    /** 更新展示高度层：清空后按最近一次相机参数重建。 */
    setLayers(layers: number[]): void {
        if (this.destroyed) return;
        const next = [...layers]
            .filter((layer) => Number.isFinite(layer) && layer >= 1)
            .sort((a, b) => a - b);
        if (next.join(',') === this.layersState.join(',')) return;
        this.layersState = next;
        this.refreshAfterStateChange();
    }

    /**
     * 点过滤：只显示包含指定经纬度点的三维网格体素，其余隐藏。
     *
     * @param points 一个或多个经纬度点，支持 `[{ longitude, latitude }, ...]`
     *   或 `[[lon, lat], ...]`；传空数组 `[]` 清除过滤、恢复显示全部体素。
     *
     * 命中判定为水平包含（`west ≤ lon < east` 且 `south ≤ lat < north`），
     * 命中位置的全部展示层体素都会显示；后续新加载的瓦片同样套用该过滤
     * （非合并模式在瓦片加载时生效，合并模式在合并 primitive 重建后生效）。
     */
    setPointFilter(points: GridPointFilter): void {
        if (this.destroyed) return;
        this.pointFilter = this.normalizePointFilter(points);
        this.applyPointFilter();
        this.scene.requestRender();
    }

    /**
     * 几何高亮：把命中体素的线框加上高亮色（可带填充，其余网格保持显示）。
     * 输入与 setPointFilter 相同（点/线/面采样点，可带高程）；传空数组 `[]` 清除高亮
     * （若存在固定高亮则保留固定部分）。
     */
    setPointHighlight(points: GridPointFilter): void {
        if (this.destroyed) return;
        this.highlightShowLayers = undefined;
        this.highlightGroups = this.normalizeHighlightGroups([{ points }]);
        this.applyPointHighlight();
        this.scene.requestRender();
    }

    /**
     * 多组几何高亮：每组命中体素的线框/填充分别上各自样式（如多架飞机轨迹），
     * 组间同格时后组覆盖前组；传空数组 `[]` 清除全部活动高亮（保留固定高亮）。
     */
    setPointHighlightGroups(groups: ReadonlyArray<GridHighlightGroup>): void {
        if (this.destroyed) return;
        this.highlightShowLayers = undefined;
        this.highlightGroups = this.normalizeHighlightGroups(groups);
        this.applyPointHighlight();
        this.scene.requestRender();
    }

    /**
     * 飞行轨迹高亮：showLayers 中的层显示完整网格线，其余层只显示命中体素（并上各自样式）。
     * 每组 points 带高程 → 命中各自高度层体素（水平包含 + 垂直包含）。
     * 传空数组 `[]` 清除活动高亮（保留固定高亮）。
     */
    setFlightHighlight(
        groups: ReadonlyArray<GridHighlightGroup>,
        showLayers: readonly number[] = [1]
    ): void {
        if (this.destroyed) return;
        this.highlightShowLayers = [...showLayers]
            .filter((layer) => Number.isFinite(layer) && layer >= 1)
            .sort((a, b) => a - b);
        this.highlightGroups = this.normalizeHighlightGroups(groups);
        this.applyPointHighlight();
        this.scene.requestRender();
    }

    /** 固定当前高亮：快照到 pinned，此后清除/重建/级别变化都不会移除（在活动组之上叠加）。 */
    pinHighlight(): void {
        if (this.destroyed) return;
        this.pinnedGroups = this.highlightGroups.map((group) => ({
            ...group,
            points: [...group.points]
        }));
        this.pinnedShowLayers = this.highlightShowLayers ? [...this.highlightShowLayers] : undefined;
    }

    /** 解除固定：移除固定高亮快照，仅保留活动高亮。 */
    unpinHighlight(): void {
        if (this.destroyed) return;
        this.pinnedGroups = [];
        this.pinnedShowLayers = undefined;
        this.applyPointHighlight();
        this.scene.requestRender();
    }

    /** 是否存在固定高亮。 */
    get hasPinnedHighlight(): boolean {
        return this.pinnedGroups.length > 0;
    }

    /** 规范化高亮组输入（支持线框/填充样式）。 */
    private normalizeHighlightGroups(
        groups: ReadonlyArray<GridHighlightGroup>
    ): HighlightGroupInternal[] {
        return groups.map((group) => ({
            points: this.normalizePointFilter(group.points),
            color: resolveColor(group.color, this.highlightColorState),
            opacity:
                group.opacity !== undefined
                    ? Math.max(0, Math.min(1, group.opacity))
                    : this.highlightOpacity,
            fillColor:
                group.fillColor !== undefined
                    ? resolveColor(group.fillColor, this.highlightColorState)
                    : undefined,
            fillOpacity:
                group.fillOpacity !== undefined
                    ? Math.max(0, Math.min(1, group.fillOpacity))
                    : 0.5
        }));
    }

    /** 生效高亮组 = 活动组 + 固定组（固定在后，同格时固定色在上）。 */
    private effectiveHighlightGroups(): HighlightGroupInternal[] {
        return [...this.highlightGroups, ...this.pinnedGroups].filter(
            (group) => group.points.length > 0
        );
    }

    /** 生效显示层 = 活动 + 固定的 showLayers 并集。任一已设置（含空数组）即启用飞行显隐
     *  模式（空数组 = 只显命中体素、任何层都不全显）；都未设置 = 普通高亮全部可见。 */
    private effectiveShowLayers(): number[] | undefined {
        const anyActive = this.highlightShowLayers !== undefined;
        const anyPinned = this.pinnedShowLayers !== undefined;
        if (!anyActive && !anyPinned) return undefined;
        const layers: number[] = [];
        if (anyActive) layers.push(...(this.highlightShowLayers ?? []));
        if (anyPinned) layers.push(...(this.pinnedShowLayers ?? []));
        return [...new Set(layers)].sort((a, b) => a - b);
    }

    /** 恢复单个 primitive 的基底填充（fillColor × opacity）。 */
    private resetPrimitiveFill(primitive: BeidouGrid3DPrimitive): void {
        primitive.setColor(this.primitiveOptions.color ?? primitive.fillColor);
        primitive.setOpacity(this.primitiveOptions.opacity ?? 1);
    }

    /**
     * 套用几何高亮（活动 + 固定）：普通模式全部可见 + 各组上色；飞行模式
     * showLayers 全显、其余层只显命中体素。无高亮时恢复全部可见 + 基底填充/线框。
     */
    private applyPointHighlight(): void {
        const groups = this.effectiveHighlightGroups();
        if (groups.length === 0) {
            this.forEachRenderPrimitive((primitive) => {
                primitive.setAllCellsVisible(true);
                primitive.resetCellEdgeColors();
                this.resetPrimitiveFill(primitive);
            });
            return;
        }
        if (this.mergedMode && this.mergedPrimitive) {
            this.applyHighlightToPrimitive(this.mergedPrimitive, this.mergedCells, true);
            return;
        }
        for (const record of this.tiles.values()) {
            if (!record.primitive) continue;
            this.applyHighlightToPrimitive(record.primitive, record.cells, false);
        }
    }

    /** 对单个 primitive 套用当前高亮（普通/飞行模式；merged 用全局下标），瓦片加载时复用。 */
    private applyHighlightToPrimitive(
        primitive: BeidouGrid3DPrimitive,
        cells: readonly BeidouGridLevelCell[],
        merged: boolean
    ): void {
        const groups = this.effectiveHighlightGroups();
        const showLayers = this.effectiveShowLayers();
        if (groups.length === 0) {
            primitive.setAllCellsVisible(true);
            primitive.resetCellEdgeColors();
            this.resetPrimitiveFill(primitive);
            return;
        }
        // 每组命中下标（合并模式映射全局）。
        const matched = groups.map((group) => ({
            indices: merged
                ? this.matchingGlobalIndices(group.points)
                : this.matchingCellIndices(cells, group.points),
            group
        }));
        // 显隐：显示层全部显示 + 各组命中体素显示；普通模式全部可见。
        const show: number[] = [];
        for (const match of matched) show.push(...match.indices);
        if (showLayers !== undefined) {
            for (let i = 0; i < cells.length; i += 1) {
                const cell = cells[i];
                if (cell && showLayers.includes(cell.layer)) show.push(i);
            }
            primitive.setCellsVisibility(show);
        } else {
            primitive.setAllCellsVisible(true);
        }
        // 线框颜色（含透明度）。
        primitive.setCellsEdgeColorGroups(
            matched.map((match) => ({
                indices: match.indices,
                color: match.group.color,
                alpha: match.group.opacity
            }))
        );
        // 填充颜色：先恢复基底填充，再按组覆盖命中体素。
        this.resetPrimitiveFill(primitive);
        const fillGroups = matched
            .filter((match) => match.group.fillColor !== undefined)
            .map((match) => ({
                indices: match.indices,
                color: match.group.fillColor as Color,
                alpha: match.group.fillOpacity ?? 0.5
            }));
        if (fillGroups.length > 0) {
            primitive.setCellsColorGroups(fillGroups);
        }
    }

    /** 合并模式下：各组命中下标映射为合并 primitive 的全局下标（去重丢弃的 -1 跳过）。 */
    private matchingGlobalIndices(
        points: ReadonlyArray<{ longitude: number; latitude: number; height?: number }>
    ): number[] {
        const indices: number[] = [];
        for (const [key, record] of this.tiles) {
            const localMap = this.mergedIndex.get(key);
            if (!localMap) continue;
            for (const local of this.matchingCellIndices(record.cells, points)) {
                const globalIndex = localMap[local];
                if (globalIndex !== undefined && globalIndex >= 0) indices.push(globalIndex);
            }
        }
        return indices;
    }

    /**
     * 暂停/恢复瓦片生成：暂停时不加载任何瓦片（默认不显示 3D 网格时用），
     * 并卸载全部已加载瓦片；恢复后按最近一次相机参数重新调度。
     * 仅记录相机位置（update 仍记录 lastLongitude/lastLatitude），不影响后续恢复。
     */
    setPaused(paused: boolean): void {
        if (this.destroyed || paused === this.paused) return;
        this.paused = paused;
        if (paused) {
            this.clear();
        } else {
            this.applyIncrementalUpdate(); // 恢复调度（按最近相机/级别）
        }
        this.scene.requestRender();
    }

    /** 显示/隐藏全部网格体素（关闭网格按钮用）；后续新加载瓦片沿用该状态。 */
    setShow(show: boolean): void {
        if (this.destroyed || show === this.showState) return;
        this.showState = show;
        this.forEachRenderPrimitive((primitive) => primitive.setShow(show));
        this.scene.requestRender();
    }

    /**
     * 生成级体素过滤：瓦片加载时只保留命中 points 的体素（水平包含；点带高程时还需垂直包含），
     * fullLayers 中的层整层保留（叠加完整网格用）。传 null 清除过滤（恢复全量生成）。
     *
     * 用途：轨迹模式只生成轨迹经过的网格，避免"全足迹 × N 层"全量生成导致体素爆炸
     * （如 L7 下 10 层 × 全足迹 ≈ 25 万格，轨迹命中仅几百格）。
     * 变更后清空全部瓦片按最近一次相机参数重建；过滤状态在重建/级别变化后保持。
     */
    setCellGenerationFilter(
        points: GridPointFilter | null,
        fullLayers: readonly number[] = []
    ): void {
        if (this.destroyed) return;
        const nextFilter = points ? this.normalizePointFilter(points) : undefined;
        const nextLayers = [...fullLayers]
            .filter((layer) => Number.isFinite(layer) && layer >= 1)
            .sort((a, b) => a - b);
        const key = JSON.stringify([
            nextFilter ? nextFilter.map((p) => [p.longitude, p.latitude, p.height]) : null,
            nextLayers
        ]);
        if (key === this.cellGenerationKey) return;
        this.cellGenerationKey = key;
        this.cellGenerationFilter = nextFilter;
        this.cellGenerationFullLayers = nextLayers;
        this.refreshAfterStateChange();
    }

    /** 规范化点过滤输入（支持对象/数组写法，过滤非法坐标）。 */
    private normalizePointFilter(
        points: GridPointFilter
    ): Array<{ longitude: number; latitude: number; height?: number }> {
        const result: Array<{ longitude: number; latitude: number; height?: number }> = [];
        for (const p of points) {
            if (Array.isArray(p)) {
                const [lon, lat, height] = p;
                if (Number.isFinite(lon) && Number.isFinite(lat)) {
                    result.push({ longitude: lon, latitude: lat, height });
                }
            } else if (
                p &&
                typeof p === 'object' &&
                'longitude' in p &&
                Number.isFinite(p.longitude) &&
                Number.isFinite(p.latitude)
            ) {
                result.push({ longitude: p.longitude, latitude: p.latitude, height: p.height });
            }
        }
        return result;
    }

    /** 套用点过滤：命中的体素显示、其余隐藏；无过滤时恢复全部显示。 */
    private applyPointFilter(): void {
        if (this.pointFilter.length === 0) {
            this.forEachRenderPrimitive((primitive) => primitive.setAllCellsVisible(true));
            return;
        }
        if (this.mergedMode && this.mergedPrimitive) {
            const globalIndices: number[] = [];
            for (const [key, record] of this.tiles) {
                const localMap = this.mergedIndex.get(key);
                if (!localMap) continue;
                for (const local of this.matchingCellIndices(record.cells)) {
                    const globalIndex = localMap[local];
                    if (globalIndex !== undefined && globalIndex >= 0) globalIndices.push(globalIndex);
                }
            }
            this.mergedPrimitive.setCellsVisibility(globalIndices);
            return;
        }
        for (const record of this.tiles.values()) {
            if (!record.primitive) continue;
            record.primitive.setCellsVisibility(this.matchingCellIndices(record.cells));
        }
    }

    /**
     * 返回命中点集的体素下标。
     * 水平包含（west ≤ lon < east 且 south ≤ lat < north）；若点带高程，
     * 还需垂直包含（bottom ≤ height < top）才命中。
     */
    private matchingCellIndices(
        cells: readonly BeidouGridLevelCell[],
        points: ReadonlyArray<{ longitude: number; latitude: number; height?: number }> = this
            .pointFilter
    ): number[] {
        const indices: number[] = [];
        for (let i = 0; i < cells.length; i += 1) {
            const cell = cells[i];
            if (!cell) continue;
            for (const p of points) {
                if (
                    p.longitude >= cell.west &&
                    p.longitude < cell.east &&
                    p.latitude >= cell.south &&
                    p.latitude < cell.north &&
                    (p.height === undefined || (cell.bottom <= p.height && p.height < cell.top))
                ) {
                    indices.push(i);
                    break;
                }
            }
        }
        return indices;
    }

    /**
     * 更新每层层高（米）：层高决定体素顶/底面高度（生成时确定），
     * 变更后清空全部瓦片按最近一次相机参数重新生成（refreshAfterStateChange）。
     */
    setLayerHeight(meters: number): void {
        if (this.destroyed) return;
        const value = validatePositive(meters, 'layerHeight');
        if (value === this.tileOptions.layerHeight) return;
        this.tileOptions.layerHeight = value;
        this.refreshAfterStateChange();
    }

    /** 更新视域半径（米）：超出当前范围的瓦片将卸载、缺口补齐（增量调度不整清）。 */
    setViewRadiusMeters(meters: number): void {
        if (this.destroyed) return;
        this.viewRadiusMeters = validatePositive(meters, 'viewRadiusMeters');
        this.applyIncrementalUpdate();
    }

    /**
     * 更新驻留瓦片数量上限（<=0 表示不限制，加载视域内全部瓦片）。
     * 超出上限时以相机所在瓦片为中心裁剪窗口；上限调大后立即补齐缺失瓦片。
     * 增量调度（不整清），可随视域变化高频调用。
     */
    setMaxTiles(maxTiles: number): void {
        if (this.destroyed) return;
        this.maxTiles = maxTiles <= 0 ? 0 : Math.max(1, Math.floor(maxTiles));
        this.applyIncrementalUpdate();
    }

    /**
     * 更新瓦片边长（度）：只记录新边长，在下一次 update() 时按新边长重算
     * 瓦片范围（级别切换的 update 会整清旧瓦片，避免额外整清）。
     * 相比 setViewRadiusMeters/setMaxTiles 不主动重调度，调用方通常随后
     * 立即 update()（瓦片键按新边长网格重算，旧边长响应不会串入新网格）。
     */
    setTileSizeDegrees(tileSizeDegrees: number): void {
        if (this.destroyed) return;
        this.tileSizeDegrees = validatePositive(tileSizeDegrees, 'tileSizeDegrees');
    }

    /** 更新全部瓦片与后续新瓦片的填充颜色。 */
    setColor(color: string | Color): void {
        this.primitiveOptions = { ...this.primitiveOptions, color };
        this.forEachRenderPrimitive((primitive) => primitive.setColor(color));
        this.scene.requestRender();
    }

    /** 更新全部瓦片与后续新瓦片的填充透明度（0~1）。 */
    setOpacity(opacity: number): void {
        const value = Math.min(Math.max(opacity, 0), 1);
        this.primitiveOptions = { ...this.primitiveOptions, opacity: value };
        this.forEachRenderPrimitive((primitive) => primitive.setOpacity(value));
        this.scene.requestRender();
    }

    /** 更新全部瓦片与后续新瓦片的线框样式。 */
    setWireframe(options: BeidouGrid3DWireframeOptions): void {
        this.primitiveOptions = {
            ...this.primitiveOptions,
            wireframe: { ...(this.primitiveOptions.wireframe ?? {}), ...options }
        };
        this.forEachRenderPrimitive((primitive) => primitive.setWireframe(options));
        this.scene.requestRender();
    }

    /** 更新编码标签颜色（含已有标签与后续标签）。 */
    setCodeColor(color: string | Color): void {
        this.codeColorState = resolveColor(color, this.codeColorState);
        for (const record of this.tiles.values()) {
            for (const label of record.labels) {
                label.fillColor = this.codeColorState;
            }
        }
        this.scene.requestRender();
    }

    /** 更新点选高亮颜色（选中体素立即生效）。 */
    setHighlightColor(color: string | Color): void {
        this.highlightColorState = resolveColor(color, this.highlightColorState);
        const current = this.highlighted;
        if (current) {
            const target = this.primitiveTarget(current.key, current.index);
            target?.primitive.setCellColor(target.index, this.highlightColorState, this.selectedOpacity);
        }
        this.scene.requestRender();
    }

    /** 显示/隐藏编码标签（开启时为现有与后续瓦片统一管理标签）。 */
    setShowCodes(show: boolean): void {
        if (this.destroyed || show === this.showCodesState) return;
        this.showCodesState = show;
        if (!show) {
            this.labelCollection?.removeAll();
            for (const record of this.tiles.values()) record.labels.length = 0;
            this.labelCount = 0;
            this.scene.requestRender();
            return;
        }
        for (const [key, record] of this.tiles) {
            this.createTileLabels(key, record);
        }
        this.scene.requestRender();
    }

    /**
     * 拾取：按经纬度/高程反查体素（步骤 5）。
     * 高程缺省取第一层中心；返回瓦片键 + 实例索引 + 完整编码 + 体素数据。
     */
    pickAt(
        longitude: number,
        latitude: number,
        altitudeMeters?: number
    ): TilePickResult | undefined {
        if (this.destroyed || this.levelState === undefined) return undefined;
        const { col, row } = tileColumnRowOf(longitude, latitude, this.tileSizeDegrees);
        let key: string | undefined;
        let record: ManagedTile | undefined;
        let tileLevel = this.levelState;
        // 距离 LOD 下同一 col/row 可能驻留粗级别瓦片，按列行匹配实际记录。
        for (const [candidateKey, candidate] of this.tiles) {
            const parsed = parseTileKey(candidateKey);
            if (parsed.col === col && parsed.row === row) {
                key = candidateKey;
                record = candidate;
                tileLevel = parsed.level;
                break;
            }
        }
        if (!record) return undefined;
        const baseElevation = this.tileOptions.baseElevation ?? 0;
        const layerHeight = this.tileOptions.layerHeight ?? 100;
        const altitude = altitudeMeters ?? baseElevation + layerHeight / 2;
        const maxLayer = this.layersState.length > 0 ? Math.max(...this.layersState) : 1;
        const layer = Math.min(
            Math.max(Math.floor((altitude - baseElevation) / layerHeight) + 1, 1),
            maxLayer
        );
        const index = record.cells.findIndex(
            (cell) =>
                cell.layer === layer &&
                longitude >= cell.west &&
                longitude < cell.east &&
                latitude >= cell.south &&
                latitude < cell.north
        );
        if (index < 0) return undefined;
        const cell = record.cells[index] as BeidouGridLevelCell;
        return {
            key: key as string,
            index,
            code: `${getGeographicGridCode(longitude, latitude, tileLevel)}H${cell.layer}`,
            cell
        };
    }

    /** 高亮指定体素（跨瓦片：清掉旧高亮后在新瓦片设置）。 */
    highlightCell(pick: TilePickResult): void {
        if (this.destroyed) return;
        this.clearHighlight();
        const target = this.primitiveTarget(pick.key, pick.index);
        if (!target) return;
        target.primitive.setCellColor(target.index, this.highlightColorState, this.selectedOpacity);
        this.highlighted = { key: pick.key, index: pick.index };
        this.scene.requestRender();
    }

    /** 清空点选高亮（恢复填充色）。 */
    clearHighlight(): void {
        const current = this.highlighted;
        if (!current) return;
        const target = this.primitiveTarget(current.key, current.index);
        if (target) {
            target.primitive.setCellColor(target.index, target.primitive.fillColor);
        }
        this.highlighted = undefined;
        this.scene.requestRender();
    }

    /**
     * 悬浮/选中高亮单个体素边框（如叠加网格透明填充时高亮边框可见）。
     * 传入 pick 高亮该格，传入 undefined 清除上一个高亮（恢复默认线框色）。
     * 注意：恢复逻辑为默认线框色，若该格已应用几何高亮组（setPointHighlight 等）
     * 会被覆盖为默认色，调用方须自行重套高亮组样式。
     */
    setCellEdgeHighlight(
        pick: TilePickResult | undefined,
        color: string | Color,
        alpha: number
    ): void {
        if (this.destroyed) return;
        if (this.highlightedEdge) {
            const prev = this.primitiveTarget(this.highlightedEdge.key, this.highlightedEdge.index);
            if (prev) {
                const wf = this.primitiveOptions.wireframe;
                prev.primitive.setCellsEdgeColor(
                    [prev.index],
                    wf?.color ?? TILE_MANAGER_DEFAULT_STYLE.wireframeColor,
                    wf?.opacity ?? TILE_MANAGER_DEFAULT_STYLE.wireframeOpacity
                );
            }
            this.highlightedEdge = undefined;
        }
        if (!pick) {
            this.scene.requestRender();
            return;
        }
        const target = this.primitiveTarget(pick.key, pick.index);
        if (!target) return;
        const resolved = resolveColor(color, Color.WHITE);
        target.primitive.setCellsEdgeColor([target.index], resolved, alpha);
        this.highlightedEdge = { key: pick.key, index: pick.index, color: resolved, alpha };
        this.scene.requestRender();
    }

    /** 清除悬浮/选中单格边框高亮（恢复默认线框色）。 */
    clearCellEdgeHighlight(): void {
        if (this.destroyed) return;
        this.setCellEdgeHighlight(undefined, Color.WHITE, 1);
    }

    /**
     * 空闲预加载相邻环瓦片（步骤 7）：requestIdleCallback 不可用时回退 setTimeout。
     * 只预生成体素数据写入 cellCache（不建 primitive），update 命中缓存后直接加载。
     */
    preload(): void {
        if (
            this.destroyed ||
            this.paused ||
            this.lastLongitude === undefined ||
            this.lastLatitude === undefined ||
            this.levelState === undefined
        ) {
            return;
        }
        const longitude = this.lastLongitude;
        const latitude = this.lastLatitude;
        const level = this.levelState;
        const idle = (globalThis as { requestIdleCallback?: (cb: () => void) => unknown })
            .requestIdleCallback;
        const schedule: (callback: () => void) => unknown =
            typeof idle === 'function' ? (callback) => idle.call(globalThis, callback) : (callback) => setTimeout(callback, 0);
        schedule(() => {
            if (this.destroyed || level !== this.levelState) return;
            const range = this.computeDesiredRange(longitude, latitude);
            const ring: string[] = [];
            for (let col = range.colLo - 1; col <= range.colHi + 1; col += 1) {
                for (let row = range.rowLo - 1; row <= range.rowHi + 1; row += 1) {
                    const key = tileKeyOf(level, col, row);
                    if (this.desiredKeys.has(key)) continue;
                    if (this.tiles.has(key) || this.loading.has(key) || this.cellCache.has(key)) continue;
                    ring.push(key);
                }
            }
            for (const key of ring) {
                if (this.destroyed || this.cellCache.size >= this.cacheCapacity) break;
                this.prefetchTile(key);
            }
        });
    }

    /** 清空全部瓦片、进行中的加载与预加载缓存（级别切换由 update 内部调用）。 */
    clear(): void {
        if (this.mergedRebuildTimer !== undefined) {
            clearTimeout(this.mergedRebuildTimer);
            this.mergedRebuildTimer = undefined;
        }
        this.mergedRebuildPending = false;
        this.mergedQueuedSince = undefined;
        for (const key of [...this.tiles.keys()]) {
            this.unloadTile(key);
        }
        this.loading.clear();
        this.cellCache.clear();
        this.desiredKeys.clear();
        this.tileCells.clear();
        this.destroyMergedPrimitive();
        this.clearHighlight();
        this.labelCollection?.removeAll();
        this.labelCount = 0;
        // 清空过程中 unloadTile 会再次入队重建，此处统一收尾取消。
        if (this.mergedRebuildTimer !== undefined) {
            clearTimeout(this.mergedRebuildTimer);
            this.mergedRebuildTimer = undefined;
        }
        this.mergedRebuildPending = false;
        this.mergedQueuedSince = undefined;
    }

    /** 销毁：卸载全部瓦片并注销。 */
    destroy(): void {
        if (this.destroyed) return;
        this.clear();
        this.destroyed = true;
    }

    // ── 内部实现 ────────────────────────────────────────────────────────────

    /** 按最近一次相机参数重新调度（不整清；级别/层变化除外）。 */
    private applyIncrementalUpdate(): void {
        if (this.lastLongitude === undefined || this.lastLatitude === undefined || this.levelState === undefined) {
            return;
        }
        this.update(this.lastLongitude, this.lastLatitude, this.levelState);
    }

    private refreshAfterStateChange(): void {
        this.clear();
        if (this.lastLongitude === undefined || this.lastLatitude === undefined || this.levelState === undefined) {
            return;
        }
        this.update(this.lastLongitude, this.lastLatitude, this.levelState);
    }

    /**
     * 计算视域覆盖的瓦片列/行区间。
     * maxTiles <= 0（不限制）时返回视域真实范围；否则超出
     * maxTiles 容量时以相机所在瓦片为中心裁剪窗口。
     */
    private computeDesiredRange(
        longitude: number,
        latitude: number
    ): { colLo: number; colHi: number; rowLo: number; rowHi: number } {
        const tileSize = this.tileSizeDegrees;
        const clampedLatitude = Math.max(Math.min(latitude, 89.9), -89.9);
        const cosLatitude = Math.cos(CesiumMath.toRadians(clampedLatitude));
        const dLat = this.viewRadiusMeters / 111320;
        const dLon = this.viewRadiusMeters / (111320 * Math.max(cosLatitude, 1e-3));

        let colLo = tileColumnRowOf(longitude - dLon, latitude, tileSize).col;
        let colHi = tileColumnRowOf(longitude + dLon, latitude, tileSize).col;
        let rowLo = tileColumnRowOf(longitude, latitude + dLat, tileSize).row;
        let rowHi = tileColumnRowOf(longitude, latitude - dLat, tileSize).row;

        if (this.maxTiles > 0) {
            const span = Math.max(1, Math.floor(Math.sqrt(this.maxTiles)));
            const half = Math.floor(span / 2);
            const center = tileColumnRowOf(longitude, latitude, tileSize);
            colLo = Math.max(colLo, center.col - half);
            colHi = Math.min(colHi, center.col - half + span - 1);
            rowLo = Math.max(rowLo, center.row - half);
            rowHi = Math.min(rowHi, center.row - half + span - 1);
        }
        return { colLo, colHi, rowLo, rowHi };
    }

    /** 计算视域覆盖的瓦片键集合（超限时以相机所在瓦片为中心裁剪到 maxTiles 内）。 */
    private computeDesiredKeys(
        longitude: number,
        latitude: number,
        level: GeographicGridLevel
    ): Set<string> {
        const { colLo, colHi, rowLo, rowHi } = this.computeDesiredRange(longitude, latitude);
        const keys = new Set<string>();
        let centerCol = colLo;
        let centerRow = rowLo;
        if (this.distanceLod) {
            const center = tileColumnRowOf(longitude, latitude, this.tileSizeDegrees);
            centerCol = Math.max(colLo, Math.min(colHi, center.col));
            centerRow = Math.max(rowLo, Math.min(rowHi, center.row));
        }
        const halfSpanCol = Math.max(1, (colHi - colLo + 1) / 2);
        const halfSpanRow = Math.max(1, (rowHi - rowLo + 1) / 2);
        for (let col = colLo; col <= colHi; col += 1) {
            for (let row = rowLo; row <= rowHi; row += 1) {
                let tileLevel = level;
                if (this.distanceLod && level > 1) {
                    const distance = Math.max(
                        Math.abs(col - centerCol) / halfSpanCol,
                        Math.abs(row - centerRow) / halfSpanRow
                    );
                    let offset = 0;
                    for (const band of DISTANCE_LOD_BANDS) {
                        if (distance >= band.ratio) offset = band.offset;
                        else break;
                    }
                    tileLevel = Math.max(1, level - offset) as GeographicGridLevel;
                }
                keys.add(tileKeyOf(tileLevel, col, row));
            }
        }
        return keys;
    }

    private tileDistanceSq(key: string, center: { col: number; row: number }): number {
        const parsed = parseTileKey(key);
        const dCol = parsed.col - center.col;
        const dRow = parsed.row - center.row;
        return dCol * dCol + dRow * dRow;
    }

    private loadTile(key: string): void {
        // 命中预加载缓存：直接建 primitive，不再请求生成。
        const cached = this.cellCache.get(key);
        if (cached) {
            this.cellCache.delete(key);
            this.finishLoad(key, cached);
            return;
        }
        const parsed = parseTileKey(key);
        this.loading.add(key);
        const request: TileRequest = {
            level: parsed.level,
            col: parsed.col,
            row: parsed.row,
            layers: [...this.layersState],
            tileSizeDegrees: this.tileSizeDegrees,
            options: { ...this.tileOptions },
            filterPoints: this.cellGenerationFilter,
            fullLayers: this.cellGenerationFullLayers
        };
        try {
            const result = this.requestCells(request);
            if (result instanceof Promise) {
                void result
                    .then((cells) => this.finishLoad(key, cells))
                    .catch((error: unknown) => {
                        this.loading.delete(key);
                        console.error('[TileManager] 瓦片生成失败：', key, error);
                    });
            } else {
                this.finishLoad(key, result);
            }
        } catch (error) {
            this.loading.delete(key);
            console.error('[TileManager] 瓦片生成失败：', key, error);
        }
    }

    private finishLoad(key: string, cells: BeidouGridLevelCell[]): void {
        this.loading.delete(key);
        // 异步结果返回时可能已过期（级别切换/范围变化/已销毁），直接丢弃。
        if (this.destroyed || !this.desiredKeys.has(key)) return;
        if (cells.length === 0) return;
        // 生成级过滤：只保留命中过滤点的体素（轨迹模式），fullLayers 层整层保留（叠加模式）。
        if (this.cellGenerationFilter && this.cellGenerationFilter.length > 0) {
            const keep = new Set(this.matchingCellIndices(cells, this.cellGenerationFilter));
            const fullLayers = this.cellGenerationFullLayers;
            cells = cells.filter((cell, i) => fullLayers.includes(cell.layer) || keep.has(i));
            if (cells.length === 0) return;
        }
        if (this.mergedMode) {
            // 合并渲染：不建 per-tile primitive，体素并入全局合并 primitive。
            this.tileCells.set(key, cells);
            const record: ManagedTile = {
                primitive: undefined,
                boundingSphere: computeTileBoundingSphere(cells),
                cells,
                labels: []
            };
            this.tiles.set(key, record);
            if (this.showCodesState) {
                this.createTileLabels(key, record);
            }
            this.scheduleMergedRebuild();
            this.onTileCountChange?.(this.tiles.size);
            this.scene.requestRender();
            return;
        }
        const primitive = new BeidouGrid3DPrimitive(cells as BeidouGrid3DCell[], {
            ...this.primitiveOptions,
            scene: this.scene as unknown as SceneLike
        });
        this.scene.primitives?.add(primitive);
        const record: ManagedTile = {
            primitive,
            boundingSphere: computeTileBoundingSphere(cells),
            cells,
            labels: []
        };
        this.tiles.set(key, record);
        // 点过滤：新瓦片体素套用当前过滤（命中的显示、其余隐藏）。
        if (this.pointFilter.length > 0) {
            primitive.setCellsVisibility(this.matchingCellIndices(cells));
        }
        // 几何高亮：新瓦片体素套用当前高亮（普通/飞行模式）。
        this.applyHighlightToPrimitive(primitive, cells, false);
        // 网格整体显隐状态。
        if (!this.showState) primitive.setShow(false);
        if (this.showCodesState) {
            this.createTileLabels(key, record);
        }
        this.onTileCountChange?.(this.tiles.size);
        this.scene.requestRender();
    }

    private unloadTile(key: string): void {
        const record = this.tiles.get(key);
        if (!record) return;
        // 移除该瓦片的编码标签（标签由 LabelCollection 统一管理）。
        for (const label of record.labels) {
            this.labelCollection?.remove(label);
        }
        this.labelCount = Math.max(0, this.labelCount - record.labels.length);
        record.labels.length = 0;
        if (this.highlighted?.key === key) this.highlighted = undefined;
        if (record.primitive) {
            this.scene.primitives?.remove(record.primitive);
            record.primitive.destroy();
        } else if (this.mergedMode) {
            this.tileCells.delete(key);
            this.scheduleMergedRebuild();
        }
        this.tiles.delete(key);
        this.onTileCountChange?.(this.tiles.size);
    }

    // ── 合并渲染（merged 模式）────────────────────────────────────────────

    /** 遍历全部渲染 primitive（合并模式只有 1 个，瓦片模式每个瓦片 1 个）。 */
    private forEachRenderPrimitive(callback: (primitive: BeidouGrid3DPrimitive) => void): void {
        if (this.mergedMode) {
            if (this.mergedPrimitive) callback(this.mergedPrimitive);
            return;
        }
        for (const record of this.tiles.values()) {
            if (record.primitive) callback(record.primitive);
        }
    }

    /** 解析体素所在渲染 primitive 与全局实例下标（合并模式映射到合并 primitive）。 */
    private primitiveTarget(
        key: string,
        localIndex: number
    ): { primitive: BeidouGrid3DPrimitive; index: number } | undefined {
        if (this.mergedMode && this.mergedPrimitive) {
            const localMap = this.mergedIndex.get(key);
            const globalIndex = localMap?.[localIndex];
            if (globalIndex === undefined || globalIndex < 0) return undefined;
            return { primitive: this.mergedPrimitive, index: globalIndex };
        }
        const primitive = this.tiles.get(key)?.primitive;
        if (!primitive) return undefined;
        return { primitive, index: localIndex };
    }

    /**
     * 重建合并 primitive：按瓦片键稳定排序拼接全部驻留瓦片体素。
     * 调度采用「静默窗口 + 最长等待」：瓦片仍持续到达时顺延重建，
     * 把同一加载突发合并成一次全量重建，避免每到达一片就 O(n) 重建一次；
     * 超过最长等待仍强制重建，保证长时间加载时画面逐步更新。
     */
    private scheduleMergedRebuild(): void {
        if (!this.mergedMode || this.mergedRebuildPending) return;
        this.mergedRebuildPending = true;
        this.mergedQueuedSince ??= performance.now();
        this.mergedRebuildTimer = setTimeout(() => this.runMergedRebuildCheck(), 0);
    }

    /** 静默窗口检查：无瓦片在途或等待超时时执行一次重建。 */
    private runMergedRebuildCheck(): void {
        this.mergedRebuildTimer = undefined;
        if (this.destroyed) {
            this.mergedRebuildPending = false;
            this.mergedQueuedSince = undefined;
            return;
        }
        const elapsed = performance.now() - (this.mergedQueuedSince ?? performance.now());
        if (this.loading.size > 0 && elapsed < MERGE_REBUILD_MAX_WAIT_MS) {
            this.mergedRebuildTimer = setTimeout(() => this.runMergedRebuildCheck(), MERGE_REBUILD_QUIET_MS);
            return;
        }
        this.mergedRebuildPending = false;
        this.mergedQueuedSince = undefined;
        this.rebuildMerged();
    }

    private rebuildMerged(): void {
        if (!this.mergedMode || this.destroyed) return;
        const keys = [...this.tileCells.keys()].sort();
        const cells: BeidouGridLevelCell[] = [];
        // 跨瓦片去重：边界格被相邻瓦片重复生成（瓦片小于格尺寸时甚至整格重复，
        // 如 1/32° 瓦片对 L1 的 0.5° 格 → 256 份副本），合并时只保留一份；
        // 体素边界同源剖分，west/south/layer 三元组即可唯一标识。
        const seen = new Set<string>();
        this.mergedIndex.clear();
        for (const key of keys) {
            const tileCells = this.tileCells.get(key);
            if (!tileCells || tileCells.length === 0) continue;
            const localMap = new Array<number>(tileCells.length);
            for (let i = 0; i < tileCells.length; i += 1) {
                const cell = tileCells[i];
                if (!cell) continue;
                const cellKey = `${cell.west}:${cell.south}:${cell.layer}`;
                if (seen.has(cellKey)) {
                    localMap[i] = -1;
                    continue;
                }
                seen.add(cellKey);
                localMap[i] = cells.length;
                cells.push(cell);
            }
            this.mergedIndex.set(key, localMap);
        }
        this.mergedCells = cells;
        if (cells.length === 0) {
            this.destroyMergedPrimitive();
            this.scene.requestRender();
            return;
        }
        if (!this.mergedPrimitive) {
            this.mergedPrimitive = new BeidouGrid3DPrimitive(cells as BeidouGrid3DCell[], {
                ...this.primitiveOptions,
                scene: this.scene as unknown as SceneLike
            });
            this.scene.primitives?.add(this.mergedPrimitive);
        } else {
            this.mergedPrimitive.setCells(cells as BeidouGrid3DCell[]);
        }
        // 网格整体显隐状态。
        if (!this.showState) this.mergedPrimitive.setShow(false);
        // 高亮重映射：瓦片仍在时按新全局下标重新高亮。
        const highlighted = this.highlighted;
        if (highlighted) {
            const target = this.primitiveTarget(highlighted.key, highlighted.index);
            if (target) {
                target.primitive.setCellColor(target.index, this.highlightColorState, this.selectedOpacity);
            } else {
                this.highlighted = undefined;
            }
        }
        // 单格边框高亮（悬浮/选中）重映射：瓦片仍在时按新全局下标重设线框色。
        const highlightedEdge = this.highlightedEdge;
        if (highlightedEdge) {
            const target = this.primitiveTarget(highlightedEdge.key, highlightedEdge.index);
            if (target) {
                target.primitive.setCellsEdgeColor(
                    [target.index],
                    highlightedEdge.color,
                    highlightedEdge.alpha
                );
            } else {
                this.highlightedEdge = undefined;
            }
        }
        // 点过滤：合并重建后重新套用（新瓦片并入合并体素后保持过滤）。
        if (this.pointFilter.length > 0) this.applyPointFilter();
        // 几何高亮：合并重建后重新套用（新瓦片并入合并体素后保持高亮）。
        if (this.highlightGroups.some((group) => group.points.length > 0)) this.applyPointHighlight();
        this.scene.requestRender();
    }

    private destroyMergedPrimitive(): void {
        if (this.mergedPrimitive) {
            this.scene.primitives?.remove(this.mergedPrimitive);
            this.mergedPrimitive.destroy();
            this.mergedPrimitive = undefined;
        }
        this.mergedCells = [];
        this.mergedIndex.clear();
    }

    // ── 标签与预加载 ─────────────────────────────────────────────────────────

    private ensureLabelCollection(): LabelCollection | undefined {
        if (!this.scene.primitives) return undefined;
        if (!this.labelCollection) {
            this.labelCollection = new LabelCollection();
            this.scene.primitives.add(this.labelCollection);
        }
        return this.labelCollection;
    }

    /** 为瓦片创建编码标签（全局 maxCodeLabels 限额、瓦片内等步长抽稀）。 */
    private createTileLabels(key: string, record: ManagedTile): void {
        const collection = this.ensureLabelCollection();
        if (!collection || this.levelState === undefined) return;
        const level = parseTileKey(key).level;
        const cells = record.cells;
        // 全局剩余标签预算：与驻留瓦片数无关（maxTiles=0 不限制时也不会爆炸）。
        const budget =
            this.maxCodeLabels <= 0
                ? cells.length
                : Math.max(0, this.maxCodeLabels - this.labelCount);
        const stride = Math.max(1, Math.ceil(cells.length / budget));
        try {
            const distanceDisplayCondition = new DistanceDisplayCondition(0, CODE_LABEL_MAX_DISTANCE);
            // 近大远小规则（一直生效）：500m 处 1.3 倍，随距离渐小至 25km 处 0.55 倍。
            const scaleByDistance = new NearFarScalar(500, 1.3, CODE_LABEL_MAX_DISTANCE, 0.55);
            for (let i = 0; i < cells.length && record.labels.length < budget; i += stride) {
                const cell = cells[i];
                if (!cell) continue;
                const longitude = (cell.west + cell.east) / 2;
                const latitude = (cell.south + cell.north) / 2;
                const label = collection.add({
                    position: Cartesian3.fromDegrees(
                        longitude,
                        latitude,
                        (cell.bottom + cell.top) / 2
                    ),
                    text: `${getGeographicGridCode(longitude, latitude, level)}H${cell.layer}`,
                    font: '11px Consolas, monospace',
                    fillColor: this.codeColorState,
                    horizontalOrigin: HorizontalOrigin.CENTER,
                    verticalOrigin: VerticalOrigin.CENTER,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY,
                    distanceDisplayCondition,
                    scaleByDistance
                });
                record.labels.push(label);
                this.labelCount += 1;
            }
        } catch (error) {
            // 标签创建失败（如无 DOM 环境）不影响瓦片渲染。
            console.warn('[TileManager] 编码标签创建失败：', error);
        }
    }

    /** 预生成瓦片数据写入缓存（不进 loading，避免与正常加载竞争）。 */
    private prefetchTile(key: string): void {
        const parsed = parseTileKey(key);
        const request: TileRequest = {
            level: parsed.level,
            col: parsed.col,
            row: parsed.row,
            layers: [...this.layersState],
            tileSizeDegrees: this.tileSizeDegrees,
            options: { ...this.tileOptions }
        };
        try {
            const result = this.requestCells(request);
            if (result instanceof Promise) {
                void result.then((cells) => this.cacheCells(key, cells)).catch(() => undefined);
            } else {
                this.cacheCells(key, result);
            }
        } catch {
            // 预加载失败静默忽略，正常加载时仍会重试。
        }
    }

    /** 写入预加载缓存（超过容量时按插入顺序淘汰最旧项）。 */
    private cacheCells(key: string, cells: BeidouGridLevelCell[]): void {
        if (this.destroyed || this.cellCache.has(key)) return;
        if (this.cellCache.size >= this.cacheCapacity) {
            const oldest = this.cellCache.keys().next().value;
            if (oldest !== undefined) this.cellCache.delete(oldest);
        }
        this.cellCache.set(key, cells);
    }
}
