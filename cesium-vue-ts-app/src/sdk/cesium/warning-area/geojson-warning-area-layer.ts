/**
 * 严格 GeoJSON 预警面图层。
 * 输入仅接受 Polygon/MultiPolygon Feature 或 FeatureCollection。
 */
import {
    ArcType,
    Cartesian2,
    Cartesian3,
    Color,
    ColorMaterialProperty,
    ConstantProperty,
    Entity,
    HeightReference,
    LabelStyle,
    PolygonHierarchy,
    Viewer
} from 'cesium';
import * as Cesium from 'cesium';
import { createDashMaterial } from '../utils/dash-material';

export type GeoJSONPosition = [number, number] | [number, number, number];
export type GeoJSONPolygonCoordinates = GeoJSONPosition[][];
export type GeoJSONMultiPolygonCoordinates = GeoJSONPolygonCoordinates[];
export type WarningAreaGeometry =
    | { type: 'Polygon'; coordinates: GeoJSONPolygonCoordinates }
    | { type: 'MultiPolygon'; coordinates: GeoJSONMultiPolygonCoordinates };

export interface WarningAreaFeature {
    type: 'Feature';
    id?: string | number;
    geometry: WarningAreaGeometry;
    properties?: Record<string, unknown> | null;
}
export interface WarningAreaFeatureCollection {
    type: 'FeatureCollection';
    features: WarningAreaFeature[];
}
export type WarningAreaGeoJSON = WarningAreaFeature | WarningAreaFeatureCollection;
export type WarningArea = WarningAreaFeature;
export type WarningAreaBorderStyle = 'solid' | 'dashed';

export interface WarningAreaStyle {
    fillColor?: string | Color;
    fillOpacity?: number;
    borderColor?: string | Color;
    borderOpacity?: number;
    borderWidth?: number;
    /** 边框线型；虚线使用沿线连续的自定义材质绘制。 */
    borderStyle?: WarningAreaBorderStyle;
    /** 虚线周期数（整条边界线包含的虚线周期数量）。 */
    borderDashLength?: number;
    /** 16 位虚线掩码，低位为实线，高位为间隔。 */
    borderDashPattern?: number;
    /** 虚线间隔颜色，默认透明。 */
    borderGapColor?: string | Color;
    textColor?: string | Color;
    textFont?: string;
    textOutlineColor?: string | Color;
    textOutlineWidth?: number;
    /** 是否显示中心文字背景。 */
    textShowBackground?: boolean;
    textBackgroundColor?: string | Color;
    textBackgroundOpacity?: number;
    textBackgroundPadding?: Cartesian2;
}
export interface WarningAreaModify {
    geometry?: WarningAreaGeometry;
    properties?: Record<string, unknown> | null;
    text?: string | null;
    style?: WarningAreaStyle;
}
export interface WarningAreaLayerOptions extends WarningAreaStyle {
    geoJSON?: WarningAreaGeoJSON;
    areas?: WarningAreaGeoJSON;
    show?: boolean;
    showFill?: boolean;
    showBorder?: boolean;
    showText?: boolean;
    clampToGround?: boolean;
}

interface ResolvedStyle {
    fillColor: Color; fillOpacity: number; borderColor: Color; borderOpacity: number; borderWidth: number;
    borderStyle: WarningAreaBorderStyle; borderDashLength: number; borderDashPattern: number; borderGapColor: Color;
    textColor: Color; textFont: string; textOutlineColor: Color; textOutlineWidth: number;
    textShowBackground: boolean; textBackgroundColor: Color; textBackgroundOpacity: number; textBackgroundPadding: Cartesian2;
}
interface Entry {
    id: string;
    data: WarningAreaFeature;
    fills: Entity[];
    borders: Entity[];
    text?: Entity;
    styleOverride?: WarningAreaStyle;
}

