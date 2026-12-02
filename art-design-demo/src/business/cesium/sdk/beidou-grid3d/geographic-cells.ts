/**
 * 九级规则体素生成器（内置九级网格剖分规则）。
 *
 * GroundGridLayer 是规则驱动的贴地网格；BeidouGrid3DPrimitive 本身只接收
 * 任意矩形体素数据、不感知九级规则。本模块把「按九级规则切格 + 对齐全球
 * 剖分线」内置到 SDK：体素边界与 GroundGridLayer 经纬线像素级重合，
 * 每个体素恰为九级网格的整数格（或 ×multiplier 聚合格），
 * 用 getGeographicGridCode 反查的编码与贴地网格完全一致。
 */
import {
    getGeographicGridDefinition,
    type GeographicGridLevel
} from '../grid/grid-code';
import type { BeidouGrid3DCell } from './types';
import type { Color } from 'cesium';

/** 带高度层号的北斗网格体素。 */
export type BeidouGridLevelCell = BeidouGrid3DCell & { layer: number };

/** 按九级规则生成体素的配置。 */
export interface BeidouGridLevelCellOptions {
    /** 对齐的九级级别：体素格尺寸 = 该级别 resolutionDegrees × multiplier。 */
    level: GeographicGridLevel;
    /** 聚合格倍数（每个体素覆盖 multiplier × multiplier 个基准格），默认 1。 */
    multiplier?: number;
    /** 生成中心（与 columns/rows 一起使用；起点对齐剖分线后对称展开）。 */
    center?: { longitude: number; latitude: number };
    /** 覆盖列数（配合 center），默认 1。 */
    columns?: number;
    /** 覆盖行数（配合 center），默认 1。 */
    rows?: number;
    /** 覆盖四至（与 center 二选一；四至自动向外取整到该级别剖分线）。 */
    extent?: { west: number; south: number; east: number; north: number };
    /** 底面抬升（米，椭球高），默认 0。 */
    baseElevation?: number;
    /** 每层层高（米），默认 100。 */
    layerHeight?: number;
    /** 要生成的高度层号（1 起），默认 [1]。 */
    layers?: number[];
    /** 体素填充颜色，默认 undefined（沿用 primitive 全局颜色）。 */
    color?: string | Color;
}

/** 按瓦片生成体素的配置（buildCellsForTile 的 options 参数，可序列化传入 Worker）。 */
export interface BeidouGridTileOptions {
    /** 聚合格倍数（每个体素覆盖 multiplier × multiplier 个基准格），默认 1。 */
    multiplier?: number;
    /**
     * 瓦片边长（度），默认 = 体素格尺寸（单格瓦片）。
     * 无需是体素格尺寸的整数倍：函数会生成与瓦片相交的
     * 全球剖分线对齐格（边界格可能被相邻瓦片共享，组装时去重）。
     */
    tileSizeDegrees?: number;
    /** 底面抬升（米，椭球高），默认 0。 */
    baseElevation?: number;
    /** 每层层高（米），默认 100。 */
    layerHeight?: number;
    /** 体素填充颜色，默认 undefined（沿用 primitive 全局颜色）。 */
    color?: string | Color;
}

// EPSILON 吸收浮点误差：坐标恰在剖分线上时 floor/ceil 不越界。
const EPSILON = 1e-9;

/** 经度向下对齐到全球剖分线：west = -180 + k × resolution（k 整数）。 */
function alignWest(longitude: number, resolution: number): number {
    return Math.floor((longitude + 180) / resolution + EPSILON) * resolution - 180;
}

