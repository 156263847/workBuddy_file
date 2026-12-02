/**
 * 等值面影像瓦片 Provider（自定义 ImageryProvider）
 *
 * 把「标量场 → 等值面/等值线」的绘制烘焙进影像瓦片，交给 Cesium 影像管线：
 * 四叉树 LOD、瓦片缓存、异步调度、贴地（含地形）全部免费获得。
 *
 * 单张瓦片的绘制分两遍：
 * 1. 填充：逐像素双线性采样标量 → 查 4096 桶颜色 LUT → 写 ImageData（毫秒级）；
 * 2. 等值线：在 64×64 采样网格上跑 marching squares，按等值级收集线段后统一描边。
 *
 * 与「矢量等值线」方案相比：缩放不重建几何，只由 Cesium 换级；代价是层内
 * 等值线随缩放像图片一样放大，切级恢复标准粗细（瓦片金字塔固有特性）。
 */

import {
    Event,
    GeographicTilingScheme,
    Math as CesiumMath,
    Rectangle,
    TextureMinificationFilter,
    type Credit,
    type DefaultProxy,
    type ImageryProvider,
    type ImageryTypes,
    type Request,
    type TileDiscardPolicy,
    type TilingScheme
} from 'cesium';
import { buildFillLut, colorAt, defaultColorStops, type FillLut } from './contour-ramp';
import type {
    ContourColorStop,
    ContourImageryLayerOptions,
    ContourRenderMode,
    ContourTileStats,
    ScalarFieldGrid
} from './types';

/** 瓦片在屏幕上的参考尺寸（Cesium 影像 LOD 按此换算层级） */
const TILE_REFERENCE = 256;
/** 瓦片 canvas 缓存上限（512px canvas 约 1MB，64 张约 64MB） */
const TILE_CACHE_LIMIT = 64;
/** 最细层级硬上限 */
const HARD_MAX_LEVEL = 18;
/** 自动分级级数上限（再多填充带就失去可读性） */
const MAX_LEVEL_COUNT = 40;

export type ContourImageryProviderOptions = ContourImageryLayerOptions;

/** 取整到「好看」的步长：1 / 2 / 5 × 10^k */
function niceStep(raw: number): number {
    if (!(raw > 0) || !Number.isFinite(raw)) return 1;
    const exponent = Math.floor(Math.log10(raw));
    const base = raw / Math.pow(10, exponent);
    const multiplier = base <= 1 ? 1 : base <= 2 ? 2 : base <= 5 ? 5 : 10;
    return multiplier * Math.pow(10, exponent);
}

/** 按间隔决定标注小数位（4 → 0 位；0.5 → 1 位） */
function formatLevel(value: number, interval: number): string {
    const step = Math.abs(interval) || 1;
    const decimals = Math.min(2, Math.max(0, -Math.floor(Math.log10(step))));
    const text = value.toFixed(decimals);
    return text === '-0' || /^-0\.0+$/.test(text) ? text.slice(1) : text;
}

/**
 * 等值面影像瓦片 Provider。
 *
 * 参照 Cesium GridImageryProvider 的写法：同步生成 canvas 瓦片，
 * 由影像管线按需调度并缓存。
 */
export class ContourImageryProvider implements ImageryProvider {
    readonly ready = true;
    readonly readyPromise: Promise<boolean> = Promise.resolve(true);
    readonly errorEvent = new Event();
    readonly defaultAlpha = undefined;
    readonly defaultNightAlpha = undefined;
    readonly defaultDayAlpha = undefined;
    readonly defaultBrightness = undefined;
    readonly defaultContrast = undefined;
    readonly defaultHue = undefined;
    readonly defaultSaturation = undefined;
    readonly defaultGamma = undefined;
    /** 关闭 mipmap 平均，避免细等值线在缩小时淡出 */
    readonly defaultMinificationFilter = TextureMinificationFilter.LINEAR;
    readonly defaultMagnificationFilter = undefined;
    readonly hasAlphaChannel = true;
    readonly tileDiscardPolicy = undefined as unknown as TileDiscardPolicy;
    readonly proxy = undefined as unknown as DefaultProxy;
    readonly tilingScheme: TilingScheme;
    readonly tileWidth = TILE_REFERENCE;
    readonly tileHeight = TILE_REFERENCE;

