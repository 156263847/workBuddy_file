/**
 * 风羽 glyph 缓存：把「某风速档位 + 某标准 + 某颜色」的风羽预渲染成一张离屏 canvas。
 *
 * 瓦片合成时只需 drawImage（约 0.005ms/根），远快于逐根 path 描线（0.05~0.2ms/根）。
 * 风速是离散的（中国规范按整数 m/s、WMO 按 5kn），全集合只有几十张小图，
 * glyph 缓存的收益直接落在「瓦片首次绘制 / 数据更新重画」上。
 */

import {
    windBarbFeathers,
    type WindBarbFeathers,
    type WindBarbStandard
} from '../wind-barb-layer/gpgpu-wind-barb-primitive';
import type { WindBarbColorStopOption } from './types';

/** 几何常量与 gpgpu 图元保持一致（设计基准 size = 40px） */
const DESIGN_SIZE = 40;
const SHAFT_LEN = 38;
const FEATHER_TIP_X = SHAFT_LEN - 2;
const FEATHER_MIN_STEP = 3.6;
const FEATHER_MAX_STEP = 6;
const LONG_FEATHER_LEN = 10.5;
const SHORT_FEATHER_LEN = 6.2;
const FEATHER_BACK_LEAN = 0.33;
const PENNANT_DEPTH = 8;
const PENNANT_LEN = 9;
const CALM_RADIUS = 2.6;

const KNOTS_PER_MS = 1.9438444924406048;

/** 默认风速色标（与 WindBarbLayer 内置色标一致） */
export const DEFAULT_BARB_COLOR_STOPS: WindBarbColorStopOption[] = [
    { value: 0, color: '#0078ff' },
    { value: 5, color: '#00dcb4' },
    { value: 10, color: '#3cdc28' },
    { value: 15, color: '#ffdc00' },
    { value: 20, color: '#ff2800' }
];

/** 缓存上限（几十张正常，上限仅作保护） */
const MAX_GLYPHS = 512;

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

