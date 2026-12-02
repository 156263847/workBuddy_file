import {
    BillboardCollection,
    Cartesian2,
    Cartesian3,
    Color,
    ColorGeometryInstanceAttribute,
    GeometryInstance,
    Material,
    MaterialAppearance,
    LabelCollection,
    LabelStyle,
    HorizontalOrigin,
    VerticalOrigin,
    PolylineColorAppearance,
    PolylineGeometry,
    Primitive,
    Rectangle,
    RectangleGeometry,
    type Viewer
} from 'cesium';
import type { WeatherBounds, WeatherColorStop, WeatherFrameOptions, WeatherGrid, WeatherLayerMetadata, WeatherLayerOptions, WeatherWindSample } from './types';

const DEFAULT_STOPS: WeatherColorStop[] = [
    { value: 0, color: [0, 0, 80, 0] }, { value: 20, color: [0, 120, 255, 180] },
    { value: 40, color: [0, 220, 180, 205] }, { value: 60, color: [60, 220, 40, 220] },
    { value: 80, color: [255, 220, 0, 235] }, { value: 100, color: [255, 40, 0, 245] }
];
const DEFAULT_LEVELS = [20, 40, 60, 80];

interface WorkerResponse { id: number; width?: number; height?: number; contourWidth?: number; contourHeight?: number; texture?: ArrayBuffer; contours?: number[][][][][]; wind?: WeatherWindSample[]; error?: string; }
interface WorkerRequest { id: number; grid: WeatherGrid; minValue: number; maxValue: number; colorStops: Array<{ value: number; color: [number, number, number, number] }>; contourLevels: number[]; maxTextureSize: number; maxContourGridSize: number; maxWindSamples: number; }
type WeatherOptionsState = {
    opacity: number; visible: boolean; height: number; minValue: number; maxValue: number;
    contourWidth: number; showContours: boolean; showContourLabels: boolean; showWind: boolean; maxWindSamples: number;
    windScale: number; maxTextureSize: number; maxContourGridSize: number;
    colorStops: ReturnType<typeof normalizeStops>; contourLevels: number[];
    contourColor: Color; windColor: Color; id: string;
    frame: { show: boolean; top: boolean; right: boolean; bottom: boolean; left: boolean; color: Color; width: number };
};

function cssColor(value: string | Color | undefined, fallback: Color): Color {
    if (value instanceof Color) return Color.clone(value);
    if (typeof value === 'string') return Color.fromCssColorString(value) ?? Color.clone(fallback);
    return Color.clone(fallback);
}
function rgba(value: WeatherColorStop['color']): [number, number, number, number] {
    if (Array.isArray(value)) return [value[0]!, value[1]!, value[2]!, value[3] ?? 255].map((item) => Math.max(0, Math.min(255, Math.round(item)))) as [number, number, number, number];
    const color = cssColor(value as string | Color, Color.WHITE); return [color.red * 255, color.green * 255, color.blue * 255, color.alpha * 255].map(Math.round) as [number, number, number, number];
}
function normalizeStops(stops: WeatherColorStop[]): Array<{ value: number; color: [number, number, number, number] }> {
    const normalized = stops.map((stop) => ({ value: Number(stop.value), color: rgba(stop.color) })).filter((stop) => Number.isFinite(stop.value)).sort((a, b) => a.value - b.value);
    if (normalized.length < 2) throw new RangeError('[WeatherLayer] colorStops 至少需要两个有效色标。');
    return normalized;
}
function validateGrid(grid: WeatherGrid): WeatherGrid {
    if (!grid || grid.width < 2 || grid.height < 2 || grid.values.length < grid.width * grid.height) throw new RangeError('[WeatherLayer] 网格尺寸或 values 长度无效。');
    const bounds = grid.bounds; if (!bounds || bounds.west >= bounds.east || bounds.south >= bounds.north) throw new RangeError('[WeatherLayer] bounds 必须满足 west < east 且 south < north。');
    if ((grid.u && grid.u.length < grid.width * grid.height) || (grid.v && grid.v.length < grid.width * grid.height)) throw new RangeError('[WeatherLayer] u/v 长度必须与网格一致。');
    return grid;
}
function workerUrl(custom?: string | URL): URL {
    if (custom) return new URL(custom, import.meta.url);
    const moduleUrl = import.meta.url; const directory = moduleUrl.slice(0, moduleUrl.lastIndexOf('/') + 1); const isDev = Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV);
    return new URL(isDev ? 'weather-worker.ts' : 'weather-worker.js', directory);
}
function arrowImage(): HTMLCanvasElement {
    const canvas = document.createElement('canvas'); canvas.width = 24; canvas.height = 24; const context = canvas.getContext('2d');
    if (!context) return canvas; context.strokeStyle = '#13202a'; context.fillStyle = '#13202a'; context.lineWidth = 2; context.beginPath(); context.moveTo(12, 20); context.lineTo(12, 4); context.stroke(); context.beginPath(); context.moveTo(6, 10); context.lineTo(12, 4); context.lineTo(18, 10); context.closePath(); context.fill(); return canvas;
}

