/** 地图标准标注图层：图标 Billboard 与文字/背景 Label 统一管理。 */
import { Cartesian2, Cartesian3, Color, Entity, HeightReference, HorizontalOrigin, LabelStyle, VerticalOrigin, Viewer } from 'cesium';

export interface MapMarkerStyle {
    icon?: string; iconWidth?: number; iconHeight?: number; iconScale?: number; iconColor?: string | Color;
    textColor?: string | Color; textFont?: string; textOutlineColor?: string | Color; textOutlineWidth?: number;
    backgroundColor?: string | Color; backgroundOpacity?: number; backgroundPadding?: Cartesian2; showBackground?: boolean; textPixelOffset?: Cartesian2;
}
export interface MapMarker extends MapMarkerStyle { id?: string; longitude: number; latitude: number; altitude?: number; text?: string; properties?: Record<string, unknown>; }
export interface MapMarkerLayerOptions extends MapMarkerStyle { markers?: MapMarker[]; show?: boolean; clampToGround?: boolean; }
interface Entry { id: string; data: MapMarker; entity: Entity; }

const PREFIX = 'wmcs-map-marker-';
const DEFAULTS = { iconColor: '#fff', textColor: '#fff', textFont: 'bold 13px sans-serif', textOutlineColor: '#2d3748', textOutlineWidth: 2, backgroundColor: '#26313d', backgroundOpacity: 0.86 };
function resolveColor(value: string | Color | undefined, fallback: string | Color): Color { const candidate = value ?? fallback; if (typeof candidate !== 'string') return Color.clone(candidate); const color = Color.fromCssColorString(candidate) as Color | undefined; if (!color) throw new TypeError(`[MapMarkerLayer] Invalid color: "${candidate}".`); return color; }
function clamp(value: number): number { return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0)); }
function copyMarker(marker: MapMarker): MapMarker { return { ...marker, properties: marker.properties ? { ...marker.properties } : undefined }; }

/** 地图标准标注管理器，支持批量加载、按 id 替换/删除和销毁。 */
export class MapMarkerLayer {
    private readonly viewer: Viewer; private readonly entries = new Map<string, Entry>();
    private icon?: string; private iconWidth?: number; private iconHeight?: number; private iconScale: number; private iconColor: string | Color;
    private textColor: string | Color; private textFont: string; private textOutlineColor: string | Color; private textOutlineWidth: number; private backgroundColor: string | Color; private backgroundOpacity: number; private backgroundPadding: Cartesian2; private showBackground: boolean; private textPixelOffset: Cartesian2; private visible: boolean; private clampToGround: boolean; private autoIndex = 0; private _destroyed = false;

    constructor(viewer: Viewer, options: MapMarkerLayerOptions = {}) {
        this.viewer = viewer; this.icon = options.icon; this.iconWidth = options.iconWidth; this.iconHeight = options.iconHeight; this.iconScale = options.iconScale ?? 1; this.iconColor = options.iconColor ?? DEFAULTS.iconColor; this.textColor = options.textColor ?? DEFAULTS.textColor; this.textFont = options.textFont ?? DEFAULTS.textFont; this.textOutlineColor = options.textOutlineColor ?? DEFAULTS.textOutlineColor; this.textOutlineWidth = Math.max(0, options.textOutlineWidth ?? DEFAULTS.textOutlineWidth); this.backgroundColor = options.backgroundColor ?? DEFAULTS.backgroundColor; this.backgroundOpacity = clamp(options.backgroundOpacity ?? DEFAULTS.backgroundOpacity); this.backgroundPadding = options.backgroundPadding ? Cartesian2.clone(options.backgroundPadding) : new Cartesian2(8, 5); this.showBackground = options.showBackground ?? true; this.textPixelOffset = options.textPixelOffset ? Cartesian2.clone(options.textPixelOffset) : new Cartesian2(0, -28); this.visible = options.show ?? true; this.clampToGround = options.clampToGround ?? true; if (options.markers) this.setMarkers(options.markers);
    }
    get destroyed(): boolean { return this._destroyed; } get markerCount(): number { return this.entries.size; } get show(): boolean { return this.visible; } set show(value: boolean) { this.setShow(value); }
    setMarkers(markers: MapMarker[]): void { this.assertAlive(); this.clear(); for (const marker of markers) this.addMarker(marker); }
    addMarker(marker: MapMarker): string { this.assertAlive(); this.validate(marker); const id = marker.id ?? `map-marker-${this.autoIndex++}`; this.removeEntry(id); this.entries.set(id, { id, data: copyMarker(marker), entity: this.createEntity(id, marker) }); this.render(); return id; }
    upsert(marker: MapMarker): string { return this.addMarker(marker); }
    removeMarker(id: string): boolean { this.assertAlive(); const result = this.removeEntry(id); if (result) this.render(); return result; }
    /** removeMarker 的通用别名，便于与其他图层统一调用。 */
    remove(id: string): boolean { return this.removeMarker(id); }
    clear(): void { this.assertAlive(); for (const id of Array.from(this.entries.keys())) this.removeEntry(id); this.render(); }
    getMarker(id: string): MapMarker | undefined { const entry = this.entries.get(id); return entry ? copyMarker(entry.data) : undefined; }
    setStyle(style: MapMarkerStyle): void {
        this.assertAlive(); if (style.icon !== undefined) this.icon = style.icon; if (style.iconWidth !== undefined) this.iconWidth = style.iconWidth; if (style.iconHeight !== undefined) this.iconHeight = style.iconHeight; if (style.iconScale !== undefined) this.iconScale = style.iconScale; if (style.iconColor !== undefined) this.iconColor = style.iconColor; if (style.textColor !== undefined) this.textColor = style.textColor; if (style.textFont !== undefined) this.textFont = style.textFont; if (style.textOutlineColor !== undefined) this.textOutlineColor = style.textOutlineColor; if (style.textOutlineWidth !== undefined) this.textOutlineWidth = Math.max(0, style.textOutlineWidth); if (style.backgroundColor !== undefined) this.backgroundColor = style.backgroundColor; if (style.backgroundOpacity !== undefined) this.backgroundOpacity = clamp(style.backgroundOpacity); if (style.backgroundPadding !== undefined) this.backgroundPadding = Cartesian2.clone(style.backgroundPadding); if (style.showBackground !== undefined) this.showBackground = style.showBackground; if (style.textPixelOffset !== undefined) this.textPixelOffset = Cartesian2.clone(style.textPixelOffset);
        const markers = Array.from(this.entries.values()).map((entry) => entry.data); this.clear(); for (const marker of markers) this.addMarker(marker);
    }
    setShow(value: boolean): void { this.assertAlive(); this.visible = value; for (const entry of this.entries.values()) entry.entity.show = value; this.render(); }
    hide(): void { this.setShow(false); }
    destroy(): void { if (this._destroyed) return; this.clearEntries(); this._destroyed = true; }