const PREFIX = 'wmcs-warning-area-';
const DEFAULTS = {
    fillColor: '#ff4d67', fillOpacity: 0.24, borderColor: '#ff5068', borderOpacity: 0.95,
    borderWidth: 2, borderStyle: 'solid' as WarningAreaBorderStyle, borderDashLength: 24, borderDashPattern: 255,
    borderGapColor: Color.TRANSPARENT, textColor: '#ffffff', textFont: 'bold 14px sans-serif',
    textOutlineColor: '#7d1926', textOutlineWidth: 3, textBackgroundColor: '#8f1722',
    textBackgroundOpacity: 0.78
};

function clamp(value: number): number { return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0)); }
function positive(value: unknown, fallback: number, minimum: number): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(minimum, parsed) : fallback;
}
function dashPattern(value: unknown, fallback: number): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.min(0xffff, Math.max(0, Math.round(parsed))) : fallback;
}
function color(value: unknown, fallback: string | Color): Color {
    const candidate = value ?? fallback;
    if (candidate instanceof Color) return Color.clone(candidate);
    if (typeof candidate !== 'string') throw new TypeError('[WarningAreaLayer] Color must be a CSS string or Cesium Color.');
    const parsed = Color.fromCssColorString(candidate) as Color | undefined;
    if (!parsed) throw new TypeError(`[WarningAreaLayer] Invalid color: "${candidate}".`);
    return parsed;
}
function clonePosition(value: GeoJSONPosition): GeoJSONPosition { return value.length === 3 ? [value[0], value[1], value[2]] : [value[0], value[1]]; }
function cloneFeature(feature: WarningAreaFeature): WarningAreaFeature {
    const coordinates = feature.geometry.type === 'Polygon'
        ? feature.geometry.coordinates.map((ring) => ring.map(clonePosition))
        : feature.geometry.coordinates.map((polygon) => polygon.map((ring) => ring.map(clonePosition)));
    return { ...feature, geometry: { type: feature.geometry.type, coordinates } as WarningAreaGeometry, properties: feature.properties ? { ...feature.properties } : feature.properties };
}

/** GeoJSON 预警面管理器：校验通过后才创建实体，支持局部修改与销毁。 */
export class GeoJSONWarningAreaLayer {
    private readonly viewer: Viewer;
    private readonly entries = new Map<string, Entry>();
    private fillColor: string | Color; private fillOpacity: number; private borderColor: string | Color; private borderOpacity: number; private borderWidth: number; private borderStyle: WarningAreaBorderStyle; private borderDashLength: number; private borderDashPattern: number; private borderGapColor: string | Color;
    private textColor: string | Color; private textFont: string; private textOutlineColor: string | Color; private textOutlineWidth: number; private textShowBackground: boolean; private textBackgroundColor: string | Color; private textBackgroundOpacity: number; private textBackgroundPadding: Cartesian2;
    private visible: boolean; private fillVisible: boolean; private borderVisible: boolean; private textVisible: boolean; private clampToGround: boolean; private autoIndex = 0; private _destroyed = false;

    constructor(viewer: Viewer, options: WarningAreaLayerOptions = {}) {
        this.viewer = viewer; this.fillColor = options.fillColor ?? DEFAULTS.fillColor; this.fillOpacity = clamp(options.fillOpacity ?? DEFAULTS.fillOpacity); this.borderColor = options.borderColor ?? DEFAULTS.borderColor; this.borderOpacity = clamp(options.borderOpacity ?? DEFAULTS.borderOpacity); this.borderWidth = positive(options.borderWidth, DEFAULTS.borderWidth, 1); this.borderStyle = options.borderStyle === 'dashed' ? 'dashed' : DEFAULTS.borderStyle; this.borderDashLength = positive(options.borderDashLength, DEFAULTS.borderDashLength, 1); this.borderDashPattern = dashPattern(options.borderDashPattern, DEFAULTS.borderDashPattern); this.borderGapColor = options.borderGapColor ?? DEFAULTS.borderGapColor; this.textColor = options.textColor ?? DEFAULTS.textColor; this.textFont = options.textFont ?? DEFAULTS.textFont; this.textOutlineColor = options.textOutlineColor ?? DEFAULTS.textOutlineColor; this.textOutlineWidth = Math.max(0, options.textOutlineWidth ?? DEFAULTS.textOutlineWidth); this.textShowBackground = options.textShowBackground ?? true; this.textBackgroundColor = options.textBackgroundColor ?? DEFAULTS.textBackgroundColor; this.textBackgroundOpacity = clamp(options.textBackgroundOpacity ?? DEFAULTS.textBackgroundOpacity); this.textBackgroundPadding = options.textBackgroundPadding ? Cartesian2.clone(options.textBackgroundPadding) : new Cartesian2(8, 5); this.visible = options.show ?? true; this.fillVisible = options.showFill ?? true; this.borderVisible = options.showBorder ?? true; this.textVisible = options.showText ?? true; this.clampToGround = options.clampToGround ?? false;
        const initial = options.geoJSON ?? options.areas; if (initial) this.setGeoJSON(initial);
    }

