/**
 * grid-query — 几何（点/线/面）→ 九级网格体素查询工具。
 *
 * 把“点/线/面”几何展开成一组覆盖网格的采样点（按对齐级别的格分辨率采样），
 * 可配合 TileManager.setPointFilter 只显示命中的三维网格，或单独计算命中的
 * 网格单元信息（九级编码 / 经纬度范围 / 高程范围）。
 */
import {
    GEOGRAPHIC_GRID_DEFINITIONS,
    getGeographicGridCell,
    getGeographicGridCode,
    type GeographicGridLevel
} from '../grid/grid-code';

/** 三维坐标：经度、纬度、高程（米，可选）。 */
export type GridCoordinate = readonly [longitude: number, latitude: number, height?: number];

/** 几何类型：点 / 线（折线）/ 面（多边形）。 */
export type GridGeometryType = 'point' | 'line' | 'polygon';

/** 几何输入。 */
export interface GridGeometry {
    /** 几何类型：point 点 / line 线（折线）/ polygon 面。 */
    type: GridGeometryType;
    /** 坐标数组：point 传单个点；line 至少 2 点；polygon 至少 3 点。 */
    coordinates: readonly GridCoordinate[];
}

/** 命中的网格单元信息。 */
export interface GridQueryCell {
    /** 九级网格编码（不含层号）。 */
    code: string;
    /** 层号。 */
    layer: number;
    /** 西/南/东/北边界（度）。 */
    west: number;
    south: number;
    east: number;
    north: number;
    /** 体素底部高程（米）。 */
    bottom: number;
    /** 体素顶部高程（米）。 */
    top: number;
    /** 中心经纬度。 */
    center: { longitude: number; latitude: number };
}

/** 当前级别格分辨率（度）。 */
function resolutionOf(level: GeographicGridLevel): number {
    return (
        GEOGRAPHIC_GRID_DEFINITIONS.find((item) => item.level === level)?.resolutionDegrees ?? 0.5
    );
}

/**
 * 网格线段遍历（Amanatides-Woo DDA）：返回线段穿过的全部格子的中心点。
 * 相邻格子共享边（连续链不断），任意级别/任意角度下高亮链都不会出现对角空隙。
 * 高程按格子中心在线段上的投影参数插值（点带高程时）。
 */
function walkSegmentCells(
    a: GridCoordinate,
    b: GridCoordinate,
    resolution: number
): GridCoordinate[] {
    const points: GridCoordinate[] = [];
    // 统一为正向坐标轴：经度 +180（西 -180 → 0，东 → 360），纬度换算为
    // “北 90 → 南 0”的正向轴，格子索引 = floor(坐标 / 格尺寸)。
    const x0 = a[0] + 180;
    const y0 = 90 - a[1];
    const x1 = b[0] + 180;
    const y1 = 90 - b[1];
    let col = Math.floor(x0 / resolution);
    let row = Math.floor(y0 / resolution);
    const endCol = Math.floor(x1 / resolution);
    const endRow = Math.floor(y1 / resolution);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const stepCol = dx > 0 ? 1 : -1;
    const stepRow = dy > 0 ? 1 : -1;
    // 参数 t（0~1）空间：tMaxX/tMaxY 为距下一条格线边界所需 t，tDelta 为穿过一格所需 t。
    const tDeltaX = dx !== 0 ? resolution / Math.abs(dx) : Number.POSITIVE_INFINITY;
    const tDeltaY = dy !== 0 ? resolution / Math.abs(dy) : Number.POSITIVE_INFINITY;
    let tMaxX =
        dx !== 0 ? ((col + (stepCol > 0 ? 1 : 0)) * resolution - x0) / dx : Number.POSITIVE_INFINITY;
    let tMaxY =
        dy !== 0 ? ((row + (stepRow > 0 ? 1 : 0)) * resolution - y0) / dy : Number.POSITIVE_INFINITY;
    const dLon = b[0] - a[0];
    const dLat = b[1] - a[1];
    const segLen2 = dLon * dLon + dLat * dLat;
    const tAtCenter = (lon: number, lat: number): number => {
        if (segLen2 <= 0) return 0;
        const t = ((lon - a[0]) * dLon + (lat - a[1]) * dLat) / segLen2;
        return Math.max(0, Math.min(1, t));
    };
    const pushCell = (c: number, r: number): void => {
        const lon = -180 + c * resolution + resolution / 2;
        const lat = 90 - r * resolution - resolution / 2;
        if (a[2] !== undefined && b[2] !== undefined) {
            points.push([lon, lat, a[2] + (b[2] - a[2]) * tAtCenter(lon, lat)]);
        } else {
            points.push([lon, lat]);
        }
    };
    // 最大步数兜底（对角线最多 col+row 步，×2 防浮点抖动死循环）。
    const maxSteps = (Math.abs(endCol - col) + Math.abs(endRow - row) + 2) * 2;
    for (let s = 0; s < maxSteps; s += 1) {
        pushCell(col, row);
        if (col === endCol && row === endRow) break;
        if (tMaxX < tMaxY) {
            col += stepCol;
            tMaxX += tDeltaX;
        } else {
            row += stepRow;
            tMaxY += tDeltaY;
        }
    }
    return points;
}

