import {
    Color,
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
    type TilingScheme,
} from 'cesium';
import {
    GEOGRAPHIC_GRID_DEFINITIONS,
    GEOGRAPHIC_LEVEL0,
    getGeographicGridCode,
    getGeographicGridDefinition,
    type GeographicGridDisplayLevel,
    type GeographicGridLevel,
} from './grid-code';
import { resolveColor } from '../utils';

/** 各级网格线样式（按级别定制线宽/颜色；宽度按屏幕像素）。 */
export interface GeographicGridLevelStyle {
    /** 线宽（屏幕像素），默认 1。 */
    width?: number;
    /** 线颜色，默认与 color 一致。 */
    color?: string | Color;
}

export interface GeographicGridImageryProviderOptions {
    /** 网格线颜色，默认 rgba(255,255,255,0.4)。 */
    color?: string | Color;
    /** 瓦片背景填充色，默认 undefined（透明）。 */
    backgroundColor?: string | Color;
    /** canvas 基准边长（像素），默认 256；实际按瓦片内线数自适应增大（上限 2048）。 */
    canvasSize?: number;
    /** 瓦片参考宽度（LOD/屏幕像素基准），默认 256（Cesium 屏幕瓦片实际尺寸）；线宽、字号等选项均按屏幕像素。 */
    tileWidth?: number;
    /** 瓦片参考高度（LOD 用），默认 256。 */
    tileHeight?: number;
    /** 选当前级别时的最小线间距（像素），默认 16；仅 maxLevel: 'auto' 时生效。 */
    minLinePixels?: number;
    /**
     * 当前显示级别（0~9）：只绘制当前级别的网格线与当前级别编码，
     * 每一级地理边界固定（非四叉树：0 级 6°×4°→30'→15'→5'→1'→30"→15"→5"→1"→1/8"），
     * 缩放只改变当前级别，网格线位置不随缩放改变。
     * 0 级仅绘制网格线，不参与编码（编码自 1 级起）。
     * 'auto' 时按瓦片层级自动推导（1 级仍过密时用 0 级兑底）。默认 'auto'。
     */
    maxLevel?: GeographicGridDisplayLevel | 'auto';
    /**
     * maxLevel 的旧别名（兼容早期版本），二者同义。
     * @deprecated 请使用 maxLevel。
     */
    gridLevel?: GeographicGridDisplayLevel | 'auto';
    /** 各级网格线样式（按级别定制线宽/颜色），未配置的级别用默认样式。 */
    levelStyles?: Partial<Record<GeographicGridDisplayLevel, GeographicGridLevelStyle>>;
    /**
     * 是否绘制瓦片边框，默认 false。
     * 注意：瓦片边界是经纬度四叉树（2 的幂次）剖分，与九级网格（30' 规则）
     * 几乎不重合，绘制边框会与九级线交织成乱网，一般不开启。
     */
    drawBorder?: boolean;
    /** 是否在每个九级网格单元中心标注九级编码，默认 true。 */
    showLabels?: boolean;
    /** 标注文字颜色，默认与网格线色一致。 */
    labelColor?: string | Color;
    /** 标注字号（屏幕像素），默认 12。 */
    labelFontSize?: number;
    /**
     * 网格单元屏幕像素宽小于该值时跳过编码标注。
     * 默认不设门槛：所有单元都标注，放不下时自动缩小字号（最小 4px）。
     */
    minCodePixels?: number;
    /** 每个瓦片最多标注的编码数量，超出跳过标注，默认 10000（仅作性能保护）。 */
    maximumLabels?: number;
    /** 剖分方案，默认 GeographicTilingScheme（经纬度）。 */
    tilingScheme?: TilingScheme;
}

/** 指定瓦片层级对应的网格级别信息（供提示/调试使用）。 */
export interface GeographicGridLevelInfo {
    /** 影像瓦片层级。 */
    tileLevel: number;
    /** 选中的当前显示级别（0~9，0 级仅网格线不参与编码）。 */
    gridLevel: GeographicGridDisplayLevel;
    /** 级别说明（如 30' x 30'）。 */
    label: string;
}

