/**
 * 瓦片切分方案（步骤 2）。
 *
 * - 以九级网格的一级（30′×30′ = 0.5°）为基准，把每个一级网格每边等分为
 *   TILE_SUBDIVISIONS（默认 16）份，每个子格 = 一个 Tile：
 *   瓦片边长 = 0.5° / 16 = 1/32°（约 3.47 km），
 *   全球共 11520 × 5760 个瓦片。
 * - 瓦片网格自西经 -180°、北纬 90° 起算，与九级剖分线同源对齐
 *   （每个一级格边界必为瓦片边界）。
 * - 瓦片键 `${level}-${col}-${row}`：level 为瓦片内体素对齐的九级级别，
 *   col/row 为瓦片全局索引（自 -180/90 起）。
 * - 瓦片内容由 buildCellsForTile（geographic-cells.ts）生成：体素格锚定
 *   全球剖分线，取与瓦片相交的格；瓦片边长通常不是各级格尺寸的整数倍
 *   （1/32° 仅整除九级第 9 级的 1/8″ 格），边界格会被相邻瓦片共享，
 *   组装完整网格时按 (west, south, layer) 去重。
 */
import { getGeographicGridDefinition, type GeographicGridLevel } from '../grid/grid-code';
import {
    buildCellsForTile,
    type BeidouGridLevelCell,
    type BeidouGridTileOptions
} from './geographic-cells';

/** 边界浮点容差：坐标恰在瓦片边界上时归入西/北侧瓦片。 */
const EPSILON = 1e-9;

/** 瓦片基准：九级一级网格级别。 */
export const TILE_BASE_GRID_LEVEL = 1 as const;

/** 一级网格每边等分的份数（TILE_SIZE）。 */
export const DEFAULT_TILE_SUBDIVISIONS = 16;

/** 瓦片边长（度）= 一级格分辨率 / 等分份数 = 1/32°。 */
export const DEFAULT_TILE_SIZE_DEGREES =
    getGeographicGridDefinition(TILE_BASE_GRID_LEVEL).resolutionDegrees /
    DEFAULT_TILE_SUBDIVISIONS;

/** 全局瓦片列数（经向，自 -180 起）。 */
export const DEFAULT_TILE_COLUMN_COUNT = Math.round(360 / DEFAULT_TILE_SIZE_DEGREES);

/** 全局瓦片行数（纬向，自 90 起）。 */
export const DEFAULT_TILE_ROW_COUNT = Math.round(180 / DEFAULT_TILE_SIZE_DEGREES);

/** 瓦片全局列/行索引。 */
export interface TileColumnRow {
    col: number;
    row: number;
}

/** 解析后的瓦片键。 */
export interface ParsedTileKey {
    level: GeographicGridLevel;
    col: number;
    row: number;
}

/** 瓦片经纬度四至（度）。 */
export interface TileBounds {
    west: number;
    south: number;
    east: number;
    north: number;
}

/** 经纬度 → 瓦片全局列/行（自西经 -180°、北纬 90° 起；越界时裁剪到合法瓦片范围）。 */
export function tileColumnRowOf(
    longitude: number,
    latitude: number,
    tileSizeDegrees: number = DEFAULT_TILE_SIZE_DEGREES
): TileColumnRow {
    const columnCount = Math.round(360 / tileSizeDegrees);
    const rowCount = Math.round(180 / tileSizeDegrees);
    const col = Math.min(
        columnCount - 1,
        Math.max(0, Math.floor((longitude + 180) / tileSizeDegrees + EPSILON))
    );
    const row = Math.min(
        rowCount - 1,
        Math.max(0, Math.floor((90 - latitude) / tileSizeDegrees + EPSILON))
    );
    return { col, row };
}

/** 瓦片键：`${level}-${col}-${row}`。 */
export function tileKeyOf(level: GeographicGridLevel, col: number, row: number): string {
    return `${level}-${col}-${row}`;
}

/** 经纬度对应的瓦片键（level 为瓦片内体素对齐的九级级别）。 */
export function tileKeyAt(
    level: GeographicGridLevel,
    longitude: number,
    latitude: number,
    tileSizeDegrees: number = DEFAULT_TILE_SIZE_DEGREES
): string {
    const { col, row } = tileColumnRowOf(longitude, latitude, tileSizeDegrees);
    return tileKeyOf(level, col, row);
}

/** 解析瓦片键 `${level}-${col}-${row}`（非法格式抛 RangeError）。 */
export function parseTileKey(key: string): ParsedTileKey {
    const parts = key.split('-');
    if (parts.length !== 3) {
        throw new RangeError(`[tile-grid] Invalid tile key: ${key}.`);
    }
    const level = Number(parts[0]);
    const col = Number(parts[1]);
    const row = Number(parts[2]);
    if (
        !Number.isInteger(level) ||
        level < 1 ||
        level > 9 ||
        !Number.isFinite(col) ||
        !Number.isFinite(row)
    ) {
        throw new RangeError(`[tile-grid] Invalid tile key: ${key}.`);
    }
    return { level: level as GeographicGridLevel, col, row };
}

/** 瓦片经纬度四至（自 -180/90 起；不裁剪到全球范围）。 */
export function tileBoundsOf(
    col: number,
    row: number,
    tileSizeDegrees: number = DEFAULT_TILE_SIZE_DEGREES
): TileBounds {
    const west = -180 + col * tileSizeDegrees;
    const north = 90 - row * tileSizeDegrees;
    return {
        west,
        south: north - tileSizeDegrees,
        east: west + tileSizeDegrees,
        north
    };
}

/**
 * 按瓦片切分方案生成体素：等价于
 * `buildCellsForTile(level, col, row, layers, { ...options, tileSizeDegrees: 默认 1/32° })`。
 * 供主线程或 Worker 调用（纯函数，无 Cesium 运行时依赖）。
 */
export function buildSchemeTileCells(
    level: GeographicGridLevel,
    col: number,
    row: number,
    layers: number[],
    options: BeidouGridTileOptions = {}
): BeidouGridLevelCell[] {
    return buildCellsForTile(level, col, row, layers, {
        ...options,
        tileSizeDegrees: options.tileSizeDegrees ?? DEFAULT_TILE_SIZE_DEGREES
    });
}