    private createEntity(id: string, marker: MapMarker): Entity {
        const icon = marker.icon ?? this.icon; const text = marker.text ?? '';
        return this.viewer.entities.add({ id: `${PREFIX}${id}`, show: this.visible, position: Cartesian3.fromDegrees(marker.longitude, marker.latitude, marker.altitude ?? 0), properties: { ...marker.properties, markerId: id, entityType: 'map-marker' }, billboard: icon ? { image: icon, width: marker.iconWidth ?? this.iconWidth, height: marker.iconHeight ?? this.iconHeight, scale: marker.iconScale ?? this.iconScale, color: resolveColor(marker.iconColor, this.iconColor), verticalOrigin: VerticalOrigin.BOTTOM, heightReference: this.clampToGround ? HeightReference.CLAMP_TO_GROUND : HeightReference.NONE } : undefined, label: text ? { text, font: marker.textFont ?? this.textFont, fillColor: resolveColor(marker.textColor, this.textColor), outlineColor: resolveColor(marker.textOutlineColor, this.textOutlineColor), outlineWidth: Math.max(0, marker.textOutlineWidth ?? this.textOutlineWidth), style: LabelStyle.FILL_AND_OUTLINE, showBackground: marker.showBackground ?? this.showBackground, backgroundColor: Color.fromAlpha(resolveColor(marker.backgroundColor, this.backgroundColor), clamp(marker.backgroundOpacity ?? this.backgroundOpacity)), backgroundPadding: marker.backgroundPadding ? Cartesian2.clone(marker.backgroundPadding) : Cartesian2.clone(this.backgroundPadding), pixelOffset: marker.textPixelOffset ? Cartesian2.clone(marker.textPixelOffset) : Cartesian2.clone(this.textPixelOffset), horizontalOrigin: HorizontalOrigin.CENTER, verticalOrigin: VerticalOrigin.BOTTOM } : undefined });
    }
    private validate(marker: MapMarker): void { if (!Number.isFinite(marker.longitude) || !Number.isFinite(marker.latitude)) throw new RangeError('[MapMarkerLayer] longitude and latitude must be finite numbers.'); if (!marker.icon && !this.icon && !marker.text) throw new RangeError('[MapMarkerLayer] A marker requires an icon or text.'); }
    private removeEntry(id: string): boolean { const entry = this.entries.get(id); if (!entry) return false; this.entries.delete(id); if (!this.viewer.isDestroyed()) this.viewer.entities.remove(entry.entity); return true; }
    private clearEntries(): void { for (const id of Array.from(this.entries.keys())) this.removeEntry(id); }
    private render(): void { this.viewer.scene.requestRender(); }
    private assertAlive(): void { if (this._destroyed) throw new Error('[MapMarkerLayer] The layer has been destroyed.'); }
}
export { MapMarkerLayer as MarkerLayer };
