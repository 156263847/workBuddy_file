/**
 * 风羽影像瓦片 Provider（自定义 ImageryProvider）
 *
 * 把风羽符号「烘焙」进影像瓦片：Cesium 影像管线负责四叉树 LOD、瓦片缓存、
 * 异步请求调度与贴地渲染，本 Provider 只需在 `requestImage` 里画好一张瓦片。
 *
 * 与当前 GPGPU 屏幕空间风羽的区别：
 * - 风羽是「地球皮肤」的一部分，真正贴地（含地形），不会立在球面上；
 * - 缩放不重建几何，仅由 Cesium 换级 → 导航零主线程开销；
 * - LOD 是离散层级（瓦片金字塔固有），层内符号随缩放像图片一样放大。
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
import type { WindFieldGrid } from '../wind-field-layer/types';
import type { WindBarbStandard } from '../wind-barb-layer/gpgpu-wind-barb-primitive';
import { DEFAULT_BARB_COLOR_STOPS, WindBarbGlyphCache } from './barb-glyph';
import type { WindBarbColorStopOption, WindBarbImageryTileStats } from './types';

/** 瓦片在屏幕上的参考尺寸（Cesium 影像 LOD 按此换算层级） */
const TILE_REFERENCE = 256;
/** 瓦片 canvas 缓存上限（512px canvas 约 1MB，64 张约 64MB） */
const TILE_CACHE_LIMIT = 64;
/** 最大层级上限（Cesium 支持到 22 级以上，风场数据远达不到） */
const HARD_MAX_LEVEL = 22;

export interface WindBarbImageryProviderOptions {
    /** 风场网格 */
    grid?: WindFieldGrid;
    /** 符号尺寸（屏幕像素），默认 32 */
    size?: number;
    /** 相邻符号间距（屏幕像素），默认 64（每张 256px 瓦片 4×4 根） */
    spacing?: number;
    /** 瓦片 canvas 边长（纹理分辨率），默认 512 */
    tileSize?: number;
    /** 最小风速（m/s），默认 0.5 */
    minSpeed?: number;
    /** 色标上限风速（m/s），默认 20 */
    maxSpeed?: number;
    /** 单色渲染；不传按风速色标 */
    color?: string;
    /** 自定义色标 */
    colorStops?: WindBarbColorStopOption[];
    /** 风速分解标准，默认 'cn' */
    windBarbStandard?: WindBarbStandard;
    /** 最细层级上限（不传按数据网格分辨率推导） */
    maximumLevel?: number;
    /** 最粗层级（不传按最细层级回退 6 级） */
    minimumLevel?: number;
}

/**
 * 风羽影像瓦片 Provider。
 *
 * 实现 ImageryProvider 协议，参照 Cesium GridImageryProvider 的写法：
 * 同步生成 canvas 瓦片，回调 `requestImage` 即可被影像管线调度。
 */
export class WindBarbImageryProvider implements ImageryProvider {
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
    /** 关闭 mipmap 平均，避免细线在缩小绘制时淡出（同 GridImageryProvider） */
    readonly defaultMinificationFilter = TextureMinificationFilter.LINEAR;
    readonly defaultMagnificationFilter = undefined;
    readonly hasAlphaChannel = true;
    readonly tileDiscardPolicy = undefined as unknown as TileDiscardPolicy;
    readonly proxy = undefined as unknown as DefaultProxy;
    readonly tilingScheme: TilingScheme;
    readonly tileWidth = TILE_REFERENCE;
    readonly tileHeight = TILE_REFERENCE;

    private _grid?: WindFieldGrid;
    private readonly _sizeCss: number;
    private readonly _spacingCss: number;
    private readonly _canvasSize: number;
    private readonly _canvasScale: number;
    private readonly _minSpeed: number;
    private readonly _maxSpeed: number;
    private readonly _maxLevelOption?: number;
    private readonly _minLevelOption?: number;
    private readonly _glyphs = new WindBarbGlyphCache();
    private readonly _tileCache = new Map<string, HTMLCanvasElement>();
    private _blankTile?: HTMLCanvasElement;
    /** 最近一次被请求的瓦片层级（状态栏展示用） */
    private _lastLevel = 0;

    constructor(options: WindBarbImageryProviderOptions = {}) {
        this.tilingScheme = new GeographicTilingScheme();
        this._grid = options.grid;
        this._sizeCss = Math.max(8, options.size ?? 32);
        this._spacingCss = Math.max(this._sizeCss, options.spacing ?? 64);
        this._canvasSize = Math.max(128, options.tileSize ?? 512);
        this._canvasScale = this._canvasSize / TILE_REFERENCE;
        this._minSpeed = Math.max(0, options.minSpeed ?? 0.5);
        this._maxSpeed = Math.max(this._minSpeed + 1e-3, options.maxSpeed ?? 20);
        this._maxLevelOption = options.maximumLevel;
        this._minLevelOption = options.minimumLevel;
        this._glyphs.configure({
            size: this._sizeCss * this._canvasScale,
            standard: options.windBarbStandard ?? 'cn',
            color: options.color,
            stops: options.colorStops ?? DEFAULT_BARB_COLOR_STOPS,
            minSpeed: this._minSpeed,
            maxSpeed: this._maxSpeed
        });
    }