/** 纬度向上对齐到全球剖分线：north = 90 - k × resolution（k 整数）。 */
function alignSouth(latitude: number, resolution: number): number {
    return 90 - Math.ceil((90 - latitude) / resolution - EPSILON) * resolution;
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

/** 按“层 → 行 → 列”顺序向 cells 追加一个矩形块（layers 为已排序层号）。 */
function appendBlockCells(
    cells: BeidouGridLevelCell[],
    westStart: number,
    southStart: number,
    cols: number,
    rows: number,
    cellResolution: number,
    layers: number[],
    baseElevation: number,
    layerHeight: number,
    color: string | Color | undefined
): void {
    for (const layer of layers) {
        const bottom = baseElevation + (layer - 1) * layerHeight;
        const top = bottom + layerHeight;
        for (let row = 0; row < rows; row += 1) {
            for (let col = 0; col < cols; col += 1) {
                cells.push({
                    west: westStart + col * cellResolution,
                    east: westStart + (col + 1) * cellResolution,
                    south: southStart + row * cellResolution,
                    north: southStart + (row + 1) * cellResolution,
                    bottom,
                    top,
                    layer,
                    color
                });
            }
        }
    }
}

/**
 * 按九级规则生成北斗网格体素（体素边界对齐全球剖分线）。
 * 范围二选一：`center + columns/rows`（按中心对称展开）或 `extent`（四至向外取整）。
 */
export function createBeidouGridLevelCells(options: BeidouGridLevelCellOptions): BeidouGridLevelCell[] {
    const resolution =
        getGeographicGridDefinition(options.level).resolutionDegrees * (options.multiplier ?? 1);
    const baseElevation = options.baseElevation ?? 0;
    const layerHeight = options.layerHeight ?? 100;
    const layers = [...(options.layers ?? [1])]
        .filter((layer) => Number.isFinite(layer) && layer >= 1)
        .sort((a, b) => a - b);
    if (layers.length === 0) return [];

    let westStart: number;
    let southStart: number;
    let cols: number;
    let rows: number;

    if (options.extent) {
        // 四至向外取整到全球剖分线（与 GroundGridLayer 同源），保证两套格线重合。
        const west = Math.floor((options.extent.west + 180) / resolution - EPSILON) * resolution - 180;
        const east = Math.ceil((options.extent.east + 180) / resolution + EPSILON) * resolution - 180;
        const south = 90 - Math.ceil((90 - options.extent.south) / resolution + EPSILON) * resolution;
        const north = 90 - Math.floor((90 - options.extent.north) / resolution - EPSILON) * resolution;
        westStart = clamp(west, -180, 180 - resolution);
        southStart = clamp(south, -90, 90 - resolution);
        cols = Math.max(1, Math.round((clamp(east, -180, 180) - westStart) / resolution));
        rows = Math.max(1, Math.round((clamp(north, -90, 90) - southStart) / resolution));
    } else {
        const lon = options.center?.longitude ?? 0;
        const lat = options.center?.latitude ?? 0;
        cols = Math.max(1, options.columns ?? 1);
        rows = Math.max(1, options.rows ?? 1);
        // 起点对齐到剖分线后按中心格对称展开，中心大致位于网格正中。
        const alignedWest = alignWest(lon, resolution);
        const alignedSouth = alignSouth(lat, resolution);
        const centerCol = Math.floor((lon - alignedWest) / resolution);
        const centerRow = Math.floor((lat - alignedSouth) / resolution);
        westStart = alignedWest + (centerCol - Math.floor((cols - 1) / 2)) * resolution;
        southStart = alignedSouth + (centerRow - Math.floor((rows - 1) / 2)) * resolution;
    }

    const cells: BeidouGridLevelCell[] = [];
    appendBlockCells(
        cells,
        westStart,
        southStart,
        cols,
        rows,
        resolution,
        layers,
        baseElevation,
        layerHeight,
        options.color
    );
    return cells;
}

/**
 * 按瓦片生成北斗网格体素——纯函数，仅依赖入参、不访问外部状态，
 * 可在主线程或 Worker 中调用（本模块无 Cesium 运行时依赖）。
 *
 * 瓦片四至自西经 -180°、北纬 90° 起算（与九级剖分线同源），
 * col/row 越界（两极/±180 之外）时瓦片自动裁剪到合法范围。
 *
 * 体素格始终锚定全球剖分线（而非瓦片原点）：瓦片边长不一定是
 * 格尺寸的整数倍（如 1/32° 瓦片对 1/60° 四级格），函数取与瓦片
 * **相交**的格（首格 floor、末格 ceil）。边界格可能同时属于相邻
 * 瓦片，组装完整网格时需按 (west, south, layer) 去重。
 *
 * 返回顺序与 createBeidouGridLevelCells 一致：层 → 行 → 列。
 */
export function buildCellsForTile(
    level: GeographicGridLevel,
    col: number,
    row: number,
    layers: number[],
    options: BeidouGridTileOptions = {}
): BeidouGridLevelCell[] {
    const multiplier = options.multiplier ?? 1;
    const cellResolution = getGeographicGridDefinition(level).resolutionDegrees * multiplier;
    const tileSize = options.tileSizeDegrees ?? cellResolution;
    if (!Number.isFinite(tileSize) || tileSize <= 0) {
        throw new RangeError(`[buildCellsForTile] tileSizeDegrees must be greater than 0: ${tileSize}.`);
    }
    if (!Number.isFinite(col) || !Number.isFinite(row)) {
        throw new RangeError(`[buildCellsForTile] col/row must be finite numbers: ${col}, ${row}.`);
    }
    const baseElevation = options.baseElevation ?? 0;
    const layerHeight = options.layerHeight ?? 100;
    const sortedLayers = [...layers]
        .filter((layer) => Number.isFinite(layer) && layer >= 1)
        .sort((a, b) => a - b);
    if (sortedLayers.length === 0) return [];

    // 瓦片四至（自 -180/90 起；可能部分超出全球范围，裁剪到合法区间）。
    const tileWest = -180 + col * tileSize;
    const tileNorth = 90 - row * tileSize;
    const westStart = Math.max(tileWest, -180);
    const eastEnd = Math.min(tileWest + tileSize, 180);
    const northEnd = Math.min(tileNorth, 90);
    const southStart = Math.max(tileNorth - tileSize, -90);

    // 与瓦片相交的九级格索引区间（全球剖分线对齐）。
    const globalCols = Math.round(360 / cellResolution);
    const globalRows = Math.round(180 / cellResolution);
    const firstCol = Math.max(0, Math.floor((westStart + 180) / cellResolution + EPSILON));
    const lastColExclusive = Math.min(
        globalCols,
        Math.ceil((eastEnd + 180) / cellResolution - EPSILON)
    );
    const firstRow = Math.max(0, Math.floor((90 - northEnd) / cellResolution + EPSILON));
    const lastRowExclusive = Math.min(
        globalRows,
        Math.ceil((90 - southStart) / cellResolution - EPSILON)
    );

    const alignedWest = -180 + firstCol * cellResolution;
    const alignedSouth = 90 - lastRowExclusive * cellResolution;
    const cols = lastColExclusive - firstCol;
    const rows = lastRowExclusive - firstRow;
    if (cols <= 0 || rows <= 0) return [];

    const cells: BeidouGridLevelCell[] = [];
    appendBlockCells(
        cells,
        alignedWest,
        alignedSouth,
        cols,
        rows,
        cellResolution,
        sortedLayers,
        baseElevation,
        layerHeight,
        options.color
    );
    return cells;
}

/**
 * 生成端体素过滤：只生成命中 points 的体素（逐点算格，复杂度 O(点数)，远快于整瓦片生成），
 * fullLayers 中的层整层生成（叠加模式：这些层完整 + 其余层只保留命中格）。
 *
 * 用途：轨迹模式只生成轨迹经过的网格，避免"全足迹 × N 层"全量生成导致体素爆炸
 * （如 L7 下 10 层 × 全足迹 ≈ 25 万格，L9 下单瓦片即可达数百万格——后过滤无法避免
 * 整瓦片生成开销，必须在生成端过滤）。
 */
export function buildFilteredCellsForTile(
    level: GeographicGridLevel,
    col: number,
    row: number,
    layers: number[],
    options: BeidouGridTileOptions,
    points: ReadonlyArray<{ longitude: number; latitude: number; height?: number }>,
    fullLayers: number[] = []
): BeidouGridLevelCell[] {
    const multiplier = options.multiplier ?? 1;
    const cellResolution = getGeographicGridDefinition(level).resolutionDegrees * multiplier;
    const tileSize = options.tileSizeDegrees ?? cellResolution;
    const baseElevation = options.baseElevation ?? 0;
    const layerHeight = options.layerHeight ?? 100;
    const sortedLayers = [...layers]
        .filter((layer) => Number.isFinite(layer) && layer >= 1)
        .sort((a, b) => a - b);
    if (sortedLayers.length === 0) return [];
    const fullLayerSet = new Set(
        fullLayers.filter((layer) => Number.isFinite(layer) && sortedLayers.includes(layer))
    );

    const tileWest = -180 + col * tileSize;
    const tileNorth = 90 - row * tileSize;
    const tileEast = tileWest + tileSize;
    const tileSouth = tileNorth - tileSize;

    const cells: BeidouGridLevelCell[] = [];
    const seen = new Set<string>();

    // 1) fullLayers 整层生成（对齐全球剖分线，与 buildCellsForTile 一致）。
    if (fullLayerSet.size > 0) {
        const westStart = Math.max(tileWest, -180);
        const eastEnd = Math.min(tileEast, 180);
        const northEnd = Math.min(tileNorth, 90);
        const southStart = Math.max(tileSouth, -90);
        const globalCols = Math.round(360 / cellResolution);
        const globalRows = Math.round(180 / cellResolution);
        const firstCol = Math.max(0, Math.floor((westStart + 180) / cellResolution + EPSILON));
        const lastColExclusive = Math.min(
            globalCols,
            Math.ceil((eastEnd + 180) / cellResolution - EPSILON)
        );
        const firstRow = Math.max(0, Math.floor((90 - northEnd) / cellResolution + EPSILON));
        const lastRowExclusive = Math.min(
            globalRows,
            Math.ceil((90 - southStart) / cellResolution - EPSILON)
        );
        const alignedWest = -180 + firstCol * cellResolution;
        const alignedSouth = 90 - lastRowExclusive * cellResolution;
        const cols = lastColExclusive - firstCol;
        const rows = lastRowExclusive - firstRow;
        if (cols > 0 && rows > 0) {
            appendBlockCells(
                cells,
                alignedWest,
                alignedSouth,
                cols,
                rows,
                cellResolution,
                [...fullLayerSet].sort((a, b) => a - b),
                baseElevation,
                layerHeight,
                options.color
            );
            for (const cell of cells) seen.add(`${cell.west}:${cell.south}:${cell.layer}`);
        }
    }

    // 2) 轨迹命中格：逐点算格 + 层，仅保留在瓦片内且层在 layers 中的格。
    const globalCols = Math.round(360 / cellResolution);
    const globalRows = Math.round(180 / cellResolution);
    for (const p of points) {
        if (p.longitude < tileWest || p.longitude >= tileEast) continue;
        if (p.latitude < tileSouth || p.latitude >= tileNorth) continue;
        const colIdx = Math.floor((p.longitude + 180) / cellResolution + EPSILON);
        const rowIdx = Math.floor((90 - p.latitude) / cellResolution + EPSILON);
        if (colIdx < 0 || colIdx >= globalCols || rowIdx < 0 || rowIdx >= globalRows) continue;
        const west = -180 + colIdx * cellResolution;
        const south = 90 - (rowIdx + 1) * cellResolution;
        const layer =
            p.height !== undefined ? Math.floor((p.height - baseElevation) / layerHeight) + 1 : 1;
        if (!sortedLayers.includes(layer)) continue;
        const key = `${west}:${south}:${layer}`;
        if (seen.has(key)) continue;
        seen.add(key);
        cells.push({
            west,
            east: west + cellResolution,
            south,
            north: south + cellResolution,
            bottom: baseElevation + (layer - 1) * layerHeight,
            top: baseElevation + layer * layerHeight,
            layer,
            color: options.color
        });
    }
    return cells;
}