/**
 * 九级经纬度网格影像 Provider（参考 Cesium GridImageryProvider 实现）。
 *
 * 实现 ImageryProvider 协议，把「九级网格」交给 Cesium 影像瓦片系统
 * 自动 LOD 调度：`requestImage` 在瓦片 canvas 上绘制当前级别网格线
 * 并标注当前级别编码（0 级仅网格线，不参与编码）。
 *
 * - 各级边界全局对齐，地理范围固定：缩放不改变网格线位置，只改变
 *   当前显示级别；
 * - 剖分非四叉树：0 级 6°×4°（仅网格线）→ 30'→15'→5'→1'→30"→15"→5"→1"→1/8"
 *   （2、3、5、2、2、3、5、8 非均匀细分）；
 * - 'auto' 模式按瓦片层级推导当前级别（线间距像素 ≥ minLinePixels），
 *   放大时更细级别逐级“解锁”出现。
 *
 * 使用方式：作为 WmcsViewer 的 baseLayer 或任意 ImageryLayer 的数据源。
 */
export class GeographicGridImageryProvider implements ImageryProvider {
    /** 数据就绪状态（同步生成，始终就绪）。 */
    readonly ready = true;
    readonly readyPromise: Promise<boolean> = Promise.resolve(true);
    /** 异步错误事件（本实现无异步错误）。 */
    readonly errorEvent = new Event();
    readonly defaultAlpha = undefined;
    readonly defaultNightAlpha = undefined;
    readonly defaultDayAlpha = undefined;
    readonly defaultBrightness = undefined;
    readonly defaultContrast = undefined;
    readonly defaultHue = undefined;
    readonly defaultSaturation = undefined;
    readonly defaultGamma = undefined;
    /**
     * 关闭 mipmap：瓦片缩小时仍采样相邻纹素，避免网格线被多级
     * 平均淡出（接缝处尤其明显，呈断裂状）。参考 Cesium
     * GridImageryProvider 的用法。
     */
    readonly defaultMinificationFilter = TextureMinificationFilter.LINEAR;
    readonly defaultMagnificationFilter = undefined;
    /** 影像带 alpha 通道。 */
    readonly hasAlphaChannel = true;
    /**
     * 最大瓦片层级上限（视域内固定一致用）：只限制最细层级，
     * 视域内瓦片全部为该层级（视觉一致），视域外 LOD 自然变粗（轻量）。
     */
    private _maxTileLevel?: number;
    /**
     * 固定瓦片层级：设置后全屏同一层级（见 setFixedTileLevel），
     * 相邻瓦片线宽/字号/颜色完全一致、无缝拼接。
     */
    private _fixedTileLevel?: number;
    /**
     * 动态最大瓦片层级：只保证每个瓦片至少包含 1 条当前级别网格线
     * （防完全空白瓦片），其余交给 Cesium LOD 自然选择。
     */
    private _maximumLevel?: number;
    readonly tileDiscardPolicy = undefined as unknown as TileDiscardPolicy;
    readonly proxy = undefined as unknown as DefaultProxy;

    readonly tilingScheme: TilingScheme;
    readonly tileWidth: number;
    readonly tileHeight: number;

    private readonly _color: Color;
    private readonly _backgroundColor?: Color;
    private readonly _canvasSize: number;
    private readonly _minLinePixels: number;
    private readonly _drawBorder: boolean;
    private _maxLevel: GeographicGridDisplayLevel | 'auto';
    private readonly _levelStyles: Partial<
        Record<GeographicGridDisplayLevel, GeographicGridLevelStyle>
    >;
    /** auto 模式下全局统一的当前级别（所有瓦片同一时刻共用，切换时清缓存重绘）。 */
    private _lastAutoGridLevel: GeographicGridDisplayLevel = 1;
    private readonly _showLabels: boolean;
    private readonly _labelColor: Color;
    private readonly _labelFontSize: number;
    private readonly _minCodePixels?: number;
    private readonly _maximumLabels: number;
    /** 瓦片 canvas 缓存（LRU），避免同一瓦片重复绘制。 */
    private readonly _tileCanvasCache = new Map<string, HTMLCanvasElement>();
    /** 最近一次 requestImage 选中的九级级别信息。 */
    private _lastGridInfo?: GeographicGridLevelInfo;

