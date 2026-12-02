/**
 * 自动站图层：自动气象站（AWS）点位数据的多级细节标注。
 *
 * 要素值（如降雨 PRE_1h）只是其中一个属性，通过 legend / valueField 配置。
 *
 * - 过远：全部隐藏；
 * - 远景：带数值的圆角标签（背景按图例分级）；
 * - 中景：圆角标签 + 下方站点名；
 * - 近景：黑色描边的彩色圆点 + 右侧「数值 / 站点名」两行文字。
 *
 * 各级样式挂在同一站点的多个实体上，通过 Cesium 的 DistanceDisplayCondition
 * 依据相机到点位的距离自动切换。
 */
import {
    Cartesian2,
    Cartesian3,
    Color,
    DistanceDisplayCondition,
    Entity,
    HorizontalOrigin,
    LabelStyle,
    VerticalOrigin,
    Viewer
} from 'cesium';
import type {
    AutoStationLayerOptions,
    AutoStationLayerStyleOptions,
    AutoStationLegend,
    AutoStationPoint,
    AutoStationTextStyle
} from './types';
import { parseAutoStationResponse } from './parse';
import type { AutoStationApiResponse, AutoStationParseOptions } from './parse';

const FAR_PREFIX = 'wmcs-auto-station-far-';
const NEAR_POINT_PREFIX = 'wmcs-auto-station-near-';
const NEAR_NAME_PREFIX = 'wmcs-auto-station-name-';

/** 默认要素图例：1 / 10 / 25 / 50 / 100 mm 五级（降雨）。 */
const DEFAULT_LEGEND: AutoStationLegend = {
    value: [1, 10, 25, 50, 100],
    colors: ['#b6f7a5', '#6bd76a', '#39ba39', '#64b6ff', '#0000fe']
};

const DEFAULT_SWITCH_DISTANCE = 25_000;
const DEFAULT_NAME_DISTANCE = 90_000;
const DEFAULT_MAX_DISTANCE = 540_000;
const TEXT_DARK = '#111827';
const LABEL_FILL = '#ffffff';
const LABEL_OUTLINE = '#1f2937';
const LABEL_OUTLINE_WIDTH = 2;
const PILL_WIDTH = 58;
const PILL_HEIGHT = 26;
const POINT_PIXEL_SIZE = 10;
const FONT_FAMILY = 'sans-serif';

interface Entry {
    id: string;
    point: AutoStationPoint;
    farEntity: Entity;
    nearPointEntity: Entity;
    nearNameEntity?: Entity;
}

/** 数值格式化：保留两位小数并去掉无意义的末尾 0。 */
function formatNumber(value: number): string {
    if (!Number.isFinite(value)) return '';
    return String(Number(value.toFixed(2)));
}

function normalizeLegend(legend: AutoStationLegend): AutoStationLegend {
    const value = legend.value.map(Number);
    const colors = legend.colors.slice();
    if (!value.length || !colors.length) {
        throw new TypeError('[AutoStationLayer] legend.value 与 legend.colors 均不能为空。');
    }
    if (value.length !== colors.length) {
        throw new TypeError('[AutoStationLayer] legend.value 与 legend.colors 长度必须一致。');
    }
    return { value, colors };
}

/** 根据分级阈值取色：value < thresholds[i] 使用 colors[i]，否则使用末档颜色。 */
function pickColor(value: number, legend: AutoStationLegend): Color {
    const colors = legend.colors;
    const last = colors[colors.length - 1];
    for (let i = 0; i < legend.value.length; i += 1) {
        const threshold = legend.value[i];
        if (threshold !== undefined && value < threshold) return resolveColor(colors[i] ?? last ?? '');
    }
    return resolveColor(last ?? '');
}

function resolveColor(css: string): Color {
    const cached = colorCache.get(css);
    if (cached) return cached;
    const color = Color.fromCssColorString(css);
    if (!color) throw new TypeError(`[AutoStationLayer] 无效的颜色值："${css}"。`);
    colorCache.set(css, color);
    return color;
}

const colorCache = new Map<string, Color>();