    private _data?: ScalarFieldGrid;
    /** 数值副本（缺测已置 NaN，插值自然跳过） */
    private _values: Float32Array = new Float32Array(0);
    private _minValue = 0;
    private _maxValue = 1;
    private _levels: number[] = [];
    private _interval = 1;
    private _stops: ContourColorStop[] = [];
    private _lut: FillLut = { data: new Uint32Array(256), min: 0, scale: 1 };

    private readonly _mode: ContourRenderMode;
    private readonly _smoothFill: boolean;
    private readonly _fillOpacity: number;
    private readonly _lineColor: string;
    private readonly _lineWidthCss: number;
    private readonly _showLabels: boolean;
    private readonly _unit: string;
    private readonly _canvasSize: number;
    private readonly _canvasScale: number;
    private readonly _cellDivisions: number;
    private readonly _maxLevelOption?: number;
    private readonly _minLevelOption?: number;

    private readonly _tileCache = new Map<string, HTMLCanvasElement>();
    private _blankTile?: HTMLCanvasElement;
    /** 最近一次被请求的瓦片层级（状态栏展示用） */
    private _lastLevel = 0;

    constructor(options: ContourImageryProviderOptions = {}) {
        this.tilingScheme = new GeographicTilingScheme();
        this._mode = options.mode ?? 'both';
        this._smoothFill = options.smoothFill ?? false;
        this._fillOpacity = Math.min(1, Math.max(0, options.fillOpacity ?? 0.85));
        this._lineColor = options.lineColor ?? '#ffffff';
        this._lineWidthCss = Math.max(0.5, options.lineWidth ?? 1);
        this._showLabels = options.showLabels ?? false;
        this._unit = options.unit ?? '';
        this._canvasSize = Math.max(128, options.tileSize ?? 512);
        this._canvasScale = this._canvasSize / TILE_REFERENCE;
        this._cellDivisions = Math.max(16, Math.min(160, Math.round(options.cellDivisions ?? 64)));
        this._maxLevelOption = options.maximumLevel;
        this._minLevelOption = options.minimumLevel;

        if (options.data) this.setData(options.data, options);
        else this.refreshStyle(options);
    }

    // ------------------------------------------------------------------
    // 数据 / 样式
    // ------------------------------------------------------------------

    /** 更新标量场数据（层级上限随网格分辨率变化，故一并重算） */
    setData(data: ScalarFieldGrid | undefined, options?: ContourImageryProviderOptions): void {
        this._data = data;
        this._tileCache.clear();
        if (!data) {
            this._values = new Float32Array(0);
            return;
        }
        const count = data.width * data.height;
        const values = new Float32Array(count);
        const noData = data.noDataValue;
        for (let i = 0; i < count; i += 1) {
            const v = data.values[i];
            values[i] = v === undefined || !Number.isFinite(v) || (noData !== undefined && v === noData)
                ? Number.NaN
                : v;
        }
        this._values = values;
        this.computeLevels(options);
    }

    /** 只换样式（颜色/线宽等）时不重算数据 */
    private refreshStyle(options: ContourImageryProviderOptions): void {
        this.computeLevels(options);
    }

    /** 计算数值范围、等值列表与填充 LUT */
    private computeLevels(options: ContourImageryProviderOptions = {}): void {
        const values = this._values;
        if (values.length === 0) return;

        let min = Number.POSITIVE_INFINITY;
        let max = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < values.length; i += 1) {
            const v = values[i]!;
            if (!Number.isFinite(v)) continue;
            if (v < min) min = v;
            if (v > max) max = v;
        }
        if (!Number.isFinite(min) || !Number.isFinite(max)) return;
        if (max - min < 1e-9) max = min + 1e-6;
        this._minValue = min;
        this._maxValue = max;

        this._stops =
            options.colorStops && options.colorStops.length > 0
                ? options.colorStops
                : defaultColorStops(min, max);