    constructor(options: GeographicGridImageryProviderOptions = {}) {
        this.tilingScheme =
            options.tilingScheme ?? new GeographicTilingScheme();
        this.tileWidth = options.tileWidth ?? 256;
        this.tileHeight = options.tileHeight ?? 256;
        this._canvasSize = options.canvasSize ?? 256;
        this._minLinePixels = options.minLinePixels ?? 16;
        this._maxLevel = options.maxLevel ?? options.gridLevel ?? 'auto';
        this._drawBorder = options.drawBorder ?? false;
        this._color = resolveColor(options.color ?? 'rgba(255,255,255,0.4)');
        this._levelStyles = options.levelStyles ?? {};
        this._showLabels = options.showLabels ?? true;
        this._labelColor = options.labelColor
            ? resolveColor(options.labelColor)
            : this._color;
        this._labelFontSize = options.labelFontSize ?? 12;
        this._minCodePixels = options.minCodePixels;
        this._maximumLabels = options.maximumLabels ?? 10000;
        this._backgroundColor = options.backgroundColor
            ? resolveColor(options.backgroundColor)
            : undefined;
        this.updateMaximumLevel();
    }

    /** 影像覆盖范围（即剖分方案范围）。 */
    get rectangle(): Rectangle {
        return this.tilingScheme.rectangle;
    }

    /**
     * 最小瓦片层级：固定层级模式下与最大层级一致（全屏同一层级）；
     * 其余情况 0（视域外允许 LOD 用更粗层级，瓦片少、性能好）。
     */
    get minimumLevel(): number {
        return this._fixedTileLevel ?? 0;
    }

    /**
     * 最大瓦片层级：优先固定层级，其次视域内层级上限，最后按当前
     * 显示级别动态调整（每瓦片至少 1 条当前级线）。undefined 不限制。
     */
    get maximumLevel(): number | undefined {
        return (
            this._fixedTileLevel ??
            this._maxTileLevel ??
            this._maximumLevel
        );
    }

    /**
     * 设置最大瓦片层级上限（视域内瓦片全部该层级、视觉一致；
     * 视域外 LOD 自然变粗，瓦片少、性能好）。
     * 传 undefined 恢复。修改后需重建 ImageryLayer。
     */
    setMaximumTileLevel(level: number | undefined): void {
        if (level === this._maxTileLevel) return;
        this._maxTileLevel = level;
        this._tileCanvasCache.clear();
    }

    /**
     * 设置固定瓦片层级（全屏同一层级，相邻瓦片视觉完全一致）；
     * 传 undefined 恢复 Cesium LOD 自然选级。修改后需重建 ImageryLayer。
     */
    setFixedTileLevel(level: number | undefined): void {
        if (level === this._fixedTileLevel) return;
        this._fixedTileLevel = level;
        this._tileCanvasCache.clear();
    }

    /** 最近一次绘制瓦片时选中的九级级别信息（用于提示面板）。 */
    get lastGridInfo(): GeographicGridLevelInfo | undefined {
        return this._lastGridInfo;
    }

    /** 当前显示级别（'auto' 表示按瓦片层级自动推导）。 */
    get maxLevel(): GeographicGridDisplayLevel | 'auto' {
        return this._maxLevel;
    }

    /** maxLevel 的旧别名（兼容早期版本）。 */
    get gridLevel(): GeographicGridDisplayLevel | 'auto' {
        return this._maxLevel;
    }

    /**
     * 设置当前显示级别（0~9）：只绘制当前级网格线与当前级编码；
     * 0 级仅绘制网格线，不参与编码。设为 'auto' 恢复按瓦片层级自动推导。
     * 同时重算最大瓦片层级（每瓦片至少 1 条当前级线）。
     * 修改后清空瓦片缓存重绘；ImageryLayer 需重建以读取新的 maximumLevel。
     */
    setMaxLevel(level: GeographicGridDisplayLevel | 'auto'): void {
        if (level === this._maxLevel) return;
        this._maxLevel = level;
        this.updateMaximumLevel();
        this._tileCanvasCache.clear();
    }

    /** setMaxLevel 的旧别名（兼容早期版本）。 */
    setGridLevel(level: GeographicGridDisplayLevel | 'auto'): void {
        this.setMaxLevel(level);
    }

    /** 当前生效的级别（auto 模式下返回最近自动选中的级别）。 */
    get activeGridLevel(): GeographicGridDisplayLevel {
        return this._maxLevel === 'auto' ? this._lastAutoGridLevel : this._maxLevel;
    }