/** 依据背景色亮度选择黑/白文字，保证标签可读性。 */
function textColorFor(css: string): string {
    const color = Color.fromCssColorString(css);
    if (!color) return TEXT_DARK;
    const luminance = 0.299 * color.red + 0.587 * color.green + 0.114 * color.blue;
    return luminance > 0.55 ? TEXT_DARK : '#ffffff';
}

function clamp01(value: number): number {
    return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1));
}

/** 解析颜色并按透明度生成新的 Color（带缓存）。 */
function resolveColorWithAlpha(css: string, opacity: number): Color {
    const alpha = clamp01(opacity);
    if (alpha >= 1) return resolveColor(css);
    const key = `${css}|${alpha}`;
    const cached = colorCache.get(key);
    if (cached) return cached;
    const color = resolveColor(css).withAlpha(alpha);
    colorCache.set(key, color);
    return color;
}

/** 生成带透明度的 CSS 颜色字符串（用于 canvas 绘制）。 */
function cssWithAlpha(css: string, opacity: number): string {
    const alpha = clamp01(opacity);
    if (alpha >= 1) return css;
    const color = Color.fromCssColorString(css);
    if (!color) return css;
    return `rgba(${Math.round(color.red * 255)}, ${Math.round(color.green * 255)}, ${Math.round(color.blue * 255)}, ${alpha})`;
}

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
}

const pillCache = new Map<string, HTMLCanvasElement>();

