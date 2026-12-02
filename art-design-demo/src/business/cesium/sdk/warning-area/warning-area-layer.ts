/** 预警面图层：填充面、边界线和可选的中心文字统一管理。 */
import { ArcType, Cartesian2, Cartesian3, Color, ColorMaterialProperty, ConstantProperty, Entity, HeightReference, LabelStyle, PolygonHierarchy, Viewer } from 'cesium';

export interface WarningAreaPoint { longitude: number; latitude: number; altitude?: number; }
export interface WarningAreaStyle {
    fillColor?: string | Color; fillOpacity?: number;
    borderColor?: string | Color; borderOpacity?: number; borderWidth?: number;
    textColor?: string | Color; textFont?: string;
    textOutlineColor?: string | Color; textOutlineWidth?: number;
    textShowBackground?: boolean;
    textBackgroundColor?: string | Color; textBackgroundOpacity?: number;
    textBackgroundPadding?: Cartesian2;
}
export interface WarningArea extends WarningAreaStyle {
    id?: string; positions: WarningAreaPoint[]; text?: string; holes?: WarningAreaPoint[][];
    properties?: Record<string, unknown>;
}
export interface WarningAreaLayerOptions extends WarningAreaStyle {
    areas?: WarningArea[]; show?: boolean; showFill?: boolean; showBorder?: boolean; showText?: boolean;
    clampToGround?: boolean;
}
interface ResolvedStyle { fillColor: Color; fillOpacity: number; borderColor: Color; borderOpacity: number; borderWidth: number; textColor: Color; textFont: string; textOutlineColor: Color; textOutlineWidth: number; textShowBackground: boolean; textBackgroundColor: Color; textBackgroundOpacity: number; textBackgroundPadding: Cartesian2; }
interface Entry { id: string; data: WarningArea; fill: Entity; borders: Entity[]; text?: Entity; }

const PREFIX = 'wmcs-warning-area-';
const DEFAULTS = { fillColor: '#ff4d67', fillOpacity: 0.24, borderColor: '#ff5068', borderOpacity: 0.95, borderWidth: 2, textColor: '#fff', textFont: 'bold 14px sans-serif', textOutlineColor: '#7d1926', textOutlineWidth: 3, textBackgroundColor: '#8f1722', textBackgroundOpacity: 0.78 };

function resolveColor(value: string | Color | undefined, fallback: string | Color): Color {
    const candidate = value ?? fallback;
    if (typeof candidate !== 'string') return Color.clone(candidate);
    const result = Color.fromCssColorString(candidate) as Color | undefined;
    if (!result) throw new TypeError(`[WarningAreaLayer] Invalid color: "${candidate}".`);
    return result;
}
function clamp(value: number): number { return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0)); }
function copyArea(area: WarningArea): WarningArea { return { ...area, positions: area.positions.map((point) => ({ ...point })), holes: area.holes?.map((ring) => ring.map((point) => ({ ...point }))) }; }

/** 预警面图层。所有公开操作在 destroy 后都会抛出异常。 */
export class WarningAreaLayer {
    private readonly viewer: Viewer; private readonly entries = new Map<string, Entry>();
    private fillColor: string | Color; private fillOpacity: number; private borderColor: string | Color; private borderOpacity: number; private borderWidth: number;
    private textColor: string | Color; private textFont: string; private textOutlineColor: string | Color; private textOutlineWidth: number; private textShowBackground: boolean; private textBackgroundColor: string | Color; private textBackgroundOpacity: number; private textBackgroundPadding: Cartesian2;
    private visible: boolean; private fillVisible: boolean; private borderVisible: boolean; private textVisible: boolean; private clampToGround: boolean; private autoIndex = 0; private _destroyed = false;