    /** 当前生效的级别信息（供提示面板展示，级别实时更新）。 */
    get activeGridLevelInfo(): GeographicGridLevelInfo {
        const gridLevel = this.activeGridLevel;
        return {
            tileLevel: this._lastGridInfo?.tileLevel ?? 0,
            gridLevel,
            label:
                gridLevel === 0
                    ? GEOGRAPHIC_LEVEL0.label
                    : GEOGRAPHIC_GRID_DEFINITIONS[gridLevel - 1]!.label
        };
    }

    /** 版权信息（纯计算网格，无外部数据源）。 */
    get credit(): Credit {
        return undefined as unknown as Credit;
    }

    /** 请求瓦片影像：按九级网格规则绘制经纬线。 */
    requestImage(
        x: number,
        y: number,
        level: number,
        _request?: Request,
    ): Promise<ImageryTypes> | undefined {
        const key = `${level}/${x}/${y}`;
        const cached = this._tileCanvasCache.get(key);
        if (cached !== undefined) {
            this._tileCanvasCache.delete(key);
            this._tileCanvasCache.set(key, cached);
            return Promise.resolve(cached);
        }
        const rectangle = this.tilingScheme.tileXYToRectangle(x, y, level);
        // 统一当前级别：auto 模式下由最近请求的瓦片层级推导全局级别，
        // 所有瓦片绘制同一级别网格线，保证相邻瓦片无缝衔接。
        if (this._maxLevel === 'auto') {
            const autoLevel = this.pickGridLevel(
                level,
                180 / Math.pow(2, level),
            );
            if (autoLevel !== this._lastAutoGridLevel) {
                this._lastAutoGridLevel = autoLevel;
                this.updateMaximumLevel();
                this._tileCanvasCache.clear();
            }
        }
        const activeLevel = this.activeGridLevel;
        this._lastGridInfo = {
            tileLevel: level,
            gridLevel: activeLevel,
            label:
                activeLevel === 0
                    ? GEOGRAPHIC_LEVEL0.label
                    : GEOGRAPHIC_GRID_DEFINITIONS[activeLevel - 1]!.label
        };
        const canvas = this.createTileCanvas(rectangle, activeLevel, level);
        this._tileCanvasCache.set(key, canvas);
        this.trimCanvasCache();
        return Promise.resolve(canvas);
    }

    /** 瓦片版权（无）。 */
    getTileCredits(_x: number, _y: number, _level: number): Credit[] {
        return [];
    }

    /** 拾取（不支持）。 */
    pickFeatures(): undefined {
        return undefined;
    }

    // ------------------------------------------------------------------
    // 绘制
    // ------------------------------------------------------------------