        // 1) 显式等值列表
        if (options.levels && options.levels.length > 0) {
            const levels = Array.from(new Set(options.levels.filter((v) => Number.isFinite(v)))).sort(
                (a, b) => a - b
            );
            this._levels = levels.slice(0, MAX_LEVEL_COUNT);
            this._interval =
                this._levels.length > 1 ? this._levels[1]! - this._levels[0]! : max - min;
        } else {
            // 2) 固定间隔；3) 自动级数（取"好看"的步长）
            let interval = options.interval ?? 0;
            if (!(interval > 0)) {
                const count = Math.max(2, Math.min(MAX_LEVEL_COUNT, Math.round(options.levelCount ?? 10)));
                interval = niceStep((max - min) / count);
            }
            this._interval = interval;
            const levels: number[] = [];
            let i = Math.ceil(min / interval - 1e-9);
            while (levels.length < MAX_LEVEL_COUNT) {
                const value = i * interval;
                i += 1;
                if (value > max + 1e-9) break;
                if (value < min - 1e-9) continue;
                levels.push(Math.abs(value) < 1e-12 ? 0 : value);
            }
            this._levels = levels;
        }

        this._lut = buildFillLut({
            levels: this._levels,
            min,
            max,
            stops: this._stops,
            alpha: this._fillOpacity,
            smooth: this._smoothFill
        });
    }

    /** 当前等值列表（图例用） */
    get levels(): number[] {
        return this._levels;
    }

    /** 当前色标 */
    get colorStops(): ContourColorStop[] {
        return this._stops;
    }

    /** 最近一次被请求的瓦片层级 */
    get lastLevel(): number {
        return this._lastLevel;
    }

    // ------------------------------------------------------------------
    // ImageryProvider 协议
    // ------------------------------------------------------------------

    get rectangle(): Rectangle {
        return this.tilingScheme.rectangle;
    }

    /**
     * 最粗层级：默认让数据范围落在 1~2 张瓦片内。
     * 再粗就是「整片色块 + 一条线」，没有信息量。
     */
    get minimumLevel(): number {
        const maxLevel = this.maximumLevel;
        let fallback = 0;
        const data = this._data;
        if (data) {
            const lonSpan = Math.max(1e-6, data.bounds.east - data.bounds.west);
            fallback = Math.max(0, Math.floor(Math.log2(Math.max(1, 180 / lonSpan))));
        }
        return Math.min(maxLevel, Math.max(0, this._minLevelOption ?? fallback));
    }

    /**
     * 最细层级：瓦片宽度 ≈ 数据格距时再放大不增加信息，
     * 因此按网格分辨率推导（可被 maximumLevel 选项覆盖）。
     */
    get maximumLevel(): number {
        let limit = HARD_MAX_LEVEL;
        const data = this._data;
        if (data && data.width > 1 && data.height > 1) {
            const latStep =
                (data.bounds.north - data.bounds.south) / (data.height - 1);
            const lonStep = (data.bounds.east - data.bounds.west) / (data.width - 1);
            const step = Math.max(1e-9, Math.min(latStep, lonStep));
            // 瓦片经度宽 = 180 / 2^L ≈ step  →  2^L ≈ 180 / step
            limit = Math.max(0, Math.floor(Math.log2(Math.max(1, 180 / step))));
        }
        const cap = this._maxLevelOption ?? HARD_MAX_LEVEL;
        return Math.max(0, Math.min(HARD_MAX_LEVEL, cap, limit));
    }

    get credit(): Credit {
        return undefined as unknown as Credit;
    }

    getTileCredits(): Credit[] {
        return [];
    }

    pickFeatures(): undefined {
        return undefined;
    }

    /** 请求瓦片：现场合成一张等值面 canvas。Cesium 会缓存，不会每帧调用。 */
    requestImage(
        x: number,
        y: number,
        level: number,
        _request?: Request
    ): Promise<ImageryTypes> | undefined {
        this._lastLevel = level;
        const key = `${level}/${x}/${y}`;
        const cached = this._tileCache.get(key);
        if (cached !== undefined) {
            // LRU：命中后移到队尾
            this._tileCache.delete(key);
            this._tileCache.set(key, cached);
            return Promise.resolve(cached);
        }

        const rectangle = this.tilingScheme.tileXYToRectangle(x, y, level);
        const canvas = this.createTileCanvas(x, y, rectangle);
        this._tileCache.set(key, canvas);
        while (this._tileCache.size > TILE_CACHE_LIMIT) {
            const oldest = this._tileCache.keys().next().value;
            if (oldest === undefined) break;
            this._tileCache.delete(oldest);
        }
        return Promise.resolve(canvas);
    }

    /** 状态栏 / 图例统计 */
    getStats(): ContourTileStats {
        const maxLevel = this.maximumLevel;
        const minLevel = this.minimumLevel;
        const data = this._data;
        let tileCount = 0;
        if (data) {
            const span = 180 / Math.pow(2, maxLevel);
            const x0 = Math.floor((data.bounds.west + 180) / span);
            const x1 = Math.floor((data.bounds.east + 180) / span);
            const y0 = Math.floor((data.bounds.south + 90) / span);
            const y1 = Math.floor((data.bounds.north + 90) / span);
            tileCount = Math.max(0, x1 - x0 + 1) * Math.max(0, y1 - y0 + 1);
        }
        return {
            maxLevel,
            minLevel,
            levelCount: this._levels.length,
            interval: this._interval,
            minValue: this._minValue,
            maxValue: this._maxValue,
            tileCount
        };
    }

    // ------------------------------------------------------------------
    // 瓦片合成
    // ------------------------------------------------------------------

    private getBlankTile(): HTMLCanvasElement {
        if (this._blankTile === undefined) {
            const canvas = document.createElement('canvas');
            canvas.width = this._canvasSize;
            canvas.height = this._canvasSize;
            this._blankTile = canvas;
        }
        return this._blankTile;
    }

    private createTileCanvas(x: number, y: number, rectangle: Rectangle): HTMLCanvasElement {
        const data = this._data;
        if (!data) return this.getBlankTile();

        const west = CesiumMath.toDegrees(rectangle.west);
        const south = CesiumMath.toDegrees(rectangle.south);
        const east = CesiumMath.toDegrees(rectangle.east);
        const north = CesiumMath.toDegrees(rectangle.north);
        const bounds = data.bounds;
        if (
            east < bounds.west ||
            west > bounds.east ||
            north < bounds.south ||
            south > bounds.north
        ) {
            return this.getBlankTile();
        }

        const size = this._canvasSize;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext('2d');
        if (context === null) return canvas;

        const lonSpan = east - west;
        const latSpan = north - south;
        if (lonSpan <= 0 || latSpan <= 0) return canvas;

        if (this._mode !== 'lines') {
            this.paintFill(context, west, north, lonSpan, latSpan, size);
        }
        if (this._mode !== 'filled') {
            this.paintLines(context, x, y, west, north, lonSpan, latSpan, size);
        }
        return canvas;
    }

    /** 双线性采样标量（越界 / 缺测返回 NaN） */
    private sampleValue(lon: number, lat: number): number {
        const data = this._data;
        if (!data) return Number.NaN;
        const bounds = data.bounds;
        if (lon < bounds.west || lon > bounds.east || lat < bounds.south || lat > bounds.north) {
            return Number.NaN;
        }
        const { width, height } = data;
        if (width < 2 || height < 2) return Number.NaN;
        const values = this._values;
        const xf = ((lon - bounds.west) / Math.max(1e-9, bounds.east - bounds.west)) * (width - 1);
        const yf = ((bounds.north - lat) / Math.max(1e-9, bounds.north - bounds.south)) * (height - 1);
        const x0 = Math.min(width - 2, Math.max(0, Math.floor(xf)));
        const y0 = Math.min(height - 2, Math.max(0, Math.floor(yf)));
        const wx = Math.min(1, Math.max(0, xf - x0));
        const wy = Math.min(1, Math.max(0, yf - y0));
        const row0 = y0 * width;
        const row1 = row0 + width;
        const v =
            (1 - wy) * ((1 - wx) * values[row0 + x0]! + wx * values[row0 + x0 + 1]!) +
            wy * ((1 - wx) * values[row1 + x0]! + wx * values[row1 + x0 + 1]!);
        return v;
    }

    /** 逐像素填充：像素 → 经纬度 → 标量 → LUT 取色（分级色带 / 连续渐变） */
    private paintFill(
        context: CanvasRenderingContext2D,
        west: number,
        north: number,
        lonSpan: number,
        latSpan: number,
        size: number
    ): void {
        const data = this._data;
        if (!data) return;
        const { width, height, bounds } = data;
        const values = this._values;
        const lut = this._lut;
        const bins = lut.data.length;

        const lonPerPx = lonSpan / size;
        const latPerPx = latSpan / size;
        const dxScale = (width - 1) / Math.max(1e-9, bounds.east - bounds.west);
        const dyScale = (height - 1) / Math.max(1e-9, bounds.north - bounds.south);

        // 列索引预计算（有效列必为连续区间）
        const colX0 = new Int32Array(size);
        const colW = new Float32Array(size);
        let colStart = size;
        let colEnd = 0;
        for (let i = 0; i < size; i += 1) {
            const lon = west + (i + 0.5) * lonPerPx;
            const xf = (lon - bounds.west) * dxScale;
            if (xf < 0 || xf > width - 1) continue;
            const x0 = Math.min(width - 2, Math.floor(xf));
            colX0[i] = x0;
            colW[i] = Math.min(1, xf - x0);
            if (i < colStart) colStart = i;
            if (i + 1 > colEnd) colEnd = i + 1;
        }
        if (colEnd <= colStart) return;

        const image = context.createImageData(size, size);
        const out = new Uint32Array(image.data.buffer);
        const lutData = lut.data;
        const lutMin = lut.min;
        const lutScale = lut.scale;

        for (let j = 0; j < size; j += 1) {
            const lat = north - (j + 0.5) * latPerPx;
            const yf = (bounds.north - lat) * dyScale;
            if (yf < 0 || yf > height - 1) continue;
            const y0 = Math.min(height - 2, Math.floor(yf));
            const wy = Math.min(1, yf - y0);
            const row0 = y0 * width;
            const row1 = row0 + width;
            const p0 = 1 - wy;
            const p1 = wy;
            let p = j * size + colStart;
            for (let i = colStart; i < colEnd; i += 1) {
                const x0 = colX0[i]!;
                const wx = colW[i]!;
                const q1 = wx;
                const q0 = 1 - wx;
                const v =
                    p0 * (q0 * values[row0 + x0]! + q1 * values[row0 + x0 + 1]!) +
                    p1 * (q0 * values[row1 + x0]! + q1 * values[row1 + x0 + 1]!);
                if (v === v) {
                    let bin = ((v - lutMin) * lutScale) | 0;
                    if (bin < 0) bin = 0;
                    else if (bin >= bins) bin = bins - 1;
                    out[p] = lutData[bin]!;
                }
                p += 1;
            }
        }
        context.putImageData(image, 0, 0);
    }

    /**
     * marching squares 等值线。
     *
     * 采样格 64×64（每格 8px@512）足以让线条平滑，同时把单元格数量控制在 4k 级；
     * 每个单元格只遍历落在 [min,max] 内的等值级，避免「格 × 级」全量扫描。
     */
    private paintLines(
        context: CanvasRenderingContext2D,
        tileX: number,
        tileY: number,
        west: number,
        north: number,
        lonSpan: number,
        latSpan: number,
        size: number
    ): void {
        const divisions = this._cellDivisions;
        const nodesPerRow = divisions + 1;
        const nodes = new Float32Array(nodesPerRow * nodesPerRow);
        const lonStep = lonSpan / divisions;
        const latStep = latSpan / divisions;
        for (let j = 0; j <= divisions; j += 1) {
            const lat = north - j * latStep;
            const row = j * nodesPerRow;
            for (let i = 0; i <= divisions; i += 1) {
                nodes[row + i] = this.sampleValue(west + i * lonStep, lat);
            }
        }

        const levels = this._levels;
        if (levels.length === 0) return;
        const cell = size / divisions;
        /** levelIndex → [x1,y1,x2,y2, ...] */
        const segments = new Map<number, number[]>();
        const buf = new Float64Array(8);
        const canvasScale = this._canvasScale;

        for (let j = 0; j < divisions; j += 1) {
            const row = j * nodesPerRow;
            const nextRow = row + nodesPerRow;
            for (let i = 0; i < divisions; i += 1) {
                // a=左上 b=右上 c=右下 d=左下（v 为 NaN 时整格跳过）
                const a = nodes[row + i]!;
                const b = nodes[row + i + 1]!;
                const c = nodes[nextRow + i + 1]!;
                const d = nodes[nextRow + i]!;
                if (!(a === a && b === b && c === c && d === d)) continue;

                let low = a;
                let high = a;
                if (b < low) low = b;
                if (b > high) high = b;
                if (c < low) low = c;
                if (c > high) high = c;
                if (d < low) low = d;
                if (d > high) high = d;
                if (high < levels[0]! || low > levels[levels.length - 1]!) continue;

                const x0 = i * cell;
                const y0 = j * cell;
                const x1 = x0 + cell;
                const y1 = y0 + cell;

                for (let li = 0; li < levels.length; li += 1) {
                    const level = levels[li]!;
                    if (level < low || level > high) continue;

                    const index =
                        (a >= level ? 1 : 0) |
                        (b >= level ? 2 : 0) |
                        (c >= level ? 4 : 0) |
                        (d >= level ? 8 : 0);
                    if (index === 0 || index === 15) continue;

                    let count = 0;
                    switch (index) {
                        // 1 边：左上角单独高于等值 → 左 / 上边相交
                        case 1:
                        case 14:
                            buf[0] = x0 + ((level - a) / (b - a)) * cell;
                            buf[1] = y0;
                            buf[2] = x0;
                            buf[3] = y0 + ((level - a) / (d - a)) * cell;
                            count = 4;
                            break;
                        // 2 边：右上角 → 上 / 右边
                        case 2:
                        case 13:
                            buf[0] = x0 + ((level - a) / (b - a)) * cell;
                            buf[1] = y0;
                            buf[2] = x1;
                            buf[3] = y0 + ((level - b) / (c - b)) * cell;
                            count = 4;
                            break;
                        // 3 边：上排高于等值 → 左 / 右边
                        case 3:
                        case 12:
                            buf[0] = x0;
                            buf[1] = y0 + ((level - a) / (d - a)) * cell;
                            buf[2] = x1;
                            buf[3] = y0 + ((level - b) / (c - b)) * cell;
                            count = 4;
                            break;
                        // 4 边：右 / 下边
                        case 4:
                        case 11:
                            buf[0] = x1;
                            buf[1] = y0 + ((level - b) / (c - b)) * cell;
                            buf[2] = x0 + ((level - d) / (c - d)) * cell;
                            buf[3] = y1;
                            count = 4;
                            break;
                        // 6 边：上 / 下边
                        case 6:
                        case 9:
                            buf[0] = x0 + ((level - a) / (b - a)) * cell;
                            buf[1] = y0;
                            buf[2] = x0 + ((level - d) / (c - d)) * cell;
                            buf[3] = y1;
                            count = 4;
                            break;
                        // 7 边：左 / 下边
                        case 7:
                        case 8:
                            buf[0] = x0;
                            buf[1] = y0 + ((level - a) / (d - a)) * cell;
                            buf[2] = x0 + ((level - d) / (c - d)) * cell;
                            buf[3] = y1;
                            count = 4;
                            break;
                        // 鞍点：用中心均值决定连接方式
                        default: {
                            const centerAbove = (a + b + c + d) / 4 >= level;
                            const topRight = index === 5 ? centerAbove : !centerAbove;
                            if (topRight) {
                                buf[0] = x0 + ((level - a) / (b - a)) * cell;
                                buf[1] = y0;
                                buf[2] = x1;
                                buf[3] = y0 + ((level - b) / (c - b)) * cell;
                                buf[4] = x0 + ((level - d) / (c - d)) * cell;
                                buf[5] = y1;
                                buf[6] = x0;
                                buf[7] = y0 + ((level - a) / (d - a)) * cell;
                            } else {
                                buf[0] = x0 + ((level - a) / (b - a)) * cell;
                                buf[1] = y0;
                                buf[2] = x0;
                                buf[3] = y0 + ((level - a) / (d - a)) * cell;
                                buf[4] = x1;
                                buf[5] = y0 + ((level - b) / (c - b)) * cell;
                                buf[6] = x0 + ((level - d) / (c - d)) * cell;
                                buf[7] = y1;
                            }
                            count = 8;
                            break;
                        }
                    }

                    let list = segments.get(li);
                    if (list === undefined) {
                        list = [];
                        segments.set(li, list);
                    }
                    for (let k = 0; k < count; k += 1) list.push(buf[k]!);
                }
            }
        }

        if (segments.size === 0) return;

        context.strokeStyle = this._lineColor;
        context.lineWidth = Math.max(1, this._lineWidthCss * canvasScale);
        context.lineCap = 'round';
        context.lineJoin = 'round';

        for (const list of segments.values()) {
            context.beginPath();
            for (let k = 0; k < list.length; k += 4) {
                context.moveTo(list[k]!, list[k + 1]!);
                context.lineTo(list[k + 2]!, list[k + 3]!);
            }
            context.stroke();
        }

        // 标注：隔一张瓦片标一次，并把各级标注分散到瓦片中心的环形位置，避免堆叠
        if (this._showLabels && ((tileX + tileY) & 1) === 0) {
            this.paintLabels(context, segments, size, levels);
        }
    }

    /** 沿等值线标注数值（白色描边做晕，压住填充色） */
    private paintLabels(
        context: CanvasRenderingContext2D,
        segments: Map<number, number[]>,
        size: number,
        levels: number[]
    ): void {
        const scale = this._canvasScale;
        const fontPx = Math.max(9, Math.round(11 * scale));
        const center = size / 2;
        const ring = size * 0.28;
        // 线段是「单元格内的截段」，长度上限≈对角 ≈ 1.4 个格；阈值按格宽取，
        // 只滤掉角上的退化短段（早期按 8×scale 取值时把整格线段全滤掉了）
        const minLength = Math.max(3, (size / this._cellDivisions) * 0.6);

        context.save();
        context.font = `${fontPx}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.lineJoin = 'round';

        levels.forEach((level, index) => {
            const list = segments.get(index);
            if (list === undefined || list.length === 0) return;
            const angle = (index / Math.max(1, levels.length)) * Math.PI * 2;
            const targetX = center + Math.cos(angle) * ring;
            const targetY = center + Math.sin(angle) * ring;

            let best = -1;
            let bestDist = Number.POSITIVE_INFINITY;
            for (let k = 0; k < list.length; k += 4) {
                const ax = list[k]!;
                const ay = list[k + 1]!;
                const bx = list[k + 2]!;
                const by = list[k + 3]!;
                if (Math.hypot(bx - ax, by - ay) < minLength) continue;
                const mx = (ax + bx) / 2;
                const my = (ay + by) / 2;
                const dist = (mx - targetX) * (mx - targetX) + (my - targetY) * (my - targetY);
                if (dist < bestDist) {
                    bestDist = dist;
                    best = k;
                }
            }
            if (best < 0) return;

            const ax = list[best]!;
            const ay = list[best + 1]!;
            const bx = list[best + 2]!;
            const by = list[best + 3]!;
            const mx = (ax + bx) / 2;
            const my = (ay + by) / 2;
            let rotation = Math.atan2(by - ay, bx - ax);
            if (rotation > Math.PI / 2) rotation -= Math.PI;
            if (rotation < -Math.PI / 2) rotation += Math.PI;

            const text = `${formatLevel(level, this._interval)}${this._unit}`;
            context.save();
            context.translate(mx, my);
            context.rotate(rotation);
            context.lineWidth = fontPx * 0.42;
            context.strokeStyle = 'rgba(255,255,255,0.92)';
            context.strokeText(text, 0, 0);
            context.fillStyle = this._lineColor;
            context.fillText(text, 0, 0);
            context.restore();
        });
        context.restore();
    }

    /** 图例色带（[值下限, 值上限] 对应颜色） */
    getLegendBands(): Array<{ from: number; to: number; color: string }> {
        const levels = this._levels;
        if (levels.length === 0) return [];
        const bands: Array<{ from: number; to: number; color: string }> = [];
        const pushBand = (from: number, to: number, sample: number): void => {
            const [r, g, b] = colorAt(sample, this._stops);
            bands.push({ from, to, color: `rgb(${r},${g},${b})` });
        };
        pushBand(this._minValue, levels[0]!, levels[0]!);
        for (let i = 0; i < levels.length; i += 1) {
            const from = levels[i]!;
            const to = i + 1 < levels.length ? levels[i + 1]! : this._maxValue;
            pushBand(from, to, (from + to) / 2);
        }
        return bands;
    }
}