    constructor(viewer: Viewer, options: WarningAreaLayerOptions = {}) {
        this.viewer = viewer; this.fillColor = options.fillColor ?? DEFAULTS.fillColor; this.fillOpacity = clamp(options.fillOpacity ?? DEFAULTS.fillOpacity); this.borderColor = options.borderColor ?? DEFAULTS.borderColor; this.borderOpacity = clamp(options.borderOpacity ?? DEFAULTS.borderOpacity); this.borderWidth = Math.max(1, options.borderWidth ?? DEFAULTS.borderWidth); this.textColor = options.textColor ?? DEFAULTS.textColor; this.textFont = options.textFont ?? DEFAULTS.textFont; this.textOutlineColor = options.textOutlineColor ?? DEFAULTS.textOutlineColor; this.textOutlineWidth = Math.max(0, options.textOutlineWidth ?? DEFAULTS.textOutlineWidth); this.textShowBackground = options.textShowBackground ?? true; this.textBackgroundColor = options.textBackgroundColor ?? DEFAULTS.textBackgroundColor; this.textBackgroundOpacity = clamp(options.textBackgroundOpacity ?? DEFAULTS.textBackgroundOpacity); this.textBackgroundPadding = options.textBackgroundPadding ? Cartesian2.clone(options.textBackgroundPadding) : new Cartesian2(8, 5); this.visible = options.show ?? true; this.fillVisible = options.showFill ?? true; this.borderVisible = options.showBorder ?? true; this.textVisible = options.showText ?? true; this.clampToGround = options.clampToGround ?? false; if (options.areas) this.setAreas(options.areas);
    }
    get destroyed(): boolean { return this._destroyed; } get areaCount(): number { return this.entries.size; } get show(): boolean { return this.visible; } set show(value: boolean) { this.setShow(value); } get fillShow(): boolean { return this.fillVisible; } set fillShow(value: boolean) { this.setFillShow(value); } get borderShow(): boolean { return this.borderVisible; } set borderShow(value: boolean) { this.setBorderShow(value); } get textShow(): boolean { return this.textVisible; } set textShow(value: boolean) { this.setTextShow(value); }
    setAreas(areas: WarningArea[]): void { this.assertAlive(); this.clear(); for (const area of areas) this.addArea(area); }
    addArea(area: WarningArea): string { this.assertAlive(); if (!Array.isArray(area.positions) || area.positions.length < 3) throw new RangeError('[WarningAreaLayer] Area positions require at least 3 points.'); const id = area.id ?? `warning-area-${this.autoIndex++}`; this.removeEntry(id); this.entries.set(id, this.createEntry(id, area)); this.render(); return id; }
    upsert(area: WarningArea): string { return this.addArea(area); }
    removeArea(id: string): boolean { this.assertAlive(); const result = this.removeEntry(id); if (result) this.render(); return result; }
    /** removeArea 的通用别名，便于与其他图层统一调用。 */
    remove(id: string): boolean { return this.removeArea(id); }
    clear(): void { this.assertAlive(); for (const id of Array.from(this.entries.keys())) this.removeEntry(id); this.render(); }
    getArea(id: string): WarningArea | undefined { const entry = this.entries.get(id); return entry ? copyArea(entry.data) : undefined; }
    setStyle(style: WarningAreaStyle): void { this.assertAlive(); if (style.fillColor !== undefined) this.fillColor = style.fillColor; if (style.fillOpacity !== undefined) this.fillOpacity = clamp(style.fillOpacity); if (style.borderColor !== undefined) this.borderColor = style.borderColor; if (style.borderOpacity !== undefined) this.borderOpacity = clamp(style.borderOpacity); if (style.borderWidth !== undefined) this.borderWidth = Math.max(1, style.borderWidth); if (style.textColor !== undefined) this.textColor = style.textColor; if (style.textFont !== undefined) this.textFont = style.textFont; if (style.textOutlineColor !== undefined) this.textOutlineColor = style.textOutlineColor; if (style.textOutlineWidth !== undefined) this.textOutlineWidth = Math.max(0, style.textOutlineWidth); if (style.textShowBackground !== undefined) this.textShowBackground = style.textShowBackground; if (style.textBackgroundColor !== undefined) this.textBackgroundColor = style.textBackgroundColor; if (style.textBackgroundOpacity !== undefined) this.textBackgroundOpacity = clamp(style.textBackgroundOpacity); if (style.textBackgroundPadding !== undefined) this.textBackgroundPadding = Cartesian2.clone(style.textBackgroundPadding); for (const entry of this.entries.values()) this.applyStyle(entry); this.render(); }
    setShow(value: boolean): void { this.assertAlive(); this.visible = value; this.applyVisibility(); this.render(); } setFillShow(value: boolean): void { this.assertAlive(); this.fillVisible = value; this.applyVisibility(); this.render(); } setBorderShow(value: boolean): void { this.assertAlive(); this.borderVisible = value; this.applyVisibility(); this.render(); } setTextShow(value: boolean): void { this.assertAlive(); this.textVisible = value; this.applyVisibility(); this.render(); } hide(): void { this.setShow(false); }
    destroy(): void { if (this._destroyed) return; this.clearEntries(); this._destroyed = true; }