    get destroyed(): boolean { return this._destroyed; } get areaCount(): number { return this.entries.size; } get show(): boolean { return this.visible; } set show(value: boolean) { this.setShow(value); } get fillShow(): boolean { return this.fillVisible; } set fillShow(value: boolean) { this.setFillShow(value); } get borderShow(): boolean { return this.borderVisible; } set borderShow(value: boolean) { this.setBorderShow(value); } get textShow(): boolean { return this.textVisible; } set textShow(value: boolean) { this.setTextShow(value); }
    setGeoJSON(data: WarningAreaGeoJSON): void { this.assertAlive(); if (!data || typeof data !== 'object') throw new TypeError('[WarningAreaLayer] Data must be a GeoJSON Feature or FeatureCollection.'); const features = data.type === 'FeatureCollection' ? data.features : [data]; if (!Array.isArray(features) || !features.length) throw new RangeError('[WarningAreaLayer] FeatureCollection must contain at least one feature.'); const validated = features.map((feature, index) => this.validateFeature(feature, index)); const ids = new Set<string>(); for (const feature of validated) { const id = this.resolveId(feature); if (ids.has(id)) throw new RangeError(`[WarningAreaLayer] Duplicate feature id: "${id}".`); ids.add(id); } this.clearEntries(); for (const feature of validated) { const id = this.resolveId(feature); this.entries.set(id, this.createEntry(id, feature)); } this.render(); }
    setAreas(data: WarningAreaGeoJSON): void { this.setGeoJSON(data); }
    addArea(feature: WarningAreaFeature): string { this.assertAlive(); const valid = this.validateFeature(feature, 0); const id = this.resolveId(valid); this.removeEntry(id); this.entries.set(id, this.createEntry(id, valid)); this.render(); return id; }
    upsert(feature: WarningAreaFeature): string { return this.addArea(feature); }
    updateArea(id: string, feature: WarningAreaFeature): boolean { this.assertAlive(); if (!this.entries.has(id)) return false; const valid = this.validateFeature({ ...feature, id }, 0); const styleOverride = this.entries.get(id)?.styleOverride; this.removeEntry(id); this.entries.set(id, this.createEntry(id, valid, styleOverride)); this.render(); return true; }
    modifyArea(id: string, changes: WarningAreaModify): boolean { this.assertAlive(); const current = this.entries.get(id); if (!current) return false; const next = cloneFeature(current.data); if (changes.geometry) next.geometry = changes.geometry; if (changes.properties !== undefined) next.properties = changes.properties; const properties = { ...(next.properties ?? {}) }; if (changes.text !== undefined) { if (changes.text === null) delete properties.text; else properties.text = changes.text; next.properties = properties; } const valid = this.validateFeature(next, 0); const style = changes.style ? { ...current.styleOverride, ...changes.style } : current.styleOverride; this.removeEntry(id); this.entries.set(id, this.createEntry(id, valid, style)); this.render(); return true; }
    updateStyle(id: string, style: WarningAreaStyle): boolean { return this.modifyArea(id, { style }); }
    removeArea(id: string): boolean { this.assertAlive(); const result = this.removeEntry(id); if (result) this.render(); return result; }
    deleteArea(id: string): boolean { return this.removeArea(id); } remove(id: string): boolean { return this.removeArea(id); }
    clear(): void { this.assertAlive(); this.clearEntries(); this.render(); }
    getArea(id: string): WarningAreaFeature | undefined { const entry = this.entries.get(id); return entry ? cloneFeature(entry.data) : undefined; }
    setStyle(style: WarningAreaStyle): void { this.assertAlive(); Object.assign(this, { fillColor: style.fillColor ?? this.fillColor, fillOpacity: style.fillOpacity === undefined ? this.fillOpacity : clamp(style.fillOpacity), borderColor: style.borderColor ?? this.borderColor, borderOpacity: style.borderOpacity === undefined ? this.borderOpacity : clamp(style.borderOpacity), borderWidth: style.borderWidth === undefined ? this.borderWidth : positive(style.borderWidth, this.borderWidth, 1), borderStyle: style.borderStyle === undefined ? this.borderStyle : (style.borderStyle === 'dashed' ? 'dashed' : 'solid'), borderDashLength: style.borderDashLength === undefined ? this.borderDashLength : positive(style.borderDashLength, this.borderDashLength, 1), borderDashPattern: style.borderDashPattern === undefined ? this.borderDashPattern : dashPattern(style.borderDashPattern, this.borderDashPattern), borderGapColor: style.borderGapColor ?? this.borderGapColor, textColor: style.textColor ?? this.textColor, textFont: style.textFont ?? this.textFont, textOutlineColor: style.textOutlineColor ?? this.textOutlineColor, textOutlineWidth: style.textOutlineWidth === undefined ? this.textOutlineWidth : Math.max(0, style.textOutlineWidth), textShowBackground: style.textShowBackground ?? this.textShowBackground, textBackgroundColor: style.textBackgroundColor ?? this.textBackgroundColor, textBackgroundOpacity: style.textBackgroundOpacity === undefined ? this.textBackgroundOpacity : clamp(style.textBackgroundOpacity), textBackgroundPadding: style.textBackgroundPadding ? Cartesian2.clone(style.textBackgroundPadding) : this.textBackgroundPadding }); for (const entry of this.entries.values()) this.applyStyle(entry); this.render(); }
    setShow(value: boolean): void { this.assertAlive(); this.visible = value; this.applyVisibility(); this.render(); } setFillShow(value: boolean): void { this.assertAlive(); this.fillVisible = value; this.applyVisibility(); this.render(); } setBorderShow(value: boolean): void { this.assertAlive(); this.borderVisible = value; this.applyVisibility(); this.render(); } setTextShow(value: boolean): void { this.assertAlive(); this.textVisible = value; this.applyVisibility(); this.render(); } hide(): void { this.setShow(false); }
    destroy(): void { if (this._destroyed) return; this.clearEntries(); this._destroyed = true; }

