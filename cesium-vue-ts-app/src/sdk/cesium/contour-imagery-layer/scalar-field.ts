/**
 * 标量场工具：从既有风场网格派生标量（风速），便于直接做等值面。
 */

import type { WindFieldGrid } from '../wind-field-layer/types';
import type { ScalarFieldGrid } from './types';

/** 由风场网格派生风速标量场（√(u²+v²)） */
export function scalarFieldFromWindSpeed(grid: WindFieldGrid): ScalarFieldGrid {
    const count = grid.width * grid.height;
    const values = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
        const u = grid.u[i];
        const v = grid.v[i];
        values[i] =
            u === undefined || v === undefined || !Number.isFinite(u) || !Number.isFinite(v)
                ? Number.NaN
                : Math.hypot(u, v);
    }
    return {
        width: grid.width,
        height: grid.height,
        bounds: grid.bounds,
        values
    };
}

/** 逐格点求值构造标量场（fn(lon, lat) → 值），示例与快速试验用 */
export function scalarFieldFromFunction(options: {
    width: number;
    height: number;
    bounds: ScalarFieldGrid['bounds'];
    fn: (lon: number, lat: number) => number;
}): ScalarFieldGrid {
    const { width, height, bounds, fn } = options;
    const values = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
        const lat = bounds.north - (y / Math.max(1, height - 1)) * (bounds.north - bounds.south);
        for (let x = 0; x < width; x += 1) {
            const lon = bounds.west + (x / Math.max(1, width - 1)) * (bounds.east - bounds.west);
            values[y * width + x] = fn(lon, lat);
        }
    }
    return { width, height, bounds, values };
}