    /** 绘制单个瓦片：背景 → 当前级网格线 → 瓦片边界 → 当前级编码标注。 */
    private createTileCanvas(
        rectangle: Rectangle,
        gridLevel: GeographicGridDisplayLevel,
        tileLevel: number,
    ): HTMLCanvasElement {
        const west = CesiumMath.toDegrees(rectangle.west);
        const south = CesiumMath.toDegrees(rectangle.south);
        const east = CesiumMath.toDegrees(rectangle.east);
        const north = CesiumMath.toDegrees(rectangle.north);
        const lonSpan = east - west;
        const latSpan = north - south;
        // 瓦片实际屏幕尺寸估算：视域中心层级（最大层级）≈ tileWidth 屏幕像素，
        // 每浅一级翻倍。所有绘制参数（线宽/字号/门槛）按屏幕像素换算，
        // 不同层级瓦片（视域内外）屏幕视觉完全一致。
        const referenceLevel =
            this._maxTileLevel ?? this._fixedTileLevel ?? tileLevel;
        const screenPx =
            this.tileWidth *
            Math.pow(2, Math.max(0, referenceLevel - tileLevel));
        // canvas 尺寸按当前级别线数自适应：每条线至少 4px 间距，
        // 所有线都绘制且不糊成一片；基准 canvasSize，上限 2048。
        const lonStep = this.levelStepDegrees(gridLevel, true);
        const latStep = this.levelStepDegrees(gridLevel, false);
        const lonLines =
            lonSpan > 0 ? Math.ceil(lonSpan / lonStep) : 0;
        const latLines =
            latSpan > 0 ? Math.ceil(latSpan / latStep) : 0;
        const size = Math.min(
            2048,
            Math.max(
                this._canvasSize,
                Math.max(lonLines, latLines) * 4,
            ),
        );
        const max = size - 1;
        // canvas 像素 / 屏幕像素（用户选项均按屏幕像素，绘制时换算到 canvas）。
        const scale = size / screenPx;
        // 线宽钳制：不超过线间距的一半；canvas 线宽至少 1px（超大瓦片被
        // 放大显示时线不会淡成半透明）；线落在瓦片边界时以其为中心半宽
        // 绘制，相邻瓦片各画一半拼合，接缝处连续无缺口。
        const spacingLon = lonLines > 0 ? size / lonLines : size;
        const spacingLat = latLines > 0 ? size / latLines : size;
        const minSpacing = Math.min(spacingLon, spacingLat);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext('2d');
        if (context === null) return canvas;

        // 背景填充。
        if (this._backgroundColor !== undefined) {
            context.fillStyle = this._backgroundColor.toCssColorString();
            context.fillRect(0, 0, size, size);
        }

        // 当前级别主线。
        const mainStyle = this.levelStyleFor(gridLevel);
        context.strokeStyle = mainStyle.color.toCssColorString();
        context.lineWidth = Math.max(
            1,
            Math.min(mainStyle.width * scale, minSpacing * 0.5),
        );
        this.drawMainLines(context, rectangle, gridLevel, max);

        // 瓦片边框（可选，默认关闭）。
        if (this._drawBorder) {
            context.strokeStyle = this._color.toCssColorString();
            context.lineWidth = 1;
            context.strokeRect(0, 0, max, max);
        }

        // 九级编码标注（参考 TileCoordinatesImageryProvider 的 fillText 方式）：
        // 只有当前级别 > 0 时标注当前级编码（0 级不参与编码规范）。
        if (this._showLabels && gridLevel >= 1) {
            this.drawCellCodes(
                context,
                rectangle,
                gridLevel as GeographicGridLevel,
                size,
                screenPx,
            );
        }

        return canvas;
    }

    /**
     * 在瓦片范围内每个九级网格单元中心标注九级编码（屏幕像素语义）。
     * 默认所有单元都标注：单元能容纳完整编码时用设置字号，放不下时
     * 自动缩小字号（最小 4px）；显式配置 minCodePixels 时才跳过过小单元。
     * 标注数量受 maximumLabels 约束（仅作性能保护）。
     */
    private drawCellCodes(
        context: CanvasRenderingContext2D,
        rectangle: Rectangle,
        gridLevel: GeographicGridLevel,
        size: number,
        screenPx: number,
    ): void {
        const max = size - 1;
        const scale = size / screenPx;
        const west = CesiumMath.toDegrees(rectangle.west);
        const south = CesiumMath.toDegrees(rectangle.south);
        const east = CesiumMath.toDegrees(rectangle.east);
        const north = CesiumMath.toDegrees(rectangle.north);
        const lonSpan = east - west;
        const latSpan = north - south;
        if (lonSpan <= 0 || latSpan <= 0) return;

        const step =
            GEOGRAPHIC_GRID_DEFINITIONS[gridLevel - 1]!.resolutionDegrees;
        // 单元屏幕像素（瓦片实际屏幕尺寸，与瓦片层级无关）。
        const cellScreenPixels = (step / lonSpan) * screenPx;
        const codeLength = getGeographicGridDefinition(gridLevel).codeLength;
        // 可读性门槛：单元能容纳最小 4px 字号完整编码才标注（否则文字
        // 互相重叠完全不可读，且低空细级别会绘制海量标签卡死渲染）；
        // 显式配置 minCodePixels 时用配置值。
        const minCodeScreenPixels =
            this._minCodePixels ?? codeLength * 4 * 0.62 + 8;
        if (cellScreenPixels < minCodeScreenPixels) {
            return;
        }
        const fitFontSize = (cellScreenPixels - 8) / (codeLength * 0.62);
        const autoFit =
            this._minCodePixels === undefined &&
            cellScreenPixels < codeLength * this._labelFontSize * 0.62 + 8;
        const fontSizeScreen = autoFit
            ? Math.max(4, Math.min(this._labelFontSize, fitFontSize))
            : this._labelFontSize;

        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillStyle = this._labelColor.toCssColorString();
        context.font = `${fontSizeScreen * scale}px Consolas, monospace`;

        const epsilon = step * 1e-6;
        const firstLonLine = Math.ceil((west + epsilon) / step) * step;
        const firstLatLine = Math.ceil((south + epsilon) / step) * step;
        // 文字半宽/半高（canvas 像素，等宽字体宽约 0.62×字号）。
        // 瓦片接缝处的单元编码：文字中心向内平移（clamp）留出半宽边距，
        // 否则贴边文字会被画布边缘裁掉大半，接缝处整列编码看似缺失。
        const textHalfWidth = ((codeLength * fontSizeScreen * 0.62) / 2) * scale;
        const textHalfHeight = (fontSizeScreen / 2) * scale;
        // 画布放不下完整文字时跳过标注（保护极小 canvas 场景）。
        if (max < textHalfWidth * 2 || max < textHalfHeight * 2) {
            return;
        }
        const clampX = (value: number): number =>
            Math.min(Math.max(value, textHalfWidth), max - textHalfWidth);
        const clampY = (value: number): number =>
            Math.min(Math.max(value, textHalfHeight), max - textHalfHeight);
        // 遍历落在瓦片内的九级网格单元，编码标注在单元中心；
        // 贴边文字向内平移半个字宽（clamp），保证接缝处编码完整显示。
        let labelCount = 0;
        for (
            let lon = firstLonLine + step / 2;
            lon < east;
            lon += step
        ) {
            const x = clampX(((lon - west) / lonSpan) * max);
            for (
                let lat = firstLatLine + step / 2;
                lat < north;
                lat += step
            ) {
                if (labelCount >= this._maximumLabels) return;
                const y = clampY(max - ((lat - south) / latSpan) * max);
                const code = getGeographicGridCode(lon, lat, gridLevel);
                context.fillText(code, x, y);
                labelCount += 1;
            }
        }
    }