    private validateFeature(feature: WarningAreaFeature, index: number): WarningAreaFeature { if (!feature || feature.type !== 'Feature' || !feature.geometry) throw new TypeError(`[WarningAreaLayer] Item ${index} must be a GeoJSON Feature.`); if (feature.geometry.type !== 'Polygon' && feature.geometry.type !== 'MultiPolygon') throw new TypeError(`[WarningAreaLayer] Feature ${index} geometry must be Polygon or MultiPolygon.`); const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates; if (!Array.isArray(polygons) || !polygons.length) throw new RangeError(`[WarningAreaLayer] Feature ${index} has no polygon coordinates.`); polygons.forEach((polygon, polygonIndex) => { if (!Array.isArray(polygon) || !polygon.length) throw new RangeError(`[WarningAreaLayer] Feature ${index} polygon ${polygonIndex} has no rings.`); polygon.forEach((ring, ringIndex) => { if (!Array.isArray(ring) || ring.length < 4) throw new RangeError(`[WarningAreaLayer] Feature ${index} ring ${ringIndex} requires at least 4 positions.`); ring.forEach((position, positionIndex) => this.validatePosition(position, index, polygonIndex, ringIndex, positionIndex)); const first = ring[0]; const last = ring[ring.length - 1]; if (!first || !last || first[0] !== last[0] || first[1] !== last[1]) throw new RangeError(`[WarningAreaLayer] Feature ${index} ring ${ringIndex} must be closed.`); }); }); return cloneFeature(feature); }
    private validatePosition(position: GeoJSONPosition, feature: number, polygon: number, ring: number, index: number): void { if (!Array.isArray(position) || (position.length !== 2 && position.length !== 3) || !position.every((value) => typeof value === 'number' && Number.isFinite(value))) throw new TypeError(`[WarningAreaLayer] Invalid coordinate at feature ${feature}, polygon ${polygon}, ring ${ring}, position ${index}.`); if (position[0] < -180 || position[0] > 180 || position[1] < -90 || position[1] > 90) throw new RangeError(`[WarningAreaLayer] Coordinate out of range at feature ${feature}, polygon ${polygon}, ring ${ring}, position ${index}.`); }
    private resolveId(feature: WarningAreaFeature): string { return String(feature.id ?? feature.properties?.id ?? `warning-area-${this.autoIndex++}`); }
    private createEntry(id: string, data: WarningAreaFeature, styleOverride?: WarningAreaStyle): Entry { const entry: Entry = { id, data: cloneFeature(data), fills: [], borders: [], styleOverride }; const style = this.resolveStyle(entry); const polygons = data.geometry.type === 'Polygon' ? [data.geometry.coordinates] : data.geometry.coordinates; polygons.forEach((polygon, polygonIndex) => { const rings = polygon.map((ring) => this.toCartesians(ring)); const hierarchy = new PolygonHierarchy(rings[0] ?? [], rings.slice(1).map((ring) => new PolygonHierarchy(ring))); entry.fills.push(this.viewer.entities.add({ id: `${PREFIX}${id}-fill-${polygonIndex}`, show: this.visible && this.fillVisible, properties: { ...data.properties, warningAreaId: id, entityType: 'warning-area-fill' }, polygon: { hierarchy, material: Color.fromAlpha(style.fillColor, style.fillOpacity), heightReference: this.clampToGround ? HeightReference.CLAMP_TO_GROUND : HeightReference.NONE } })); polygon.forEach((ring, ringIndex) => entry.borders.push(this.viewer.entities.add({ id: `${PREFIX}${id}-border-${polygonIndex}-${ringIndex}`, show: this.visible && this.borderVisible, polyline: { positions: this.toCartesians(ring), width: style.borderWidth, material: this.borderMaterial(style), clampToGround: this.clampToGround, arcType: this.clampToGround ? ArcType.NONE : ArcType.GEODESIC } }))); }); const text = this.getText(data); if (text) entry.text = this.viewer.entities.add({ id: `${PREFIX}${id}-text`, show: this.visible && this.textVisible, position: this.centerPosition(polygons[0]?.[0] ?? []), properties: { warningAreaId: id, entityType: 'warning-area-text' }, label: { text, font: style.textFont, fillColor: style.textColor, outlineColor: style.textOutlineColor, outlineWidth: style.textOutlineWidth, style: LabelStyle.FILL_AND_OUTLINE, showBackground: style.textShowBackground, backgroundColor: Color.fromAlpha(style.textBackgroundColor, style.textBackgroundOpacity), backgroundPadding: style.textBackgroundPadding } }); return entry; }
    private resolveStyle(entry: Entry): ResolvedStyle { const properties = entry.data.properties ?? {}; const local = { ...properties, ...(properties.style as Record<string, unknown> | undefined), ...(entry.styleOverride ?? {}) }; return { fillColor: color(local.fillColor, this.fillColor), fillOpacity: clamp(Number(local.fillOpacity ?? this.fillOpacity)), borderColor: color(local.borderColor, this.borderColor), borderOpacity: clamp(Number(local.borderOpacity ?? this.borderOpacity)), borderWidth: positive(local.borderWidth, this.borderWidth, 1), borderStyle: local.borderStyle === 'dashed' ? 'dashed' : (local.borderStyle === 'solid' ? 'solid' : this.borderStyle), borderDashLength: positive(local.borderDashLength, this.borderDashLength, 1), borderDashPattern: dashPattern(local.borderDashPattern, this.borderDashPattern), borderGapColor: color(local.borderGapColor, this.borderGapColor), textColor: color(local.textColor, this.textColor), textFont: typeof local.textFont === 'string' ? local.textFont : this.textFont, textOutlineColor: color(local.textOutlineColor, this.textOutlineColor), textOutlineWidth: Math.max(0, Number(local.textOutlineWidth ?? this.textOutlineWidth)), textShowBackground: typeof local.textShowBackground === 'boolean' ? local.textShowBackground : this.textShowBackground, textBackgroundColor: color(local.textBackgroundColor, this.textBackgroundColor), textBackgroundOpacity: clamp(Number(local.textBackgroundOpacity ?? this.textBackgroundOpacity)), textBackgroundPadding: local.textBackgroundPadding instanceof Cartesian2 ? Cartesian2.clone(local.textBackgroundPadding) : Cartesian2.clone(this.textBackgroundPadding) }; }
    private borderMaterial(style: ResolvedStyle): any { const lineColor = Color.fromAlpha(style.borderColor, style.borderOpacity); if (style.borderStyle === 'dashed') return createDashMaterial(Cesium, { color: lineColor, gapColor: style.borderGapColor, dashLength: style.borderDashLength, dashPattern: style.borderDashPattern }); return new ColorMaterialProperty(lineColor); }
    private applyStyle(entry: Entry): void { const style = this.resolveStyle(entry); for (const fill of entry.fills) fill.polygon!.material = new ColorMaterialProperty(Color.fromAlpha(style.fillColor, style.fillOpacity)); for (const border of entry.borders) { border.polyline!.material = this.borderMaterial(style); border.polyline!.width = new ConstantProperty(style.borderWidth); } if (entry.text?.label) { entry.text.label.fillColor = new ConstantProperty(style.textColor); entry.text.label.font = new ConstantProperty(style.textFont); entry.text.label.outlineColor = new ConstantProperty(style.textOutlineColor); entry.text.label.outlineWidth = new ConstantProperty(style.textOutlineWidth); entry.text.label.showBackground = new ConstantProperty(style.textShowBackground); entry.text.label.backgroundColor = new ConstantProperty(Color.fromAlpha(style.textBackgroundColor, style.textBackgroundOpacity)); entry.text.label.backgroundPadding = new ConstantProperty(style.textBackgroundPadding); } }
    private applyVisibility(): void { for (const entry of this.entries.values()) { for (const fill of entry.fills) fill.show = this.visible && this.fillVisible; for (const border of entry.borders) border.show = this.visible && this.borderVisible; if (entry.text) entry.text.show = this.visible && this.textVisible; } }
    private removeEntry(id: string): boolean { const entry = this.entries.get(id); if (!entry) return false; this.entries.delete(id); if (!this.viewer.isDestroyed()) { entry.fills.forEach((fill) => this.viewer.entities.remove(fill)); entry.borders.forEach((border) => this.viewer.entities.remove(border)); if (entry.text) this.viewer.entities.remove(entry.text); } return true; }
    private clearEntries(): void { Array.from(this.entries.keys()).forEach((id) => this.removeEntry(id)); }
    private toCartesians(ring: GeoJSONPosition[]): Cartesian3[] { return ring.map((position) => Cartesian3.fromDegrees(position[0], position[1], position[2] ?? 0)); }
    private centerPosition(ring: GeoJSONPosition[]): Cartesian3 { const points = ring.slice(0, -1); if (!points.length) return Cartesian3.fromDegrees(0, 0); return Cartesian3.fromDegrees(points.reduce((sum, point) => sum + point[0], 0) / points.length, points.reduce((sum, point) => sum + point[1], 0) / points.length, points.reduce((sum, point) => sum + (point[2] ?? 0), 0) / points.length); }
    private getText(feature: WarningAreaFeature): string | undefined { const value = feature.properties?.text; return typeof value === 'string' && value.trim() ? value : undefined; }
    private render(): void { this.viewer.scene.requestRender(); }
    private assertAlive(): void { if (this._destroyed) throw new Error('[WarningAreaLayer] The layer has been destroyed.'); }
}