/** 解析 #rgb / #rrggbb / rgb() / rgba() 为 RGB 三元组 */
function parseCssColor(css: string): [number, number, number] | null {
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

/** 按风速在色标上插值取色 */
export function colorForSpeed(
    speed: number,
    stops: WindBarbColorStopOption[],
    minSpeed: number,
    maxSpeed: number
): string {
    if (stops.length === 0) return '#333333';
    const span = Math.max(1e-6, maxSpeed - minSpeed);
    const t = clamp((speed - minSpeed) / span, 0, 1);
    const value = minSpeed + t * span;
    const sorted = stops;
    if (value <= sorted[0]!.value) return sorted[0]!.color;
    const last = sorted[sorted.length - 1]!;
    if (value >= last.value) return last.color;
    for (let i = 1; i < sorted.length; i += 1) {
        const right = sorted[i]!;
        if (value > right.value) continue;
        const left = sorted[i - 1]!;
        const local = (value - left.value) / Math.max(1e-6, right.value - left.value);
        const c0 = parseCssColor(left.color) ?? [51, 51, 51];
        const c1 = parseCssColor(right.color) ?? [51, 51, 51];
        const r = Math.round(c0[0] + (c1[0] - c0[0]) * local);
        const g = Math.round(c0[1] + (c1[1] - c0[1]) * local);
        const b = Math.round(c0[2] + (c1[2] - c0[2]) * local);
        return `rgb(${r},${g},${b})`;
    }
    return last.color;
}

/** 把风速量化到「形状完全相同」的档位（决定 glyph 缓存键） */
function resolveBucket(
    speed: number,
    standard: WindBarbStandard
): { bucket: number; sampleSpeed: number } {
    if (standard === 'cn') {
        const rounded = clamp(Math.round(speed), 0, 60);
        return { bucket: rounded, sampleSpeed: rounded };
    }
    const knots = clamp(Math.round((speed * KNOTS_PER_MS) / 5) * 5, 0, 200);
    return { bucket: knots, sampleSpeed: knots / KNOTS_PER_MS };
}

/**
 * 画一根风羽到 canvas。
 *
 * 模板坐标与 gpgpu 图元一致：+X 沿风的来向、+Y 垂直向左；
 * 画布上映射为「杆朝上（北）、羽片在左」，绘制时再按风向旋转。
 */
function drawGlyph(
    sizePx: number,
    feathers: WindBarbFeathers,
    color: string
): HTMLCanvasElement {
    const side = Math.max(8, Math.ceil(sizePx * 2));
    const canvas = document.createElement('canvas');
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext('2d');
    if (context === null) return canvas;

    const k = sizePx / DESIGN_SIZE;
    const center = side / 2;
    const lineWidth = Math.max(1, 2 * k);
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth = lineWidth;
    context.lineCap = 'round';
    context.lineJoin = 'round';

    // 模板坐标（+X 来向 / +Y 左）→ 画布坐标（杆朝上、羽片在左）
    const toX = (x: number): number => center + x * k;
    const toY = (y: number): number => center - y * k;

    if (feathers.calm) {
        context.beginPath();
        context.arc(center, center, CALM_RADIUS * k, 0, Math.PI * 2);
        context.stroke();
        return canvas;
    }

    // 杆：站点 → 来向（画布向上）
    context.beginPath();
    context.moveTo(toX(0), toY(0));
    context.lineTo(toX(SHAFT_LEN), toY(0));
    context.stroke();

    const slots = feathers.pennants + feathers.longs + feathers.shorts;
    if (slots === 0) return canvas;

    const available = FEATHER_TIP_X - 5;
    const step = Math.max(FEATHER_MIN_STEP, Math.min(FEATHER_MAX_STEP, available / slots));
    let cursor = FEATHER_TIP_X;

    for (let i = 0; i < feathers.pennants; i += 1) {
        const x = cursor;
        context.beginPath();
        context.moveTo(toX(x), toY(0));
        context.lineTo(toX(x - PENNANT_DEPTH), toY(0));
        context.lineTo(toX(x - PENNANT_DEPTH), toY(PENNANT_LEN));
        context.closePath();
        context.fill();
        cursor -= step;
    }
    for (let i = 0; i < feathers.longs; i += 1) {
        const x = cursor;
        context.beginPath();
        context.moveTo(toX(x), toY(0));
        context.lineTo(toX(x - LONG_FEATHER_LEN * FEATHER_BACK_LEAN), toY(LONG_FEATHER_LEN));
        context.stroke();
        cursor -= step;
    }
    if (feathers.shorts > 0) {
        const x = cursor;
        context.beginPath();
        context.moveTo(toX(x), toY(0));
        context.lineTo(toX(x - SHORT_FEATHER_LEN * FEATHER_BACK_LEAN), toY(SHORT_FEATHER_LEN));
        context.stroke();
    }
    return canvas;
}

/**
 * 风羽 glyph 缓存。
 *
 * 配置（尺寸 / 标准 / 颜色 / 色标 / 风速范围）变更时自动清缓存；
 * `get(speed)` 返回可直接 drawImage 的方形 canvas（边长为 2×符号尺寸，旋转不裁切）。
 */
export class WindBarbGlyphCache {
    private size = 32;
    private standard: WindBarbStandard = 'cn';
    private singleColor?: string;
    private stops: WindBarbColorStopOption[] = DEFAULT_BARB_COLOR_STOPS;
    private minSpeed = 0.5;
    private maxSpeed = 20;
    private readonly cache = new Map<string, HTMLCanvasElement>();

    configure(options: {
        size?: number;
        standard?: WindBarbStandard;
        color?: string;
        stops?: WindBarbColorStopOption[];
        minSpeed?: number;
        maxSpeed?: number;
    }): void {
        let changed = false;
        if (options.size !== undefined && options.size !== this.size) {
            this.size = Math.max(8, options.size);
            changed = true;
        }
        if (options.standard !== undefined && options.standard !== this.standard) {
            this.standard = options.standard;
            changed = true;
        }
        if (options.color !== this.singleColor) {
            this.singleColor = options.color;
            changed = true;
        }
        if (options.stops !== undefined && options.stops !== this.stops) {
            this.stops = options.stops.length > 0 ? options.stops : DEFAULT_BARB_COLOR_STOPS;
            changed = true;
        }
        if (options.minSpeed !== undefined && options.minSpeed !== this.minSpeed) {
            this.minSpeed = options.minSpeed;
            changed = true;
        }
        if (options.maxSpeed !== undefined && options.maxSpeed !== this.maxSpeed) {
            this.maxSpeed = options.maxSpeed;
            changed = true;
        }
        if (changed) this.cache.clear();
    }

    /** 取指定风速的 glyph（内部按档位缓存） */
    get(speed: number): HTMLCanvasElement {
        const { bucket, sampleSpeed } = resolveBucket(speed, this.standard);
        const color =
            this.singleColor ??
            colorForSpeed(sampleSpeed, this.stops, this.minSpeed, this.maxSpeed);
        const key = `${this.standard}:${bucket}:${this.size}:${color}`;
        const cached = this.cache.get(key);
        if (cached !== undefined) return cached;

        const feathers = windBarbFeathers(sampleSpeed, this.standard);
        const canvas = drawGlyph(this.size, feathers, color);
        if (this.cache.size >= MAX_GLYPHS) {
            const oldest = this.cache.keys().next().value;
            if (oldest !== undefined) this.cache.delete(oldest);
        }
        this.cache.set(key, canvas);
        return canvas;
    }

    /** 当前符号画布边长（px），供瓦片绘制定位 */
    get glyphSide(): number {
        return Math.max(8, Math.ceil(this.size * 2));
    }

    clear(): void {
        this.cache.clear();
    }
}