    /** 在瓦片范围内绘制指定级别网格线（全局对齐；0 级为 6°×4° 参考网格）。 */
    private drawMainLines(
        context: CanvasRenderingContext2D,
        rectangle: Rectangle,
        gridLevel: GeographicGridDisplayLevel,
        max: number,
    ): void {
        const west = CesiumMath.toDegrees(rectangle.west);
        const south = CesiumMath.toDegrees(rectangle.south);
        const east = CesiumMath.toDegrees(rectangle.east);
        const north = CesiumMath.toDegrees(rectangle.north);
        const lonSpan = east - west;
        const latSpan = north - south;
        if (lonSpan <= 0 || latSpan <= 0) return;

        context.beginPath();
        if (gridLevel === 0) {
            // 0 级参考网格：经向 6°、纬向 4°，不参与编码。
            this.drawAlignedLines(
                context,
                west,
                east,
                GEOGRAPHIC_LEVEL0.lonResolutionDegrees,
                max,
                false,
            );
            this.drawAlignedLines(
                context,
                south,
                north,
                GEOGRAPHIC_LEVEL0.latResolutionDegrees,
                max,
                true,
            );
            context.stroke();
            return;
        }

        const lineStep =
            GEOGRAPHIC_GRID_DEFINITIONS[gridLevel - 1]!.resolutionDegrees;
        // 主线：位置全局对齐（从 -180°/-90° 起整倍数）。
        this.drawAlignedLines(context, west, east, lineStep, max, false);
        this.drawAlignedLines(context, south, north, lineStep, max, true);
        context.stroke();
    }

    /** 级别单格跨度（度）：0 级经向/纬向不同，longitude=true 取经向。 */
    private levelStepDegrees(
        level: GeographicGridDisplayLevel,
        longitude: boolean,
    ): number {
        if (level === 0) {
            return longitude
                ? GEOGRAPHIC_LEVEL0.lonResolutionDegrees
                : GEOGRAPHIC_LEVEL0.latResolutionDegrees;
        }
        return GEOGRAPHIC_GRID_DEFINITIONS[level - 1]!.resolutionDegrees;
    }

    /**
     * 解析级别样式：未配置的级别用默认。
     * 默认线宽（屏幕像素）：0 级 2px，1~9 级 1.5px（低层级瓦片被放大后仍清晰可见）。
     */
    private levelStyleFor(level: GeographicGridDisplayLevel): {
        width: number;
        color: Color;
    } {
        const custom = this._levelStyles[level];
        const defaultWidth = level === 0 ? 2 : 1.5;
        return {
            width: custom?.width ?? defaultWidth,
            color: custom?.color ? resolveColor(custom.color) : this._color
        };
    }