    /** 影像覆盖范围（经纬度全球） */
    get rectangle(): Rectangle {
        return this.tilingScheme.rectangle;
    }

    /**
     * 最粗层级：过粗时符号间距以十度计，全球视角几乎空白，
     * 因此默认只回退 6 级（间距逐级 ×2）。
     */
    get minimumLevel(): number {
        const maxLevel = this.maximumLevel;
        const fallback = Math.max(0, maxLevel - 6);
        return Math.min(maxLevel, Math.max(0, this._minLevelOption ?? fallback));
    }

    /**
     * 最细层级：符号间距小于数据网格分辨率的一半就没有信息量，
     * 直接按网格步长推导（可被 maximumLevel 选项覆盖）。
     */
    get maximumLevel(): number {
        let limit = HARD_MAX_LEVEL;
        const grid = this._grid;
        if (grid && grid.width > 1 && grid.height > 1) {
            const latStep =
                (grid.bounds.north - grid.bounds.south) / (grid.height - 1);
            const lonStep = (grid.bounds.east - grid.bounds.west) / (grid.width - 1);
            const step = Math.max(1e-9, Math.min(latStep, lonStep));
            const perTile = this._spacingCss / TILE_REFERENCE;
            // spacingDeg(L) = (180 / 2^L) × perTile ≥ step/2  →  2^L ≤ 360 × perTile / step
            const ratio = (360 * perTile) / step;
            limit = Math.max(0, Math.floor(Math.log2(Math.max(1, ratio))));
        }
        const cap = this._maxLevelOption ?? HARD_MAX_LEVEL;
        return Math.max(0, Math.min(HARD_MAX_LEVEL, cap, limit));
    }

    /** 更新风场数据（清空瓦片缓存，下次请求重画） */
    setGrid(grid: WindFieldGrid | undefined): void {
        this._grid = grid;
        this.invalidateTiles();
    }

    /** 清空瓦片缓存（样式/数据变化后强制重画） */
    invalidateTiles(): void {
        this._tileCache.clear();
    }

    /** 瓦片版权（无外部数据源） */
    get credit(): Credit {
        return undefined as unknown as Credit;
    }

    getTileCredits(_x: number, _y: number, _level: number): Credit[] {
        return [];
    }

    pickFeatures(): undefined {
        return undefined;
    }

