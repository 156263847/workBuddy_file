/**
 * 区域图层（region）。
 *
 * 数据驱动的多边形绘制：每个区域由外环（及可选洞）构成，
 * 面填充、边界线与中心名称独立渲染，样式可实时更新。
 * 面与边界线使用 Entity 渲染，适合行政区划、作业区域等中等数量多边形场景；
 * 支持多环洞、贴地绘制、全局与单区域样式覆盖。
 */
import {
    ArcType,
    Cartesian2,
    Cartesian3,
    Color,
    ColorMaterialProperty,
    ConstantProperty,
    DistanceDisplayCondition,
    Entity,
    HeightReference,
    LabelStyle,
    PolygonHierarchy,
    Rectangle,
    Viewer
} from 'cesium';
import { geoJsonToRegions, type RegionGeoJsonFeatureCollection, type RegionGeoJsonOptions } from './region-geojson';

/** 经纬度点。 */
export interface RegionPoint {
    longitude: number;
    latitude: number;
}

/** 名称标签的像素偏移。 */
export interface RegionLabelOffset {
    x: number;
    y: number;
}

/** 区域样式（可被单区域覆盖）。 */
export interface RegionPolygonStyle {
    /** 填充颜色，支持 CSS 色值或 Cesium Color，默认 #92abce。 */
    fillColor?: string | Color;
    /** 填充透明度，取值 0 到 1，默认 0.25。 */
    fillOpacity?: number;
    /** 边界线颜色，支持 CSS 色值或 Cesium Color，默认 #92abce。 */
    lineColor?: string | Color;
    /** 边界线透明度，取值 0 到 1，默认 1。 */
    lineOpacity?: number;
    /** 边界线宽度，单位：像素，默认 3。 */
    lineWidth?: number;
    /** 名称颜色，支持 CSS 色值或 Cesium Color，默认 #ffffff。 */
    labelColor?: string | Color;
    /** 名称透明度，取值 0 到 1，默认 1。 */
    labelOpacity?: number;
    /** 名称字号，单位：像素，默认 16。 */
    labelFontSize?: number;
    /** 名称字体族，默认 sans-serif。 */
    labelFontFamily?: string;
    /** 名称描边颜色，默认 #102a3b。 */
    labelOutlineColor?: string | Color;
    /** 名称描边透明度，取值 0 到 1，默认 0.9。 */
    labelOutlineOpacity?: number;
    /** 名称描边宽度，单位：像素，默认 3。 */
    labelOutlineWidth?: number;
    /** 是否显示名称背景，默认 false。 */
    labelShowBackground?: boolean;
    /** 名称背景颜色，默认 #061923。 */
    labelBackgroundColor?: string | Color;
    /** 名称背景透明度，取值 0 到 1，默认 0.55。 */
    labelBackgroundOpacity?: number;
    /** 名称相对中心点的像素偏移，默认 { x: 0, y: 0 }。 */
    labelOffset?: RegionLabelOffset;
    /** 名称开始显示的相机距离，单位：米，默认 0。 */
    labelMinDistance?: number;
    /** 名称停止显示的相机距离，单位：米，默认正无穷。 */
    labelMaxDistance?: number;
}

/** 单个区域多边形数据。 */
export interface RegionPolygon extends RegionPolygonStyle {
    /** 唯一标识；重复 id 的 addRegion 会替换旧区域。 */
    id?: string;
    /** 外环坐标（自动闭合，至少 3 个点）。 */
    positions: RegionPoint[];
    /** 可选洞环（每个洞自动闭合）。 */
    holes?: RegionPoint[][];
    /** 区域名称；未设置时尝试读取 properties.name。 */
    name?: string;
    /** 名称显示位置；未设置时自动计算外环中心。 */
    center?: RegionPoint;
    /** 业务属性，随实体保存。 */
    properties?: Record<string, unknown>;
}