    private createEntry(id: string, source: WarningArea): Entry { const data = copyArea(source); const style = this.resolveStyle(data); const outer = this.toCartesians(data.positions); const holes = (data.holes ?? []).map((ring) => new PolygonHierarchy(this.toCartesians(ring))); const entry: Entry = { id, data, fill: this.viewer.entities.add({ id: `${PREFIX}${id}-fill`, show: this.visible && this.fillVisible, properties: { ...data.properties, warningAreaId: id, entityType: 'warning-area-fill' }, polygon: { hierarchy: new PolygonHierarchy(outer, holes), material: Color.fromAlpha(style.fillColor, style.fillOpacity), heightReference: this.clampToGround ? HeightReference.CLAMP_TO_GROUND : HeightReference.NONE } }), borders: [] };
        for (const [index, ring] of [data.positions, ...(data.holes ?? [])].entries()) entry.borders.push(this.viewer.entities.add({ id: `${PREFIX}${id}-border-${index}`, show: this.visible && this.borderVisible, polyline: { positions: this.toClosedCartesians(ring), width: style.borderWidth, material: Color.fromAlpha(style.borderColor, style.borderOpacity), clampToGround: this.clampToGround, arcType: this.clampToGround ? ArcType.NONE : ArcType.GEODESIC } }));
        if (data.text?.trim()) entry.text = this.viewer.entities.add({ id: `${PREFIX}${id}-text`, show: this.visible && this.textVisible, position: this.centerPosition(data.positions), properties: { warningAreaId: id, entityType: 'warning-area-text' }, label: { text: data.text, font: style.textFont, fillColor: style.textColor, outlineColor: style.textOutlineColor, outlineWidth: style.textOutlineWidth, style: LabelStyle.FILL_AND_OUTLINE, showBackground: style.textShowBackground, backgroundColor: Color.fromAlpha(style.textBackgroundColor, style.textBackgroundOpacity), backgroundPadding: style.textBackgroundPadding } });
        return entry; }
    private resolveStyle(data: WarningArea): ResolvedStyle { return { fillColor: resolveColor(data.fillColor, this.fillColor), fillOpacity: clamp(data.fillOpacity ?? this.fillOpacity), borderColor: resolveColor(data.borderColor, this.borderColor), borderOpacity: clamp(data.borderOpacity ?? this.borderOpacity), borderWidth: Math.max(1, data.borderWidth ?? this.borderWidth), textColor: resolveColor(data.textColor, this.textColor), textFont: data.textFont ?? this.textFont, textOutlineColor: resolveColor(data.textOutlineColor, this.textOutlineColor), textOutlineWidth: Math.max(0, data.textOutlineWidth ?? this.textOutlineWidth), textShowBackground: data.textShowBackground ?? this.textShowBackground, textBackgroundColor: resolveColor(data.textBackgroundColor, this.textBackgroundColor), textBackgroundOpacity: clamp(data.textBackgroundOpacity ?? this.textBackgroundOpacity), textBackgroundPadding: data.textBackgroundPadding ? Cartesian2.clone(data.textBackgroundPadding) : Cartesian2.clone(this.textBackgroundPadding) }; }
    private applyStyle(entry: Entry): void { const style = this.resolveStyle(entry.data); entry.fill.polygon!.material = new ColorMaterialProperty(Color.fromAlpha(style.fillColor, style.fillOpacity)); for (const border of entry.borders) { border.polyline!.material = new ColorMaterialProperty(Color.fromAlpha(style.borderColor, style.borderOpacity)); border.polyline!.width = new ConstantProperty(style.borderWidth); } if (entry.text?.label) { entry.text.label.fillColor = new ConstantProperty(style.textColor); entry.text.label.font = new ConstantProperty(style.textFont); entry.text.label.outlineColor = new ConstantProperty(style.textOutlineColor); entry.text.label.outlineWidth = new ConstantProperty(style.textOutlineWidth); entry.text.label.showBackground = new ConstantProperty(style.textShowBackground); entry.text.label.backgroundColor = new ConstantProperty(Color.fromAlpha(style.textBackgroundColor, style.textBackgroundOpacity)); entry.text.label.backgroundPadding = new ConstantProperty(style.textBackgroundPadding); } }
    private applyVisibility(): void { for (const entry of this.entries.values()) { entry.fill.show = this.visible && this.fillVisible; for (const border of entry.borders) border.show = this.visible && this.borderVisible; if (entry.text) entry.text.show = this.visible && this.textVisible; } }
    private removeEntry(id: string): boolean { const entry = this.entries.get(id); if (!entry) return false; this.entries.delete(id); if (!this.viewer.isDestroyed()) { this.viewer.entities.remove(entry.fill); for (const border of entry.borders) this.viewer.entities.remove(border); if (entry.text) this.viewer.entities.remove(entry.text); } return true; }
    private clearEntries(): void { for (const id of Array.from(this.entries.keys())) this.removeEntry(id); }
    private toCartesians(points: WarningAreaPoint[]): Cartesian3[] { return points.map((point) => Cartesian3.fromDegrees(point.longitude, point.latitude, point.altitude ?? 0)); }
    private toClosedCartesians(points: WarningAreaPoint[]): Cartesian3[] { const values = this.toCartesians(points); if (values.length) values.push(Cartesian3.clone(values[0]!)); return values; }
    private centerPosition(points: WarningAreaPoint[]): Cartesian3 { const valid = points.filter((point) => Number.isFinite(point.longitude) && Number.isFinite(point.latitude)); if (!valid.length) return Cartesian3.fromDegrees(0, 0); return Cartesian3.fromDegrees(valid.reduce((sum, p) => sum + p.longitude, 0) / valid.length, valid.reduce((sum, p) => sum + p.latitude, 0) / valid.length, valid.reduce((sum, p) => sum + (p.altitude ?? 0), 0) / valid.length); }
    private render(): void { this.viewer.scene.requestRender(); } private assertAlive(): void { if (this._destroyed) throw new Error('[WarningAreaLayer] The layer has been destroyed.'); }
}
export { WarningAreaLayer as WarningPolygonLayer };