function renderPill(valueText: string, fillCss: string, fontSize: number, fontWeight: number | string, textColor?: string): HTMLCanvasElement {
    const color = textColor ?? textColorFor(fillCss);
    const key = `${valueText}|${fillCss}|${fontSize}|${fontWeight}|${color}`;
    const cached = pillCache.get(key);
    if (cached) return cached;

    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(PILL_WIDTH * dpr);
    canvas.height = Math.round(PILL_HEIGHT * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    ctx.scale(dpr, dpr);

    roundedRectPath(ctx, 0.5, 0.5, PILL_WIDTH - 1, PILL_HEIGHT - 1, PILL_HEIGHT / 2);
    ctx.fillStyle = fillCss;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.38)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = `${fontWeight} ${fontSize}px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(valueText, PILL_WIDTH / 2, PILL_HEIGHT / 2 + 0.5);

    pillCache.set(key, canvas);
    return canvas;
}

function copyPoint(point: AutoStationPoint): AutoStationPoint {
    return { ...point };
}

function buildFont(size: number, weight: number | string): string {
    return `${weight} ${size}px ${FONT_FAMILY}`;
}

/** 单个文字的运行时样式状态。 */
interface TextStyleState {
    fontSize: number;
    fontWeight: number | string;
    color?: string;
    colorOpacity: number;
    outlineColor?: string;
    outlineOpacity: number;
    outlineWidth: number;
}

/**
 * 自动站图层管理类，支持批量设置站点、更换图例、调整多级距离与文字样式。
 */
export class AutoStationLayer {
    private readonly viewer: Viewer;
    private readonly entries = new Map<string, Entry>();
    private legend: AutoStationLegend;
    private switchDistance: number;
    private nameDistance: number;
    private maxDistance: number;
    private visible: boolean;
    private formatValue: (value: number) => string;

    private pillFontSize = 13;
    private pillFontWeight: number | string = 'bold';
    private pillColor?: string;
    private pillColorOpacity = 1;
    private farName: TextStyleState = { fontSize: 12, fontWeight: 'normal', color: LABEL_FILL, colorOpacity: 1, outlineColor: LABEL_OUTLINE, outlineOpacity: 1, outlineWidth: LABEL_OUTLINE_WIDTH };
    private nearValue: TextStyleState = { fontSize: 14, fontWeight: 'bold', color: LABEL_FILL, colorOpacity: 1, outlineColor: LABEL_OUTLINE, outlineOpacity: 1, outlineWidth: LABEL_OUTLINE_WIDTH };
    private nearName: TextStyleState = { fontSize: 12, fontWeight: 'normal', color: LABEL_FILL, colorOpacity: 1, outlineColor: LABEL_OUTLINE, outlineOpacity: 1, outlineWidth: LABEL_OUTLINE_WIDTH };

    private autoIndex = 0;
    private destroyed = false;

    constructor(viewer: Viewer, options: AutoStationLayerOptions = {}) {
        if (!viewer || viewer.isDestroyed()) {
            throw new TypeError('[AutoStationLayer] viewer 必须是有效的 Cesium Viewer。');
        }
        this.viewer = viewer;
        this.legend = normalizeLegend(options.legend ?? DEFAULT_LEGEND);
        this.switchDistance = options.switchDistance ?? DEFAULT_SWITCH_DISTANCE;
        this.nameDistance = options.nameDistance ?? DEFAULT_NAME_DISTANCE;
        this.maxDistance = options.maxDistance ?? DEFAULT_MAX_DISTANCE;
        this.normalizeDistances();
        this.visible = options.visible ?? true;
        this.formatValue = options.formatValue ?? formatNumber;
        this.applyStyle(options);
        if (options.points?.length) this.setPoints(options.points);
    }

    get pointCount(): number {
        return this.entries.size;
    }

    get show(): boolean {
        return this.visible;
    }

    set show(value: boolean) {
        this.setVisible(value);
    }

    /** 全量替换站点数据。 */
    setPoints(points: AutoStationPoint[]): this {
        this.assertAlive();
        this.clearEntries();
        for (const point of points) this.addPoint(point);
        this.viewer.scene.requestRender();
        return this;
    }

    /** 解析接口响应并按外部传入的数值过滤参数加载点位。 */
    setData(response: AutoStationApiResponse, options?: AutoStationParseOptions): this {
        this.assertAlive();
        return this.setPoints(parseAutoStationResponse(response, options));
    }

    addPoint(point: AutoStationPoint): string {
        this.assertAlive();
        if (!Number.isFinite(point.longitude) || !Number.isFinite(point.latitude)) {
            throw new RangeError('[AutoStationLayer] longitude 与 latitude 必须是有效数字。');
        }
        if (!Number.isFinite(point.value)) {
            throw new RangeError('[AutoStationLayer] value 必须是有效数字。');
        }
        const id = `auto-station-${this.autoIndex++}`;
        const copied = copyPoint(point);
        this.removeEntry(id);
        this.entries.set(id, {
            id,
            point: copied,
            farEntity: this.createFarEntity(id, copied),
            nearPointEntity: this.createNearPointEntity(id, copied),
            nearNameEntity: this.createNearNameEntity(id, copied)
        });
        return id;
    }

    removePoint(id: string): boolean {
        this.assertAlive();
        const removed = this.removeEntry(id);
        if (removed) this.viewer.scene.requestRender();
        return removed;
    }

    clear(): this {
        this.assertAlive();
        this.clearEntries();
        this.viewer.scene.requestRender();
        return this;
    }

    /** 更换要素图例，所有站点按新图例重新着色。 */
    setLegend(legend: AutoStationLegend): this {
        this.assertAlive();
        this.legend = normalizeLegend(legend);
        this.rebuild();
        return this;
    }

    /** 设置点样式（近景）切换距离（米），按新距离重建实体。 */
    setSwitchDistance(distance: number): this {
        this.assertAlive();
        this.switchDistance = Math.max(1, distance);
        this.normalizeDistances();
        this.rebuild();
        return this;
    }

    /** 设置远景站名显示距离（米）：小于该距离时圆角标签下方才显示站名。 */
    setNameDistance(distance: number): this {
        this.assertAlive();
        this.nameDistance = Math.max(this.switchDistance + 1, distance);
        this.normalizeDistances();
        this.rebuild();
        return this;
    }

    /** 设置全部隐藏的最大距离（米）：超过该距离什么都不显示。 */
    setMaxDistance(distance: number): this {
        this.assertAlive();
        this.maxDistance = Math.max(this.nameDistance + 1, distance);
        this.normalizeDistances();
        this.rebuild();
        return this;
    }

    /** 运行时更新圆角标签、远景站名与近景文字样式。 */
    setStyle(style: AutoStationLayerStyleOptions): this {
        this.assertAlive();
        this.applyStyle(style);
        this.rebuild();
        return this;
    }

    setVisible(visible: boolean): this {
        this.assertAlive();
        this.visible = Boolean(visible);
        for (const entry of this.entries.values()) {
            entry.farEntity.show = this.visible;
            entry.nearPointEntity.show = this.visible;
            if (entry.nearNameEntity) entry.nearNameEntity.show = this.visible;
        }
        this.viewer.scene.requestRender();
        return this;
    }

    hide(): this {
        return this.setVisible(false);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.clearEntries();
        this.destroyed = true;
    }

    private rebuild(): void {
        const points = Array.from(this.entries.values()).map((entry) => entry.point);
        this.clearEntries();
        for (const point of points) this.addPoint(point);
        this.viewer.scene.requestRender();
    }

    /** 保证 switchDistance < nameDistance < maxDistance。 */
    private normalizeDistances(): void {
        this.switchDistance = Math.max(1, this.switchDistance);
        this.nameDistance = Math.max(this.switchDistance + 1, this.nameDistance);
        this.maxDistance = Math.max(this.nameDistance + 1, this.maxDistance);
    }

    private applyStyle(style: AutoStationLayerStyleOptions): void {
        if (style.pillText) {
            this.pillFontSize = style.pillText.fontSize ?? 13;
            this.pillFontWeight = style.pillText.fontWeight ?? 'bold';
            this.pillColor = style.pillText.color;
            this.pillColorOpacity = style.pillText.colorOpacity ?? 1;
        }
        if (style.farName) this.farName = this.normalizeTextStyle(style.farName, 12, 'normal', LABEL_FILL, LABEL_OUTLINE, LABEL_OUTLINE_WIDTH);
        if (style.nearValue) this.nearValue = this.normalizeTextStyle(style.nearValue, 14, 'bold', LABEL_FILL, LABEL_OUTLINE, LABEL_OUTLINE_WIDTH);
        if (style.nearName) this.nearName = this.normalizeTextStyle(style.nearName, 12, 'normal', LABEL_FILL, LABEL_OUTLINE, LABEL_OUTLINE_WIDTH);
    }

    private normalizeTextStyle(style: AutoStationTextStyle, fontSize: number, fontWeight: number | string, color: string, outlineColor: string, outlineWidth: number): TextStyleState {
        return {
            fontSize: style.fontSize ?? fontSize,
            fontWeight: style.fontWeight ?? fontWeight,
            color: style.color ?? color,
            colorOpacity: style.colorOpacity ?? 1,
            outlineColor: style.outlineColor ?? outlineColor,
            outlineOpacity: style.outlineOpacity ?? 1,
            outlineWidth: Math.max(0, style.outlineWidth ?? outlineWidth)
        };
    }

    private createFarEntity(id: string, point: AutoStationPoint): Entity {
        const color = pickColor(point.value, this.legend);
        const fillCss = color.toCssColorString();
        const pillTextCss = cssWithAlpha(this.pillColor ?? textColorFor(fillCss), this.pillColorOpacity);
        const options: Entity.ConstructorOptions = {
            id: `${FAR_PREFIX}${id}`,
            show: this.visible,
            position: Cartesian3.fromDegrees(point.longitude, point.latitude),
            billboard: {
                image: renderPill(this.formatValue(point.value), fillCss, this.pillFontSize, this.pillFontWeight, pillTextCss),
                width: PILL_WIDTH,
                height: PILL_HEIGHT,
                verticalOrigin: VerticalOrigin.CENTER,
                distanceDisplayCondition: new DistanceDisplayCondition(this.switchDistance, this.maxDistance),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        };
        if (point.name) {
            options.label = this.buildLabelOptions(
                point.name,
                buildFont(this.farName.fontSize, this.farName.fontWeight),
                this.farName.color,
                this.farName.colorOpacity,
                this.farName.outlineColor,
                this.farName.outlineOpacity,
                this.farName.outlineWidth,
                new Cartesian2(0, PILL_HEIGHT / 2 + 10),
                HorizontalOrigin.CENTER,
                new DistanceDisplayCondition(this.switchDistance, this.nameDistance)
            );
        }
        return this.viewer.entities.add(options);
    }

    private createNearPointEntity(id: string, point: AutoStationPoint): Entity {
        const color = pickColor(point.value, this.legend);
        return this.viewer.entities.add({
            id: `${NEAR_POINT_PREFIX}${id}`,
            show: this.visible,
            position: Cartesian3.fromDegrees(point.longitude, point.latitude),
            point: {
                pixelSize: POINT_PIXEL_SIZE,
                color,
                outlineColor: Color.BLACK,
                outlineWidth: 1,
                distanceDisplayCondition: new DistanceDisplayCondition(0, this.switchDistance),
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            },
            label: this.buildLabelOptions(
                this.formatValue(point.value),
                buildFont(this.nearValue.fontSize, this.nearValue.fontWeight),
                this.nearValue.color,
                this.nearValue.colorOpacity,
                this.nearValue.outlineColor,
                this.nearValue.outlineOpacity,
                this.nearValue.outlineWidth,
                new Cartesian2(POINT_PIXEL_SIZE / 2 + 4, point.name ? -6 : 0),
                HorizontalOrigin.LEFT,
                new DistanceDisplayCondition(0, this.switchDistance)
            )
        });
    }

    private createNearNameEntity(id: string, point: AutoStationPoint): Entity | undefined {
        if (!point.name) return undefined;
        return this.viewer.entities.add({
            id: `${NEAR_NAME_PREFIX}${id}`,
            show: this.visible,
            position: Cartesian3.fromDegrees(point.longitude, point.latitude),
            label: this.buildLabelOptions(
                point.name,
                buildFont(this.nearName.fontSize, this.nearName.fontWeight),
                this.nearName.color,
                this.nearName.colorOpacity,
                this.nearName.outlineColor,
                this.nearName.outlineOpacity,
                this.nearName.outlineWidth,
                new Cartesian2(POINT_PIXEL_SIZE / 2 + 4, 10),
                HorizontalOrigin.LEFT,
                new DistanceDisplayCondition(0, this.switchDistance)
            )
        });
    }

    private buildLabelOptions(
        text: string,
        font: string,
        colorCss: string | undefined,
        colorOpacity: number,
        outlineCss: string | undefined,
        outlineOpacity: number,
        outlineWidth: number,
        pixelOffset: Cartesian2,
        horizontalOrigin: HorizontalOrigin,
        distanceDisplayCondition: DistanceDisplayCondition
    ): import('cesium').LabelGraphics.ConstructorOptions {
        const hasOutline = outlineWidth > 0 && Boolean(outlineCss);
        return {
            text,
            font,
            fillColor: resolveColorWithAlpha(colorCss ?? LABEL_FILL, colorOpacity),
            outlineColor: hasOutline ? resolveColorWithAlpha(outlineCss ?? LABEL_OUTLINE, outlineOpacity) : undefined,
            outlineWidth: hasOutline ? outlineWidth : undefined,
            style: hasOutline ? LabelStyle.FILL_AND_OUTLINE : LabelStyle.FILL,
            horizontalOrigin,
            verticalOrigin: VerticalOrigin.CENTER,
            pixelOffset,
            distanceDisplayCondition,
            disableDepthTestDistance: Number.POSITIVE_INFINITY
        };
    }

    private removeEntry(id: string): boolean {
        const entry = this.entries.get(id);
        if (!entry) return false;
        this.entries.delete(id);
        if (!this.viewer.isDestroyed()) {
            this.viewer.entities.remove(entry.farEntity);
            this.viewer.entities.remove(entry.nearPointEntity);
            if (entry.nearNameEntity) this.viewer.entities.remove(entry.nearNameEntity);
        }
        return true;
    }

    private clearEntries(): void {
        for (const id of Array.from(this.entries.keys())) this.removeEntry(id);
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[AutoStationLayer] 图层已销毁。');
    }
}