export interface RegionLayerOptions extends RegionPolygonStyle {
    /** 边界是否贴地（贴合地形），默认 false（贴椭球面）。 */
    clampToGround?: boolean;
    /** 初始整体显隐状态，默认 true。 */
    show?: boolean;
    /** 初始填充（面）显隐状态，默认 true。 */
    showFill?: boolean;
    /** 初始边界线显隐状态，默认 true。 */
    showOutline?: boolean;
    /** 初始名称显隐状态，默认 true。 */
    showLabel?: boolean;
}

// 默认填充与边界样式。
const DEFAULT_FILL_COLOR = '#92abce';
const DEFAULT_FILL_OPACITY = 0.25;
const DEFAULT_LINE_COLOR = '#92abce';
const DEFAULT_LINE_OPACITY = 1;
const DEFAULT_LINE_WIDTH = 3;
const DEFAULT_LABEL_COLOR = '#ffffff';
const DEFAULT_LABEL_OPACITY = 1;
const DEFAULT_LABEL_FONT_SIZE = 16;
const DEFAULT_LABEL_FONT_FAMILY = 'sans-serif';
const DEFAULT_LABEL_OUTLINE_COLOR = '#102a3b';
const DEFAULT_LABEL_OUTLINE_OPACITY = 0.9;
const DEFAULT_LABEL_OUTLINE_WIDTH = 3;
const DEFAULT_LABEL_BACKGROUND_COLOR = '#061923';
const DEFAULT_LABEL_BACKGROUND_OPACITY = 0.55;
// 实体 id 前缀，避免与其他业务实体冲突。
const ENTITY_PREFIX = 'wmcs-region-';
let layerIndex = 0;

interface RegionEntry {
    id: string;
    data: RegionPolygon;
    polygon?: Entity;
    outlines: Entity[];
    label?: Entity;
}

interface ResolvedRegionStyle {
    fillColor: Color;
    fillOpacity: number;
    lineColor: Color;
    lineOpacity: number;
    lineWidth: number;
    labelColor: Color;
    labelOpacity: number;
    labelFontSize: number;
    labelFontFamily: string;
    labelOutlineColor: Color;
    labelOutlineOpacity: number;
    labelOutlineWidth: number;
    labelShowBackground: boolean;
    labelBackgroundColor: Color;
    labelBackgroundOpacity: number;
    labelOffset: RegionLabelOffset;
    labelMinDistance: number;
    labelMaxDistance: number;
}

/** 解析颜色为 Cesium Color，非法 CSS 色值时抛出 TypeError。 */
function resolveRegionColor(value: string | Color, fallback: Color): Color {
    if (typeof value !== 'string') return Color.clone(value);
    const parsed = Color.fromCssColorString(value) as Color | undefined;
    if (!parsed) {
        throw new TypeError(`[RegionLayer] Invalid color: "${value}".`);
    }
    return parsed;
}

/** 夹取透明度到 0~1。 */
function clampOpacity(opacity: number): number {
    return Math.min(Math.max(opacity, 0), 1);
}

function nonNegative(value: number, fallback: number): number {
    return Number.isFinite(value) ? Math.max(0, value) : fallback;
}

