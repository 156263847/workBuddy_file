/**
 * 等值面色带工具：颜色解析 / 插值 / 填充查表（LUT）
 *
 * 填充是按像素写 ImageData，逐像素做 CSS 字符串或数组查找太慢，
 * 因此把「标量值 → 颜色」预先量化成一张 Uint32 LUT：
 * 逐像素只剩一次乘法 + 查表 + 32 位写入，512² 瓦片仍是毫秒级。
 */

import type { ContourColorStop } from './types';

/** 默认等值面色带（蓝 → 青 → 绿 → 黄 → 红，气象常用顺序） */
export const DEFAULT_CONTOUR_RAMP: readonly string[] = [
    '#313695',
    '#4575b4',
    '#74add1',
    '#abd9e9',
    '#e0f3f8',
    '#ffffbf',
    '#fee090',
    '#fdae61',
    '#f46d43',
    '#d73027',
    '#a50026'
];

/** 按数据范围把默认色带摊成绝对色标 */
export function defaultColorStops(min: number, max: number): ContourColorStop[] {
    const span = Math.max(1e-6, max - min);
    const last = DEFAULT_CONTOUR_RAMP.length - 1;
    return DEFAULT_CONTOUR_RAMP.map((color, index) => ({
        value: min + (span * index) / last,
        color
    }));
}

/** 解析 #rgb / #rrggbb / rgb() / rgba() 为 RGB 三元组 */
export function parseCssColor(css: string): [number, number, number] | null {
    const value = css.trim();
    if (value.startsWith('#')) {
        if (value.length === 4) {
            return [
                parseInt(value[1]! + value[1]!, 16),
                parseInt(value[2]! + value[2]!, 16),
                parseInt(value[3]! + value[3]!, 16)
            ];
        }
        if (value.length >= 7) {
            return [
                parseInt(value.slice(1, 3), 16),
                parseInt(value.slice(3, 5), 16),
                parseInt(value.slice(5, 7), 16)
            ];
        }
        return null;
    }
    const match = /^rgba?\(([^)]+)\)$/i.exec(value);
    if (match) {
        const parts = match[1]!.split(',').map((part) => Number.parseFloat(part));
        if (parts.length >= 3 && parts.every((part) => Number.isFinite(part))) {
            return [parts[0]!, parts[1]!, parts[2]!];
        }
    }
    return null;
}

/** 在色标上按数值插值取色 */
export function colorAt(
    value: number,
    stops: ContourColorStop[]
): [number, number, number] {
    if (stops.length === 0) return [51, 51, 51];
    const first = stops[0]!;
    if (value <= first.value) return parseCssColor(first.color) ?? [51, 51, 51];
    const last = stops[stops.length - 1]!;
    if (value >= last.value) return parseCssColor(last.color) ?? [51, 51, 51];

    for (let i = 1; i < stops.length; i += 1) {
        const right = stops[i]!;
        if (value > right.value) continue;
        const left = stops[i - 1]!;
        const local = (value - left.value) / Math.max(1e-9, right.value - left.value);
        const c0 = parseCssColor(left.color) ?? [51, 51, 51];
        const c1 = parseCssColor(right.color) ?? [51, 51, 51];
        return [
            Math.round(c0[0] + (c1[0] - c0[0]) * local),
            Math.round(c0[1] + (c1[1] - c0[1]) * local),
            Math.round(c0[2] + (c1[2] - c0[2]) * local)
        ];
    }
    return parseCssColor(last.color) ?? [51, 51, 51];
}

/** 判断平台字节序（ImageData 的 Uint32 视图打包方向取决于此） */
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x11223344]).buffer)[0] === 0x44;

/** 打包 RGBA 为 Uint32（可直接写入 ImageData 的 32 位视图） */
export function packRgba(r: number, g: number, b: number, a: number): number {
    return LITTLE_ENDIAN
        ? ((a << 24) | (b << 16) | (g << 8) | r) >>> 0
        : ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
}

/** 填充查表：bin = (value - min) × scale，取 data[bin] 即得打包颜色 */
export interface FillLut {
    data: Uint32Array;
    min: number;
    scale: number;
}

/** 返回 levels 中 <= value 的元素个数（升序数组的二分上界） */
function upperBound(levels: number[], value: number): number {
    let lo = 0;
    let hi = levels.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (levels[mid]! <= value) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

/** 某个值落在哪一等值带（-1 = 最低等值以下） */
function bandIndex(levels: number[], value: number): number {
    return upperBound(levels, value) - 1;
}

/**
 * 构建填充 LUT。
 *
 * - `smooth = false`：每个等值带一个纯色（取带中心值的颜色），经典等值面；
 * - `smooth = true`：按值连续取色，色斑柔和无硬边。
 */
export function buildFillLut(options: {
    levels: number[];
    min: number;
    max: number;
    stops: ContourColorStop[];
    alpha: number;
    smooth: boolean;
    bins?: number;
}): FillLut {
    const { levels, stops, smooth } = options;
    const min = options.min;
    const max = Math.max(options.max, options.min + 1e-6);
    const bins = Math.max(256, options.bins ?? 4096);
    const alpha = Math.round(Math.min(1, Math.max(0, options.alpha)) * 255);
    const data = new Uint32Array(bins);
    const scale = (bins - 1) / (max - min);
    const lastLevel = levels.length > 0 ? levels[levels.length - 1]! : max;
    const firstLevel = levels.length > 0 ? levels[0]! : min;

    // 预先算出每个等值带的颜色，避免逐桶重复插值
    const bandColors: number[] = [];
    for (let i = 0; i < levels.length; i += 1) {
        const low = levels[i]!;
        const high = i + 1 < levels.length ? levels[i + 1]! : lastLevel;
        const [r, g, b] = colorAt((low + high) / 2, stops);
        bandColors.push(packRgba(r, g, b, alpha));
    }
    const [rMin, gMin, bMin] = colorAt(firstLevel, stops);
    const belowColor = packRgba(rMin, gMin, bMin, alpha);
    const [rMax, gMax, bMax] = colorAt(lastLevel, stops);
    const aboveColor = packRgba(rMax, gMax, bMax, alpha);

    for (let bin = 0; bin < bins; bin += 1) {
        const value = min + bin / scale;
        if (smooth) {
            const [r, g, b] = colorAt(value, stops);
            data[bin] = packRgba(r, g, b, alpha);
        } else {
            const band = bandIndex(levels, value);
            data[bin] =
                band < 0
                    ? belowColor
                    : band >= bandColors.length
                      ? aboveColor
                      : bandColors[band]!;
        }
    }

    return { data, min, scale };
}