/** 规则气象场图层：Worker 预处理、GPU 栅格填色、批量等值线与风羽叠加。 */
export class WeatherLayer {
    private readonly viewer: Viewer;
    private readonly options: WeatherOptionsState;
    private worker: Worker;
    private requestId = 0;
    private revision = 0;
    private destroyed = false;
    private grid?: WeatherGrid;
    private texture?: HTMLCanvasElement;
    private fieldPrimitive?: Primitive;
    private framePrimitive?: Primitive;
    private contourPrimitive?: Primitive;
    private contourLabels?: LabelCollection;
    private windBillboards?: BillboardCollection;
    private windSamples: WeatherWindSample[] = [];
    private metadataValue: WeatherLayerMetadata | null = null;
    private readonly arrow = typeof document !== 'undefined' ? arrowImage() : undefined;

    constructor(viewer: Viewer, options: WeatherLayerOptions = {}) {
        if (!viewer?.scene?.primitives) throw new TypeError('[WeatherLayer] viewer 必须是有效的 Cesium Viewer。');
        this.viewer = viewer;
        this.options = {
            opacity: Math.max(0, Math.min(1, options.opacity ?? 0.72)), visible: options.visible !== false,
            height: options.height ?? 50, minValue: options.minValue ?? 0, maxValue: options.maxValue ?? 100,
            contourWidth: Math.max(0.5, options.contourWidth ?? 1.2), showContours: options.showContours !== false, showContourLabels: options.showContourLabels !== false,
            showWind: options.showWind !== false, maxWindSamples: Math.max(1, Math.floor(options.maxWindSamples ?? 900)), windScale: options.windScale ?? 0.65,
            maxTextureSize: Math.max(64, Math.floor(options.maxTextureSize ?? 1024)), maxContourGridSize: Math.max(32, Math.floor(options.maxContourGridSize ?? 512)),
            colorStops: normalizeStops(options.colorStops ?? DEFAULT_STOPS), contourLevels: [...(options.contourLevels ?? DEFAULT_LEVELS)].sort((a, b) => a - b),
            contourColor: cssColor(options.contourColor, Color.WHITE), windColor: cssColor(options.windColor, Color.fromCssColorString('#17222b')!), id: options.id ?? `weather-${Date.now()}`,
            frame: this.normalizeFrame(options.frame)
        };
        if (this.options.minValue >= this.options.maxValue) throw new RangeError('[WeatherLayer] minValue 必须小于 maxValue。');
        this.worker = new Worker(workerUrl(options.workerUrl), { type: 'module' }); this.worker.addEventListener('message', this.handleWorkerMessage);
    }
    get metadata(): WeatherLayerMetadata | null { return this.metadataValue ? { ...this.metadataValue, bounds: { ...this.metadataValue.bounds } } : null; }
    get show(): boolean { return this.options.visible; }
    set show(value: boolean) { this.setVisible(value); }
    setData(data: WeatherGrid): this {
        this.assertAlive(); this.grid = validateGrid(data); this.metadataValue = this.computeMetadata(this.grid); this.scheduleBuild(); return this;
    }
    setVisible(value: boolean): this { this.assertAlive(); this.options.visible = Boolean(value); if (this.fieldPrimitive) this.fieldPrimitive.show = this.options.visible; if (this.framePrimitive) this.framePrimitive.show = this.options.visible && this.options.frame.show; if (this.contourPrimitive) this.contourPrimitive.show = this.options.visible && this.options.showContours; if (this.contourLabels) this.contourLabels.show = this.options.visible && this.options.showContours && this.options.showContourLabels; if (this.windBillboards) this.windBillboards.show = this.options.visible && this.options.showWind; this.viewer.scene.requestRender(); return this; }
    setOpacity(value: number): this { this.assertAlive(); this.options.opacity = Math.max(0, Math.min(1, Number(value))); const material = this.fieldPrimitive?.appearance?.material; if (material?.uniforms) material.uniforms.color = Color.WHITE.withAlpha(this.options.opacity); this.viewer.scene.requestRender(); return this; }
    setContoursVisible(value: boolean): this { this.options.showContours = Boolean(value); if (this.contourPrimitive) this.contourPrimitive.show = this.options.visible && this.options.showContours; if (this.contourLabels) this.contourLabels.show = this.options.visible && this.options.showContours && this.options.showContourLabels; this.viewer.scene.requestRender(); return this; }
    setContourLabelsVisible(value: boolean): this { this.options.showContourLabels = Boolean(value); if (this.contourLabels) this.contourLabels.show = this.options.visible && this.options.showContours && this.options.showContourLabels; this.viewer.scene.requestRender(); return this; }
    setWindVisible(value: boolean): this { this.options.showWind = Boolean(value); if (this.windBillboards) this.windBillboards.show = this.options.visible && this.options.showWind; this.viewer.scene.requestRender(); return this; }
    setWindScale(value: number): this { this.assertAlive(); this.options.windScale = Math.max(0.1, Math.min(3, Number(value))); if (this.windSamples.length) this.replaceWind(this.windSamples); return this; }
    setFrameEdgeVisible(edge: 'top' | 'right' | 'bottom' | 'left', visible: boolean): this { this.assertAlive(); this.options.frame[edge] = Boolean(visible); this.replaceFramePrimitive(); return this; }
    setFrameVisible(visible: boolean): this { this.assertAlive(); this.options.frame.show = Boolean(visible); this.replaceFramePrimitive(); return this; }
    clear(): this { this.assertAlive(); this.revision += 1; this.grid = undefined; this.metadataValue = null; this.removePrimitives(); return this; }
    destroy(): void { if (this.destroyed) return; this.destroyed = true; this.revision += 1; this.worker.removeEventListener('message', this.handleWorkerMessage); this.worker.terminate(); this.removePrimitives(); this.grid = undefined; }
    private readonly handleWorkerMessage = (event: MessageEvent<WorkerResponse>): void => { const response = event.data; if (response.id !== this.requestId || this.destroyed || !this.grid) return; if (response.error) { console.error(response.error); return; } if (!response.texture || !response.width || !response.height) return; this.applyResult(response, this.revision); };
    private scheduleBuild(): void {
        if (!this.grid) return; const grid = this.grid; const id = ++this.requestId; const request: WorkerRequest = { id, grid: { ...grid, values: Array.from(grid.values), u: grid.u ? Array.from(grid.u) : undefined, v: grid.v ? Array.from(grid.v) : undefined }, minValue: this.options.minValue, maxValue: this.options.maxValue, colorStops: this.options.colorStops, contourLevels: this.options.contourLevels, maxTextureSize: this.options.maxTextureSize, maxContourGridSize: this.options.maxContourGridSize, maxWindSamples: this.options.maxWindSamples }; this.worker.postMessage(request);
    }
    private applyResult(response: WorkerResponse, revision: number): void {
        if (revision !== this.revision || !this.grid) return; const typed = new Uint8Array(response.texture!); const canvas = document.createElement('canvas'); canvas.width = response.width!; canvas.height = response.height!; const context = canvas.getContext('2d'); if (!context) return; context.putImageData(new ImageData(new Uint8ClampedArray(typed.buffer), canvas.width, canvas.height), 0, 0); this.texture = canvas; this.replaceFieldPrimitive(); this.replaceFramePrimitive(); this.replaceContourPrimitive(response.contours ?? [], response.contourWidth ?? response.width!, response.contourHeight ?? response.height!); this.replaceWind(response.wind ?? []); this.viewer.scene.requestRender();
    }
    private replaceFieldPrimitive(): void { this.fieldPrimitive && this.viewer.scene.primitives.remove(this.fieldPrimitive); const bounds = this.grid!.bounds; // Cesium 内置 Image 材质走 GPU 纹理采样，兼容 1.95~1.124。
        const material = Material.fromType('Image', { image: this.texture, repeat: new Cartesian2(1, 1), color: Color.WHITE.withAlpha(this.options.opacity) }); this.fieldPrimitive = new Primitive({ geometryInstances: new GeometryInstance({ id: this.options.id, geometry: new RectangleGeometry({ rectangle: Rectangle.fromDegrees(bounds.west, bounds.south, bounds.east, bounds.north), height: this.options.height, vertexFormat: MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat }) }), appearance: new MaterialAppearance({ material, translucent: true, closed: false, faceForward: true }), asynchronous: false, allowPicking: false, show: this.options.visible }); this.viewer.scene.primitives.add(this.fieldPrimitive); }
    private replaceFramePrimitive(): void { if (this.framePrimitive) this.viewer.scene.primitives.remove(this.framePrimitive); if (!this.grid || !this.options.frame.show) { this.framePrimitive = undefined; return; } const b = this.grid.bounds; const z = this.options.height + 4; const lines = [[Cartesian3.fromDegrees(b.west, b.north, z), Cartesian3.fromDegrees(b.east, b.north, z)], [Cartesian3.fromDegrees(b.east, b.north, z), Cartesian3.fromDegrees(b.east, b.south, z)], [Cartesian3.fromDegrees(b.east, b.south, z), Cartesian3.fromDegrees(b.west, b.south, z)], [Cartesian3.fromDegrees(b.west, b.south, z), Cartesian3.fromDegrees(b.west, b.north, z)]]; const flags = [this.options.frame.top, this.options.frame.right, this.options.frame.bottom, this.options.frame.left]; const instances = lines.flatMap((positions, index) => flags[index] ? [new GeometryInstance({ geometry: new PolylineGeometry({ positions, width: this.options.frame.width, vertexFormat: PolylineColorAppearance.VERTEX_FORMAT }), attributes: { color: ColorGeometryInstanceAttribute.fromColor(this.options.frame.color) } })] : []); if (!instances.length) return; this.framePrimitive = new Primitive({ geometryInstances: instances, appearance: new PolylineColorAppearance({ translucent: true }), asynchronous: false, allowPicking: false, show: this.options.visible }); this.viewer.scene.primitives.add(this.framePrimitive); }
    private replaceContourPrimitive(contours: number[][][][][], width: number, height: number): void {
        this.contourPrimitive && this.viewer.scene.primitives.remove(this.contourPrimitive); this.contourLabels && this.viewer.scene.primitives.remove(this.contourLabels); this.contourLabels = undefined; const instances: GeometryInstance[] = []; const bounds = this.grid!.bounds; const labels: Array<{ level: number; x: number; y: number }> = [];
        contours.forEach((levelPolygon, levelIndex) => { let longest: number[] | undefined; for (const polygon of levelPolygon) for (const ring of polygon) { if (ring.length < 2) continue; if (!longest || ring.length > longest.length) longest = ring.flat(); const positions = ring.map((point) => Cartesian3.fromDegrees(bounds.west + point[0]! / width * (bounds.east - bounds.west), bounds.north - point[1]! / height * (bounds.north - bounds.south), this.options.height + 2)); instances.push(new GeometryInstance({ geometry: new PolylineGeometry({ positions, width: this.options.contourWidth, vertexFormat: PolylineColorAppearance.VERTEX_FORMAT }), attributes: { color: ColorGeometryInstanceAttribute.fromColor(this.options.contourColor) } })); } if (longest && longest.length >= 4) { const middle = Math.floor(longest.length / 4) * 2; labels.push({ level: this.options.contourLevels[levelIndex] ?? levelIndex, x: longest[middle]!, y: longest[middle + 1]! }); } });
        if (instances.length) { this.contourPrimitive = new Primitive({ geometryInstances: instances, appearance: new PolylineColorAppearance({ translucent: true }), asynchronous: false, allowPicking: false, show: this.options.visible && this.options.showContours }); this.viewer.scene.primitives.add(this.contourPrimitive); }
        if (labels.length) { this.contourLabels = new LabelCollection(); for (const label of labels) this.contourLabels.add({ position: Cartesian3.fromDegrees(bounds.west + label.x / width * (bounds.east - bounds.west), bounds.north - label.y / height * (bounds.north - bounds.south), this.options.height + 12), text: String(label.level), font: 'bold 13px sans-serif', fillColor: Color.WHITE, outlineColor: Color.BLACK, outlineWidth: 3, style: LabelStyle.FILL_AND_OUTLINE, showBackground: true, backgroundColor: Color.BLACK.withAlpha(0.45), horizontalOrigin: HorizontalOrigin.CENTER, verticalOrigin: VerticalOrigin.CENTER }); this.contourLabels.show = this.options.visible && this.options.showContours && this.options.showContourLabels; this.viewer.scene.primitives.add(this.contourLabels); }
    }
    private replaceWind(samples: WeatherWindSample[]): void { this.windSamples = samples; if (this.windBillboards) this.viewer.scene.primitives.remove(this.windBillboards); if (!this.arrow || !samples.length) return; this.windBillboards = new BillboardCollection(); for (const sample of samples) this.windBillboards.add({ position: Cartesian3.fromDegrees(sample.longitude, sample.latitude, this.options.height + 5), image: this.arrow, rotation: sample.direction, scale: Math.max(0.35, Math.min(1.5, this.options.windScale * (0.6 + sample.speed * 0.08))), color: this.options.windColor, pixelOffset: Cartesian2.ZERO }); this.windBillboards.show = this.options.visible && this.options.showWind; this.viewer.scene.primitives.add(this.windBillboards); }
    private removePrimitives(): void { if (this.fieldPrimitive) this.viewer.scene.primitives.remove(this.fieldPrimitive); if (this.framePrimitive) this.viewer.scene.primitives.remove(this.framePrimitive); if (this.contourPrimitive) this.viewer.scene.primitives.remove(this.contourPrimitive); if (this.contourLabels) this.viewer.scene.primitives.remove(this.contourLabels); if (this.windBillboards) this.viewer.scene.primitives.remove(this.windBillboards); this.fieldPrimitive = undefined; this.framePrimitive = undefined; this.contourPrimitive = undefined; this.contourLabels = undefined; this.windBillboards = undefined; this.windSamples = []; this.texture = undefined; this.viewer.scene.requestRender(); }
    private normalizeFrame(frame: WeatherFrameOptions | undefined): WeatherOptionsState['frame'] { return { show: frame?.show !== false, top: frame?.top !== false, right: frame?.right !== false, bottom: frame?.bottom !== false, left: frame?.left !== false, color: cssColor(frame?.color, Color.WHITE), width: Math.max(0.5, frame?.width ?? 1.5) }; }
    private computeMetadata(grid: WeatherGrid): WeatherLayerMetadata { let min = Number.POSITIVE_INFINITY; let max = Number.NEGATIVE_INFINITY; let valid = 0; for (let i = 0; i < grid.width * grid.height; i += 1) { const value = Number(grid.values[i]); if (!Number.isFinite(value) || (grid.noDataValue !== undefined && value === grid.noDataValue)) continue; min = Math.min(min, value); max = Math.max(max, value); valid += 1; } return { width: grid.width, height: grid.height, bounds: { ...grid.bounds }, min: valid ? min : null, max: valid ? max : null, valid }; }
    private assertAlive(): void { if (this.destroyed) throw new Error('[WeatherLayer] 图层已销毁。'); }
}

export function createWeatherWorker(workerUrl?: string | URL): Worker { return new Worker(workerUrl ? new URL(workerUrl, import.meta.url) : workerUrlFromModule(), { type: 'module' }); }
function workerUrlFromModule(): URL { const moduleUrl = import.meta.url; const directory = moduleUrl.slice(0, moduleUrl.lastIndexOf('/') + 1); const isDev = Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV); return new URL(isDev ? 'weather-worker.ts' : 'weather-worker.js', directory); }