    /** 请求瓦片：现场合成一张带风羽的 canvas。Cesium 会缓存，不会每帧调用。 */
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
        const canvas = this.createTileCanvas(rectangle);
        this._tileCache.set(key, canvas);
        while (this._tileCache.size > TILE_CACHE_LIMIT) {
            const oldest = this._tileCache.keys().next().value;
            if (oldest === undefined) break;
            this._tileCache.delete(oldest);
        }
        return Promise.resolve(canvas);
    }

    /** 每边符号数（4 表示 4×4） */
    get barbsPerTile(): number {
        return Math.max(1, Math.round(TILE_REFERENCE / this._spacingCss));
    }

    /** 最细层级下相邻风羽的经纬间距（度） */
    get spacingDegrees(): number {
        const level = this.maximumLevel;
        return (180 / Math.pow(2, level)) * (this._spacingCss / TILE_REFERENCE);
    }

    /** 最近一次被请求的瓦片层级（Cesium 依据相机自动选择） */
    get lastLevel(): number {
        return this._lastLevel;
    }

    /** 供状态栏展示的统计信息 */
    getStats(): WindBarbImageryTileStats {
        const maxLevel = this.maximumLevel;
        const minLevel = this.minimumLevel;
        const perTile = this.barbsPerTile;
        const grid = this._grid;
        let tileCount = 0;
        if (grid) {
            const lonSpan = 180 / Math.pow(2, maxLevel);
            const x0 = Math.floor((grid.bounds.west + 180) / lonSpan);
            const x1 = Math.floor((grid.bounds.east + 180) / lonSpan);
            const y0 = Math.floor((grid.bounds.south + 90) / lonSpan);
            const y1 = Math.floor((grid.bounds.north + 90) / lonSpan);
            tileCount = Math.max(0, x1 - x0 + 1) * Math.max(0, y1 - y0 + 1);
        }
        return {
            maxLevel,
            minLevel,
            spacingDegrees: this.spacingDegrees,
            barbsPerTile: perTile,
            tileCount,
            estimatedBarbs: tileCount * perTile * perTile,
            bounds: grid?.bounds
        };
    }

    // ------------------------------------------------------------------
    // 瓦片合成
    // ------------------------------------------------------------------

    /** 全透明空白瓦片（无数据 / 范围外时复用同一张） */
    private getBlankTile(): HTMLCanvasElement {
        if (this._blankTile === undefined) {
            const canvas = document.createElement('canvas');
            canvas.width = this._canvasSize;
            canvas.height = this._canvasSize;
            this._blankTile = canvas;
        }
        return this._blankTile;
    }

    /**
     * 合成一张瓦片：按等距网格布点 → 双线性采样风速风向 → drawImage 贴 glyph。
     * 单瓦片默认 4×4 个符号，glyph 命中缓存时整张瓦片不到 1ms。
     */
    private createTileCanvas(rectangle: Rectangle): HTMLCanvasElement {
        const grid = this._grid;
        if (!grid) return this.getBlankTile();

        const west = CesiumMath.toDegrees(rectangle.west);
        const south = CesiumMath.toDegrees(rectangle.south);
        const east = CesiumMath.toDegrees(rectangle.east);
        const north = CesiumMath.toDegrees(rectangle.north);
        // 与数据范围无交集 → 透明瓦片
        if (
            east < grid.bounds.west ||
            west > grid.bounds.east ||
            north < grid.bounds.south ||
            south > grid.bounds.north
        ) {
            return this.getBlankTile();
        }

        const size = this._canvasSize;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext('2d');
        if (context === null) return canvas;

        const cells = Math.max(1, Math.min(64, Math.round(TILE_REFERENCE / this._spacingCss)));
        const stepPx = size / cells;
        const lonSpan = east - west;
        const latSpan = north - south;
        if (lonSpan <= 0 || latSpan <= 0) return canvas;

        const glyphHalf = this._glyphs.glyphSide / 2;

        for (let row = 0; row < cells; row += 1) {
            const cy = (row + 0.5) * stepPx;
            const lat = north - (cy / size) * latSpan;
            if (lat < grid.bounds.south || lat > grid.bounds.north) continue;
            for (let col = 0; col < cells; col += 1) {
                const cx = (col + 0.5) * stepPx;
                const lon = west + (cx / size) * lonSpan;
                if (lon < grid.bounds.west || lon > grid.bounds.east) continue;

                const wind = this.sampleWind(grid, lon, lat);
                if (wind === null || wind.speed < this._minSpeed) continue;

                const glyph = this._glyphs.get(wind.speed);
                context.save();
                context.translate(cx, cy);
                // 风向为「来向」顺时针角度：杆朝上（北）旋转该角度即指向来向
                context.rotate(wind.direction);
                context.drawImage(glyph, -glyphHalf, -glyphHalf);
                context.restore();
            }
        }
        return canvas;
    }

    /** 双线性插值采样风速与风向（与 WindBarbLayer 采样约定一致） */
    private sampleWind(
        grid: WindFieldGrid,
        lon: number,
        lat: number
    ): { speed: number; direction: number } | null {
        const { width, height, bounds, u, v } = grid;
        const xFloat = ((lon - bounds.west) / (bounds.east - bounds.west)) * (width - 1);
        const yFloat = ((bounds.north - lat) / (bounds.north - bounds.south)) * (height - 1);
        if (xFloat < 0 || xFloat >= width - 1 || yFloat < 0 || yFloat >= height - 1) {
            return null;
        }

        const x0 = Math.floor(xFloat);
        const y0 = Math.floor(yFloat);
        const x1 = x0 + 1;
        const y1 = y0 + 1;
        const wx = xFloat - x0;
        const wy = yFloat - y0;

        const idx00 = y0 * width + x0;
        const idx10 = y0 * width + x1;
        const idx01 = y1 * width + x0;
        const idx11 = y1 * width + x1;

        const w00 = (1 - wx) * (1 - wy);
        const w10 = wx * (1 - wy);
        const w01 = (1 - wx) * wy;
        const w11 = wx * wy;

        const uVal = w00 * u[idx00]! + w10 * u[idx10]! + w01 * u[idx01]! + w11 * u[idx11]!;
        const vVal = w00 * v[idx00]! + w10 * v[idx10]! + w01 * v[idx01]! + w11 * v[idx11]!;
        if (!Number.isFinite(uVal) || !Number.isFinite(vVal)) return null;

        const speed = Math.sqrt(uVal * uVal + vVal * vVal);
        // 气象惯例：风向为风的来向，正北 0、顺时针
        const raw = Math.atan2(-uVal, -vVal);
        const direction = raw < 0 ? raw + Math.PI * 2 : raw;
        return { speed, direction };
    }
}