    /**
     * 绘制全局对齐的平行线（当前级别所有线都绘制，不抽稀、不跳过）。
     * horizontal=false 画经线（竖线），true 画纬线（横线，北在上）。
     * 线落在瓦片边界时以其为中心绘制：本瓦片画一半、相邻瓦片画另一半，
     * 拼合后连续无缺口。注意：恰好落在瓦片边界上的线，本瓦片与相邻瓦片
     * 都绘制（各画半宽），否则两侧 epsilon 排除会导致整条线缺失。
     */
    private drawAlignedLines(
        context: CanvasRenderingContext2D,
        from: number,
        to: number,
        step: number,
        max: number,
        horizontal: boolean,
    ): void {
        const span = to - from;
        const epsilon = step * 1e-6;
        // 首尾线向外扩半个 epsilon 容差：恰在瓦片边界上的线也绘制。
        const firstLine = Math.ceil((from - epsilon) / step) * step;
        const lastLine = Math.floor((to + epsilon) / step) * step;
        if (lastLine < firstLine) {
            return;
        }
        let line = firstLine;
        while (line <= lastLine) {
            const position = ((line - from) / span) * max;
            if (horizontal) {
                context.moveTo(0, max - position);
                context.lineTo(max, max - position);
            } else {
                context.moveTo(position, 0);
                context.lineTo(position, max);
            }
            line += step;
        }
    }

    /**
     * 查询指定瓦片层级将使用的九级级别：
     * 统一级别模式直接返回；'auto' 从细到粗找第一个
     * 「线间距像素 ≥ minLinePixels」的级别，全部过密时用最粗 1 级。
     */
    queryGridLevel(tileLevel: number): GeographicGridLevelInfo {
        const gridLevel = this.pickGridLevel(
            tileLevel,
            180 / Math.pow(2, tileLevel),
        );
        return {
            tileLevel,
            gridLevel,
            label:
                gridLevel === 0
                    ? GEOGRAPHIC_LEVEL0.label
                    : GEOGRAPHIC_GRID_DEFINITIONS[gridLevel - 1]!.label
        };
    }

    /**
     * 选择当前级别：统一级别模式直接返回；
     * 'auto' 从细到粗找第一个「线间距像素 ≥ minLinePixels」的级别；
     * 若最粗的 1 级仍过密，用 0 级（6°×4°）兑底（仅网格线，无编码）。
     */
    private pickGridLevel(
        tileLevel: number,
        lonSpanDegrees: number,
    ): GeographicGridDisplayLevel {
        if (this._maxLevel !== 'auto') {
            return this._maxLevel;
        }
        for (let level = 9 as GeographicGridLevel; level >= 1; level -= 1) {
            const step =
                GEOGRAPHIC_GRID_DEFINITIONS[level - 1]!.resolutionDegrees;
            const pixels = (step / lonSpanDegrees) * this.tileWidth;
            if (pixels >= this._minLinePixels) {
                return level;
            }
        }
        void tileLevel;
        return 0;
    }

    /** 瓦片 canvas 缓存超限时淘汰最旧（限制内存：512px canvas 约 1MB/个）。 */
    private trimCanvasCache(): void {
        const limit = 128;
        while (this._tileCanvasCache.size > limit) {
            const oldest = this._tileCanvasCache.keys().next().value;
            if (oldest === undefined) break;
            this._tileCanvasCache.delete(oldest);
        }
    }

    /**
     * 重算最大瓦片层级：只保证瓦片跨度 ≥ 当前级步长（每瓦片至少 1 条
     * 当前级线，防完全空白瓦片）。限制过紧会导致瓦片放大显示、
     * 相邻瓦片线宽不一致（大面积断裂）；其余交给 LOD 自然选择。
     * 过细级别算出的层级过大时保持不限制（undefined）。
     */
    private updateMaximumLevel(): void {
        const level = this.activeGridLevel;
        const step = this.levelStepDegrees(level, true);
        if (step <= 0) {
            this._maximumLevel = undefined;
            return;
        }
        const maxLevel = Math.floor(Math.log2(180 / step));
        this._maximumLevel =
            maxLevel >= 0 && maxLevel <= 22 ? maxLevel : undefined;
    }
}