function positive(value: number, fallback: number): number {
    return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** 合并单区域样式与全局样式，返回最终渲染参数。 */
function computeEntryStyle(data: RegionPolygon, globals: ResolvedRegionStyle): ResolvedRegionStyle {
    const fillColor = resolveRegionColor(data.fillColor ?? globals.fillColor, Color.WHITE);
    const fillOpacity = clampOpacity(data.fillOpacity ?? globals.fillOpacity);
    const lineColor = resolveRegionColor(data.lineColor ?? globals.lineColor, Color.WHITE);
    const lineOpacity = clampOpacity(data.lineOpacity ?? globals.lineOpacity);
    const lineWidth = positive(data.lineWidth ?? globals.lineWidth, globals.lineWidth);
    const labelColor = resolveRegionColor(data.labelColor ?? globals.labelColor, Color.WHITE);
    const labelOpacity = clampOpacity(data.labelOpacity ?? globals.labelOpacity);
    const labelFontSize = positive(data.labelFontSize ?? globals.labelFontSize, globals.labelFontSize);
    const labelFontFamily = data.labelFontFamily ?? globals.labelFontFamily;
    const labelOutlineColor = resolveRegionColor(data.labelOutlineColor ?? globals.labelOutlineColor, Color.BLACK);
    const labelOutlineOpacity = clampOpacity(data.labelOutlineOpacity ?? globals.labelOutlineOpacity);
    const labelOutlineWidth = nonNegative(
        data.labelOutlineWidth ?? globals.labelOutlineWidth,
        globals.labelOutlineWidth
    );
    const labelShowBackground = data.labelShowBackground ?? globals.labelShowBackground;
    const labelBackgroundColor = resolveRegionColor(
        data.labelBackgroundColor ?? globals.labelBackgroundColor,
        Color.BLACK
    );
    const labelBackgroundOpacity = clampOpacity(data.labelBackgroundOpacity ?? globals.labelBackgroundOpacity);
    const labelOffset = { ...(data.labelOffset ?? globals.labelOffset) };
    const labelMinDistance = nonNegative(data.labelMinDistance ?? globals.labelMinDistance, globals.labelMinDistance);
    const requestedMaxDistance = positive(data.labelMaxDistance ?? globals.labelMaxDistance, globals.labelMaxDistance);
    const labelMaxDistance = Math.max(labelMinDistance, requestedMaxDistance);
    return {
        fillColor,
        fillOpacity,
        lineColor,
        lineOpacity,
        lineWidth,
        labelColor,
        labelOpacity,
        labelFontSize,
        labelFontFamily,
        labelOutlineColor,
        labelOutlineOpacity,
        labelOutlineWidth,
        labelShowBackground,
        labelBackgroundColor,
        labelBackgroundOpacity,
        labelOffset,
        labelMinDistance,
        labelMaxDistance
    };
}

/**
 * 区域图层：绘制多边形面、边界线与中心名称。
 *
 * 通过 setRegions / addRegion 添加数据；setStyle 实时更新全局样式
 * （颜色与透明度），单区域可用自己的样式字段覆盖；setShow 控制整体显隐，
 * setFillShow / setOutlineShow / setLabelShow 分别控制面、线与名称显隐；
 * flyTo 定位到全部区域包围盒。图层由业务方通过
 * new RegionLayer(viewer) 或 map.createRegionLayer() 创建，随 Viewer 一起销毁。
 */
export class RegionLayer {
    private readonly viewer: Viewer;
    private readonly entityPrefix = `${ENTITY_PREFIX}${layerIndex++}-`;
    private readonly entries = new Map<string, RegionEntry>();
    private fillColor: Color;
    private fillOpacity: number;
    private lineColor: Color;
    private lineOpacity: number;
    private lineWidth: number;
    private labelColor: Color;
    private labelOpacity: number;
    private labelFontSize: number;
    private labelFontFamily: string;
    private labelOutlineColor: Color;
    private labelOutlineOpacity: number;
    private labelOutlineWidth: number;
    private labelShowBackground: boolean;
    private labelBackgroundColor: Color;
    private labelBackgroundOpacity: number;
    private labelOffset: RegionLabelOffset;
    private labelMinDistance: number;
    private labelMaxDistance: number;
    private clampToGround: boolean;
    private visible: boolean;
    private fillVisible: boolean;
    private outlineVisible: boolean;
    private labelVisible: boolean;
    private autoIndex = 0;
    private _destroyed = false;

    constructor(viewer: Viewer, options: RegionLayerOptions = {}) {
        this.viewer = viewer;
        this.fillColor = resolveRegionColor(options.fillColor ?? DEFAULT_FILL_COLOR, Color.WHITE);
        this.fillOpacity = clampOpacity(options.fillOpacity ?? DEFAULT_FILL_OPACITY);
        this.lineColor = resolveRegionColor(options.lineColor ?? DEFAULT_LINE_COLOR, Color.WHITE);
        this.lineOpacity = clampOpacity(options.lineOpacity ?? DEFAULT_LINE_OPACITY);
        this.lineWidth = positive(options.lineWidth ?? DEFAULT_LINE_WIDTH, DEFAULT_LINE_WIDTH);
        this.labelColor = resolveRegionColor(options.labelColor ?? DEFAULT_LABEL_COLOR, Color.WHITE);
        this.labelOpacity = clampOpacity(options.labelOpacity ?? DEFAULT_LABEL_OPACITY);
        this.labelFontSize = positive(options.labelFontSize ?? DEFAULT_LABEL_FONT_SIZE, DEFAULT_LABEL_FONT_SIZE);
        this.labelFontFamily = options.labelFontFamily ?? DEFAULT_LABEL_FONT_FAMILY;
        this.labelOutlineColor = resolveRegionColor(
            options.labelOutlineColor ?? DEFAULT_LABEL_OUTLINE_COLOR,
            Color.BLACK
        );
        this.labelOutlineOpacity = clampOpacity(options.labelOutlineOpacity ?? DEFAULT_LABEL_OUTLINE_OPACITY);
        this.labelOutlineWidth = nonNegative(
            options.labelOutlineWidth ?? DEFAULT_LABEL_OUTLINE_WIDTH,
            DEFAULT_LABEL_OUTLINE_WIDTH
        );
        this.labelShowBackground = options.labelShowBackground ?? false;
        this.labelBackgroundColor = resolveRegionColor(
            options.labelBackgroundColor ?? DEFAULT_LABEL_BACKGROUND_COLOR,
            Color.BLACK
        );
        this.labelBackgroundOpacity = clampOpacity(options.labelBackgroundOpacity ?? DEFAULT_LABEL_BACKGROUND_OPACITY);
        this.labelOffset = { ...(options.labelOffset ?? { x: 0, y: 0 }) };
        this.labelMinDistance = nonNegative(options.labelMinDistance ?? 0, 0);
        this.labelMaxDistance = positive(
            options.labelMaxDistance ?? Number.POSITIVE_INFINITY,
            Number.POSITIVE_INFINITY
        );
        this.clampToGround = options.clampToGround ?? false;
        this.visible = options.show ?? true;
        this.fillVisible = options.showFill ?? true;
        this.outlineVisible = options.showOutline ?? true;
        this.labelVisible = options.showLabel ?? true;
    }

    /** 图层是否已销毁。 */
    get destroyed(): boolean {
        return this._destroyed;
    }

    /** 当前区域数量。 */
    get regionCount(): number {
        return this.entries.size;
    }

    /** 全量替换区域数据（先清除已有区域）。 */
    setRegions(regions: RegionPolygon[]): void {
        this.assertAlive();
        this.clear();
        for (const region of regions) this.addRegion(region);
    }

    /** 将 Polygon / MultiPolygon GeoJSON 全量转换并显示。 */
    setGeoJSON(data: RegionGeoJsonFeatureCollection, options: RegionGeoJsonOptions = {}): void {
        this.setRegions(geoJsonToRegions(data, options));
    }

    /** 添加或替换（同 id）一个区域。 */
    addRegion(region: RegionPolygon): void {
        this.assertAlive();
        if (!region.positions || region.positions.length < 3) {
            throw new RangeError('[RegionLayer] Region positions require at least 3 points.');
        }
        const id = region.id ?? `region-${this.autoIndex++}`;
        this.removeRegionEntry(id);
        this.entries.set(id, this.createEntry(id, region));
    }

    /** 移除指定 id 的区域，返回是否移除成功。 */
    removeRegion(id: string): boolean {
        this.assertAlive();
        return this.removeRegionEntry(id);
    }

    /** 清除全部区域。 */
    clear(): void {
        this.assertAlive();
        for (const id of Array.from(this.entries.keys())) {
            this.removeRegionEntry(id);
        }
    }

    /** 实时更新全局样式（颜色与透明度），已有区域立即生效。 */
    setStyle(style: RegionPolygonStyle): void {
        this.assertAlive();
        if (style.fillColor !== undefined) this.fillColor = resolveRegionColor(style.fillColor, this.fillColor);
        if (style.fillOpacity !== undefined) this.fillOpacity = clampOpacity(style.fillOpacity);
        if (style.lineColor !== undefined) this.lineColor = resolveRegionColor(style.lineColor, this.lineColor);
        if (style.lineOpacity !== undefined) this.lineOpacity = clampOpacity(style.lineOpacity);
        if (style.lineWidth !== undefined) this.lineWidth = positive(style.lineWidth, this.lineWidth);
        if (style.labelColor !== undefined) this.labelColor = resolveRegionColor(style.labelColor, this.labelColor);
        if (style.labelOpacity !== undefined) this.labelOpacity = clampOpacity(style.labelOpacity);
        if (style.labelFontSize !== undefined) this.labelFontSize = positive(style.labelFontSize, this.labelFontSize);
        if (style.labelFontFamily !== undefined) this.labelFontFamily = style.labelFontFamily;
        if (style.labelOutlineColor !== undefined)
            this.labelOutlineColor = resolveRegionColor(style.labelOutlineColor, this.labelOutlineColor);
        if (style.labelOutlineOpacity !== undefined) this.labelOutlineOpacity = clampOpacity(style.labelOutlineOpacity);
        if (style.labelOutlineWidth !== undefined)
            this.labelOutlineWidth = nonNegative(style.labelOutlineWidth, this.labelOutlineWidth);
        if (style.labelShowBackground !== undefined) this.labelShowBackground = style.labelShowBackground;
        if (style.labelBackgroundColor !== undefined)
            this.labelBackgroundColor = resolveRegionColor(style.labelBackgroundColor, this.labelBackgroundColor);
        if (style.labelBackgroundOpacity !== undefined)
            this.labelBackgroundOpacity = clampOpacity(style.labelBackgroundOpacity);
        if (style.labelOffset !== undefined) this.labelOffset = { ...style.labelOffset };
        if (style.labelMinDistance !== undefined)
            this.labelMinDistance = nonNegative(style.labelMinDistance, this.labelMinDistance);
        if (style.labelMaxDistance !== undefined)
            this.labelMaxDistance = positive(style.labelMaxDistance, this.labelMaxDistance);
        for (const entry of this.entries.values()) this.applyEntryStyle(entry);
        this.viewer.scene.requestRender();
    }

    /** 设置图层整体显隐。 */
    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        this.applyEntryVisibility();
        this.viewer.scene.requestRender();
    }

    /** 单独设置填充（面）显隐；受整体 show 约束。 */
    setFillShow(show: boolean): void {
        this.assertAlive();
        this.fillVisible = show;
        this.applyFillVisibility();
        this.viewer.scene.requestRender();
    }

    /** 单独设置边界线显隐；受整体 show 约束。 */
    setOutlineShow(show: boolean): void {
        this.assertAlive();
        this.outlineVisible = show;
        this.applyOutlineVisibility();
        this.viewer.scene.requestRender();
    }

    /** 单独设置名称显隐；受整体 show 约束。 */
    setLabelShow(show: boolean): void {
        this.assertAlive();
        this.labelVisible = show;
        this.applyLabelVisibility();
        this.viewer.scene.requestRender();
    }

    /** 当前整体显隐状态。 */
    get show(): boolean {
        return this.visible;
    }

    /** 属性式显隐控制：layer.show = false 即隐藏。 */
    set show(show: boolean) {
        this.setShow(show);
    }

    /** 当前填充（面）显隐状态。 */
    get fillShow(): boolean {
        return this.fillVisible;
    }

    /** 属性式填充显隐控制：layer.fillShow = false 即隐藏面。 */
    set fillShow(show: boolean) {
        this.setFillShow(show);
    }

    /** 当前边界线显隐状态。 */
    get outlineShow(): boolean {
        return this.outlineVisible;
    }

    /** 属性式边界显隐控制：layer.outlineShow = false 即隐藏边界线。 */
    set outlineShow(show: boolean) {
        this.setOutlineShow(show);
    }

    /** 当前名称显隐状态。 */
    get labelShow(): boolean {
        return this.labelVisible;
    }

    /** 属性式名称显隐控制。 */
    set labelShow(show: boolean) {
        this.setLabelShow(show);
    }

    /** 隐藏图层。 */
    hide(): void {
        this.setShow(false);
    }

    /** 飞向全部区域的经纬度包围盒；无区域时返回 false 不移动相机。 */
    flyTo(duration = 1.2): Promise<boolean> {
        this.assertAlive();
        let west = Infinity;
        let south = Infinity;
        let east = -Infinity;
        let north = -Infinity;
        for (const entry of this.entries.values()) {
            const points = [entry.data.positions, ...(entry.data.holes ?? [])].flat();
            for (const point of points) {
                if (!Number.isFinite(point.longitude) || !Number.isFinite(point.latitude)) continue;
                west = Math.min(west, point.longitude);
                south = Math.min(south, point.latitude);
                east = Math.max(east, point.longitude);
                north = Math.max(north, point.latitude);
            }
        }
        if (!Number.isFinite(west) || !Number.isFinite(north)) return Promise.resolve(false);
        const rectangle = Rectangle.fromDegrees(west, south, east, north);
        return this.viewer.camera.flyTo({ destination: rectangle, duration }) ?? Promise.resolve(false);
    }

    /** 销毁图层并清除全部实体；已销毁的实例不可复用。 */
    destroy(): void {
        if (this._destroyed) return;
        this._destroyed = true;
        this.clearEntries();
    }

    // ── 内部实现 ────────────────────────────────────────────────────────────

    private createEntry(id: string, data: RegionPolygon): RegionEntry {
        const entry: RegionEntry = {
            id,
            data: this.cloneRegion(data),
            outlines: []
        };

        const outer = this.toCartesians(data.positions);
        const holes = (data.holes ?? []).map((hole) => new PolygonHierarchy(this.toCartesians(hole)));
        const hierarchy = new PolygonHierarchy(outer, holes);
        const style = this.resolveEntryStyle(data);
        const fillColor = Color.fromAlpha(style.fillColor, style.fillOpacity);

        entry.polygon = this.viewer.entities.add({
            id: `${this.entityPrefix}${id}-fill`,
            properties: data.properties,
            show: this.visible && this.fillVisible,
            polygon: {
                hierarchy,
                material: fillColor,
                heightReference: this.clampToGround ? HeightReference.CLAMP_TO_GROUND : HeightReference.NONE
            }
        });

        // 边界线：外环与每个洞各一条闭合折线。
        const rings = [data.positions, ...(data.holes ?? [])];
        rings.forEach((ring, ringIndex) => {
            const lineColor = Color.fromAlpha(style.lineColor, style.lineOpacity);
            entry.outlines.push(
                this.viewer.entities.add({
                    id: `${this.entityPrefix}${id}-outline-${ringIndex}`,
                    show: this.visible && this.outlineVisible,
                    polyline: {
                        positions: this.toClosedCartesians(ring),
                        width: style.lineWidth,
                        material: lineColor,
                        clampToGround: this.clampToGround,
                        // 贴地折线仅支持直线连接。
                        arcType: this.clampToGround ? ArcType.NONE : ArcType.GEODESIC
                    }
                })
            );
        });

        const name = data.name ?? (typeof data.properties?.name === 'string' ? data.properties.name : undefined);
        if (name) {
            entry.label = this.viewer.entities.add({
                id: `${this.entityPrefix}${id}-label`,
                position: this.toLabelPosition(data),
                properties: data.properties,
                show: this.visible && this.labelVisible,
                label: this.createLabelGraphics(name, style)
            });
        }

        return entry;
    }

    /** 将单区域样式解析并应用到其实体。 */
    private applyEntryStyle(entry: RegionEntry): void {
        const style = this.resolveEntryStyle(entry.data);
        if (entry.polygon) {
            entry.polygon.polygon!.material = new ColorMaterialProperty(
                Color.fromAlpha(style.fillColor, style.fillOpacity)
            );
        }
        const lineColor = new ColorMaterialProperty(Color.fromAlpha(style.lineColor, style.lineOpacity));
        const lineWidth = new ConstantProperty(style.lineWidth);
        for (const outline of entry.outlines) {
            outline.polyline!.material = lineColor;
            outline.polyline!.width = lineWidth;
        }
        if (entry.label?.label) {
            const label = entry.label.label;
            label.fillColor = new ConstantProperty(Color.fromAlpha(style.labelColor, style.labelOpacity));
            label.font = new ConstantProperty(`${style.labelFontSize}px ${style.labelFontFamily}`);
            label.outlineColor = new ConstantProperty(
                Color.fromAlpha(style.labelOutlineColor, style.labelOutlineOpacity)
            );
            label.outlineWidth = new ConstantProperty(style.labelOutlineWidth);
            label.showBackground = new ConstantProperty(style.labelShowBackground);
            label.backgroundColor = new ConstantProperty(
                Color.fromAlpha(style.labelBackgroundColor, style.labelBackgroundOpacity)
            );
            label.pixelOffset = new ConstantProperty(new Cartesian2(style.labelOffset.x, style.labelOffset.y));
            label.distanceDisplayCondition = new ConstantProperty(
                new DistanceDisplayCondition(style.labelMinDistance, style.labelMaxDistance)
            );
        }
    }

    private resolveEntryStyle(data: RegionPolygon) {
        return computeEntryStyle(data, {
            fillColor: this.fillColor,
            fillOpacity: this.fillOpacity,
            lineColor: this.lineColor,
            lineOpacity: this.lineOpacity,
            lineWidth: this.lineWidth,
            labelColor: this.labelColor,
            labelOpacity: this.labelOpacity,
            labelFontSize: this.labelFontSize,
            labelFontFamily: this.labelFontFamily,
            labelOutlineColor: this.labelOutlineColor,
            labelOutlineOpacity: this.labelOutlineOpacity,
            labelOutlineWidth: this.labelOutlineWidth,
            labelShowBackground: this.labelShowBackground,
            labelBackgroundColor: this.labelBackgroundColor,
            labelBackgroundOpacity: this.labelBackgroundOpacity,
            labelOffset: this.labelOffset,
            labelMinDistance: this.labelMinDistance,
            labelMaxDistance: this.labelMaxDistance
        });
    }

    /** 按整体显隐 + 面/线各自显隐刷新全部实体。 */
    private applyEntryVisibility(): void {
        for (const entry of this.entries.values()) {
            entry.polygon && (entry.polygon.show = this.visible && this.fillVisible);
            const outlineShow = this.visible && this.outlineVisible;
            for (const outline of entry.outlines) outline.show = outlineShow;
            if (entry.label) entry.label.show = this.visible && this.labelVisible;
        }
    }

    /** 仅刷新面填充显隐。 */
    private applyFillVisibility(): void {
        const show = this.visible && this.fillVisible;
        for (const entry of this.entries.values()) {
            entry.polygon && (entry.polygon.show = show);
        }
    }

    /** 仅刷新边界线显隐。 */
    private applyOutlineVisibility(): void {
        const show = this.visible && this.outlineVisible;
        for (const entry of this.entries.values()) {
            for (const outline of entry.outlines) outline.show = show;
        }
    }

    /** 仅刷新名称显隐。 */
    private applyLabelVisibility(): void {
        const show = this.visible && this.labelVisible;
        for (const entry of this.entries.values()) {
            if (entry.label) entry.label.show = show;
        }
    }

    private removeRegionEntry(id: string): boolean {
        const entry = this.entries.get(id);
        if (!entry) return false;
        this.entries.delete(id);
        if (!this.viewer.isDestroyed()) {
            if (entry.polygon) this.viewer.entities.remove(entry.polygon);
            for (const outline of entry.outlines) this.viewer.entities.remove(outline);
            if (entry.label) this.viewer.entities.remove(entry.label);
        }
        return true;
    }

    private clearEntries(): void {
        for (const entry of this.entries.values()) {
            if (this.viewer.isDestroyed()) break;
            if (entry.polygon) this.viewer.entities.remove(entry.polygon);
            for (const outline of entry.outlines) this.viewer.entities.remove(outline);
            if (entry.label) this.viewer.entities.remove(entry.label);
        }
        this.entries.clear();
    }

    private toCartesians(points: RegionPoint[]): Cartesian3[] {
        return points.map((point) => Cartesian3.fromDegrees(point.longitude, point.latitude));
    }

    /** 折线坐标：追加首点闭合环。 */
    private toClosedCartesians(points: RegionPoint[]): Cartesian3[] {
        const cartesians = this.toCartesians(points);
        cartesians.push(cartesians[0] ?? Cartesian3.fromDegrees(0, 0));
        return cartesians;
    }

    /** 优先使用数据中心点，否则使用外环顶点包围盒中心。 */
    private toLabelPosition(data: RegionPolygon): Cartesian3 {
        const center = data.center ?? this.computeBoundsCenter(data.positions);
        return Cartesian3.fromDegrees(center.longitude, center.latitude);
    }

    private computeBoundsCenter(points: RegionPoint[]): RegionPoint {
        let west = Infinity;
        let south = Infinity;
        let east = -Infinity;
        let north = -Infinity;
        for (const point of points) {
            west = Math.min(west, point.longitude);
            south = Math.min(south, point.latitude);
            east = Math.max(east, point.longitude);
            north = Math.max(north, point.latitude);
        }
        return { longitude: (west + east) / 2, latitude: (south + north) / 2 };
    }

    private createLabelGraphics(name: string, style: ReturnType<RegionLayer['resolveEntryStyle']>) {
        return {
            text: name,
            font: `${style.labelFontSize}px ${style.labelFontFamily}`,
            fillColor: Color.fromAlpha(style.labelColor, style.labelOpacity),
            outlineColor: Color.fromAlpha(style.labelOutlineColor, style.labelOutlineOpacity),
            outlineWidth: style.labelOutlineWidth,
            style: LabelStyle.FILL_AND_OUTLINE,
            showBackground: style.labelShowBackground,
            backgroundColor: Color.fromAlpha(style.labelBackgroundColor, style.labelBackgroundOpacity),
            pixelOffset: new Cartesian2(style.labelOffset.x, style.labelOffset.y),
            distanceDisplayCondition: new DistanceDisplayCondition(style.labelMinDistance, style.labelMaxDistance),
            disableDepthTestDistance: Number.POSITIVE_INFINITY
        };
    }

    private cloneRegion(data: RegionPolygon): RegionPolygon {
        return {
            ...data,
            positions: data.positions.map((point) => ({ ...point })),
            holes: data.holes?.map((hole) => hole.map((point) => ({ ...point }))),
            center: data.center ? { ...data.center } : undefined,
            labelOffset: data.labelOffset ? { ...data.labelOffset } : undefined
        };
    }

    private assertAlive(): void {
        if (this._destroyed) {
            throw new Error('[RegionLayer] The layer has been destroyed.');
        }
    }
}