/** 点在多边形内判定（射线法，边界归属由采样网格决定）。 */
export function pointInPolygon(
    longitude: number,
    latitude: number,
    polygon: readonly GridCoordinate[]
): boolean {
    let inside = false;
    let j = polygon.length - 1;
    for (let i = 0; i < polygon.length; i += 1) {
        const xi = polygon[i]?.[0] ?? 0;
        const yi = polygon[i]?.[1] ?? 0;
        const xj = polygon[j]?.[0] ?? 0;
        const yj = polygon[j]?.[1] ?? 0;
        const intersect =
            yi > latitude !== yj > latitude &&
            longitude < ((xj - xi) * (latitude - yi)) / (yj - yi) + xi;
        if (intersect) inside = !inside;
        j = i;
    }
    return inside;
}

/**
 * 把几何展开成覆盖网格的采样点数组（按对齐级别的格分辨率采样）。
 * - point：单个点（含其高程）；
 * - line：沿每段线段按格分辨率步长线性插值（高程随线段插值）；
 * - polygon：在包围盒内按格分辨率取点，落在多边形内的点全部纳入（不含高程，
 *   视为整列水平覆盖）。
 * 返回的采样点可直接传给 TileManager.setPointFilter。
 */
export function gridGeometryToPoints(
    geometry: GridGeometry,
    level: GeographicGridLevel
): GridCoordinate[] {
    const resolution = resolutionOf(level);
    const coords = geometry.coordinates;
    const points: GridCoordinate[] = [];
    if (coords.length === 0) return points;

    if (geometry.type === 'point') {
        const p = coords[0];
        if (p) points.push(p);
        return points;
    }

    if (geometry.type === 'line') {
        // 格子遍历（DDA）：线段穿过的每个格子中心都纳入，高亮链连续不断。
        for (let i = 0; i < coords.length - 1; i += 1) {
            const a = coords[i];
            const b = coords[i + 1];
            if (!a || !b) continue;
            points.push(...walkSegmentCells(a, b, resolution));
        }
        return points;
    }

    // polygon：包围盒内按“格子中心”采样 + 点在多边形内判定。
    // 采样点取各格中心（min+半格步进），避免落在网格线上造成边界归属歧义。
    if (coords.length >= 3) {
        let minLon = Number.POSITIVE_INFINITY;
        let maxLon = Number.NEGATIVE_INFINITY;
        let minLat = Number.POSITIVE_INFINITY;
        let maxLat = Number.NEGATIVE_INFINITY;
        for (const c of coords) {
            minLon = Math.min(minLon, c[0]);
            maxLon = Math.max(maxLon, c[0]);
            minLat = Math.min(minLat, c[1]);
            maxLat = Math.max(maxLat, c[1]);
        }
        for (let lat = minLat + resolution / 2; lat <= maxLat; lat += resolution) {
            for (let lon = minLon + resolution / 2; lon <= maxLon; lon += resolution) {
                if (pointInPolygon(lon, lat, coords)) {
                    points.push([lon, lat]);
                }
            }
        }
    }
    return points;
}

/**
 * 计算几何覆盖的网格单元信息（去重；含九级编码 / 经纬度范围 / 高程范围）。
 *
 * @param geometry 几何（点/线/面，坐标可带高程）
 * @param level 对齐级别
 * @param layers 展示层（默认 [1]，页面只显示第一层即传 [1]）
 * @param baseElevation 底面抬升（米）
 * @param layerHeight 每层层高（米）
 * 点/线带高程时，还需垂直包含（bottom ≤ height < top）才命中对应层。
 */
export function gridGeometryToCells(
    geometry: GridGeometry,
    level: GeographicGridLevel,
    layers: readonly number[] = [1],
    baseElevation: number = 0,
    layerHeight: number = 100
): GridQueryCell[] {
    const points = gridGeometryToPoints(geometry, level);
    const seen = new Set<string>();
    const cells: GridQueryCell[] = [];
    for (const p of points) {
        const cell = getGeographicGridCell(p[0], p[1], level);
        for (const layer of layers) {
            const bottom = baseElevation + (layer - 1) * layerHeight;
            const top = bottom + layerHeight;
            // 点带高程且不在该层垂直范围 → 该层不命中。
            if (p[2] !== undefined && !(bottom <= p[2] && p[2] < top)) continue;
            const key = `${cell.west}:${cell.south}:${layer}`;
            if (seen.has(key)) continue;
            seen.add(key);
            cells.push({
                code: getGeographicGridCode(cell.west, cell.south, level),
                layer,
                west: cell.west,
                south: cell.south,
                east: cell.east,
                north: cell.north,
                bottom,
                top,
                center: {
                    longitude: (cell.west + cell.east) / 2,
                    latitude: (cell.south + cell.north) / 2
                }
            });
        }
    }
    return cells;
}
