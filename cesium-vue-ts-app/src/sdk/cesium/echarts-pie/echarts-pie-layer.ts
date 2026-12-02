import {
    BoundingSphere,
    Cartesian2,
    Cartesian3,
    HeadingPitchRange,
    SceneTransforms,
    Viewer
} from 'cesium';
import { PieChart } from 'echarts/charts';
import { GraphicComponent, TooltipComponent } from 'echarts/components';
import { init, use, type ECharts, type EChartsCoreOption } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';

use([PieChart, GraphicComponent, TooltipComponent, CanvasRenderer]);

export interface EchartsPieSegment {
    name: string;
    value: number;
    color?: string;
}

export interface EchartsPieDatum {
    id: string;
    name: string;
    longitude: number;
    latitude: number;
    height?: number;
    /** 圆环中心值；未传时自动汇总所有分段。 */
    total?: number;
    unit?: string;
    segments: EchartsPieSegment[];
    properties?: Record<string, unknown>;
}

export interface EchartsPieSelectEvent {
    datum: EchartsPieDatum;
    segment?: EchartsPieSegment;
}

export interface EchartsPieLayerOptions {
    data?: EchartsPieDatum[];
    show?: boolean;
    clusterEnabled?: boolean;
    /** 两个图表中心小于此屏幕像素距离时聚合。 */
    clusterPixelRange?: number;
    size?: number;
    innerRadius?: string;
    outerRadius?: string;
    centerBackgroundColor?: string;
    palette?: string[];
    hideBehindGlobe?: boolean;
    zIndex?: number;
    onClick?: (event: EchartsPieSelectEvent) => void;
}

interface PieEntry {
    data: EchartsPieDatum;
    position: Cartesian3;
    element: HTMLDivElement;
    chart: ECharts;
}

interface ClusterEntry {
    element: HTMLButtonElement;
}

interface ScreenEntry {
    entry: PieEntry;
    point: Cartesian2;
}

const DEFAULT_PALETTE = ['#334b5c', '#42a5b3', '#e07a5f', '#d1495b', '#f2cc8f'];
const HIDDEN_TRANSFORM = 'translate3d(-100000px,-100000px,0)';
const STYLE_ID = 'wmcs-echarts-pie-layer-styles';

/**
 * 将 ECharts 环形饼图锚定到 Cesium 经纬度，并按屏幕距离动态聚合。
 * 适用于几十至数百个需要 tooltip 的业务统计点；超大数据量应改用 Billboard。
 */
export class EchartsPieLayer {
    private readonly viewer: Viewer;
    private readonly root: HTMLDivElement;
    private readonly entries = new Map<string, PieEntry>();
    private readonly clusters = new Map<string, ClusterEntry>();
    private readonly removePostRender: () => void;
    private readonly size: number;
    private readonly innerRadius: string;
    private readonly outerRadius: string;
    private readonly centerBackgroundColor: string;
    private readonly palette: string[];
    private readonly hideBehindGlobe: boolean;
    private readonly onClick?: (event: EchartsPieSelectEvent) => void;
    private visible: boolean;
    private clustering: boolean;
    private clusterPixelRange: number;
    private destroyed = false;

    constructor(viewer: Viewer, options: EchartsPieLayerOptions = {}) {
        if (typeof document === 'undefined') throw new Error('[EchartsPieLayer] Browser DOM is required.');
        if (viewer.isDestroyed()) throw new Error('[EchartsPieLayer] Cannot attach to a destroyed Viewer.');
        this.viewer = viewer;
        this.visible = options.show ?? true;
        this.clustering = options.clusterEnabled ?? false;
        this.clusterPixelRange = positiveNumber(options.clusterPixelRange, 96, 'clusterPixelRange');
        this.size = positiveNumber(options.size, 100, 'size');
        this.innerRadius = options.innerRadius ?? '60%';
        this.outerRadius = options.outerRadius ?? '80%';
        this.centerBackgroundColor = options.centerBackgroundColor ?? '#ffffff';
        this.palette = options.palette?.length ? [...options.palette] : [...DEFAULT_PALETTE];
        this.hideBehindGlobe = options.hideBehindGlobe ?? true;
        this.onClick = options.onClick;

        ensureStyles(document);
        ensureContainerPosition(viewer.container as HTMLElement);
        this.root = document.createElement('div');
        this.root.className = 'wmcs-echarts-pie-layer';
        this.root.style.zIndex = String(options.zIndex ?? 1000);
        this.root.hidden = !this.visible;
        (viewer.container as HTMLElement).appendChild(this.root);
        this.removePostRender = viewer.scene.postRender.addEventListener(this.updateFrame);
        if (options.data) this.setData(options.data);
    }

    get show(): boolean { return this.visible; }
    set show(value: boolean) { this.setShow(value); }
    get clusterEnabled(): boolean { return this.clustering; }
    set clusterEnabled(value: boolean) { this.setClusterEnabled(value); }
    get count(): number { return this.entries.size; }
    get isDestroyed(): boolean { return this.destroyed; }

    setData(data: EchartsPieDatum[]): void {
        this.assertAlive();
        validateUniqueIds(data);
        this.clear();
        for (const datum of data) this.add(datum);
        this.requestRender();
    }

    add(datum: EchartsPieDatum): void {
        this.assertAlive();
        validateDatum(datum);
        if (this.entries.has(datum.id)) throw new Error(`[EchartsPieLayer] Duplicate id "${datum.id}".`);
        this.entries.set(datum.id, this.createEntry(datum));
        this.requestRender();
    }

    upsert(datum: EchartsPieDatum): void {
        this.assertAlive();
        validateDatum(datum);
        const current = this.entries.get(datum.id);
        if (!current) {
            this.add(datum);
            return;
        }
        current.data = copyDatum(datum);
        current.position = toCartesian(datum);
        current.chart.setOption(this.createChartOption(current.data), true);
        this.requestRender();
    }

    remove(id: string): boolean {
        this.assertAlive();
        const entry = this.entries.get(id);
        if (!entry) return false;
        entry.chart.dispose();
        entry.element.remove();
        this.entries.delete(id);
        this.requestRender();
        return true;
    }

    clear(): void {
        this.assertAlive();
        for (const entry of this.entries.values()) {
            entry.chart.dispose();
            entry.element.remove();
        }
        this.entries.clear();
        this.clearClusters();
        this.requestRender();
    }

    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        this.root.hidden = !show;
        this.requestRender();
    }

    setClusterEnabled(enabled: boolean): void {
        this.assertAlive();
        this.clustering = enabled;
        if (!enabled) this.clearClusters();
        this.requestRender();
    }

    setClusterPixelRange(pixelRange: number): void {
        this.assertAlive();
        this.clusterPixelRange = positiveNumber(pixelRange, 96, 'clusterPixelRange');
        this.requestRender();
    }

    destroy(): void {
        if (this.destroyed) return;
        this.removePostRender();
        for (const entry of this.entries.values()) entry.chart.dispose();
        this.entries.clear();
        this.clearClusters();
        this.root.remove();
        this.destroyed = true;
    }

    private createEntry(datum: EchartsPieDatum): PieEntry {
        const data = copyDatum(datum);
        const element = document.createElement('div');
        element.className = 'wmcs-echarts-pie-layer__item';
        element.dataset.pieId = data.id;
        element.style.width = `${this.size}px`;
        element.style.height = `${this.size}px`;
        element.style.setProperty('--wmcs-echarts-pie-center', this.centerBackgroundColor);
        element.setAttribute('aria-label', `${data.name}统计饼图`);
        this.root.appendChild(element);

        const chart = init(element, undefined, { renderer: 'canvas', width: this.size, height: this.size });
        const entry: PieEntry = { data, position: toCartesian(data), element, chart };
        chart.setOption(this.createChartOption(data));
        chart.on('click', (params: { dataIndex?: number }) => {
            const segment = params.dataIndex === undefined ? undefined : entry.data.segments[params.dataIndex];
            this.onClick?.({ datum: copyDatum(entry.data), segment: segment ? { ...segment } : undefined });
        });
        return entry;
    }

    private createChartOption(datum: EchartsPieDatum): EChartsCoreOption {
        const total = datum.total ?? datum.segments.reduce((sum, segment) => sum + segment.value, 0);
        const unit = datum.unit ?? '';
        return {
            animation: false,
            color: datum.segments.map(
                (segment, index) => segment.color ?? this.palette[index % this.palette.length]!
            ),
            tooltip: {
                trigger: 'item',
                appendToBody: true,
                backgroundColor: 'rgba(31, 42, 52, 0.92)',
                borderColor: 'rgba(255,255,255,.2)',
                textStyle: { color: '#ffffff', fontSize: 12 },
                formatter: (params: { seriesName?: string; name?: string; value?: number; percent?: number }) =>
                    `${params.seriesName ?? datum.name}<br/>${params.name ?? ''}: ${formatNumber(params.value ?? 0)}${unit}<br/>占比: ${params.percent ?? 0}%`
            },
            graphic: [{
                type: 'text',
                left: 'center',
                top: 'center',
                silent: true,
                style: {
                    text: `${formatNumber(total)}\n${unit}`,
                    fill: '#25313b',
                    fontSize: 13,
                    fontWeight: 700,
                    lineHeight: 16,
                    textAlign: 'center',
                    textVerticalAlign: 'middle'
                }
            }],
            series: [{
                name: datum.name,
                type: 'pie',
                radius: [this.innerRadius, this.outerRadius],
                center: ['50%', '50%'],
                avoidLabelOverlap: false,
                label: { show: false },
                labelLine: { show: false },
                emphasis: { scale: true, scaleSize: 4 },
                data: datum.segments.map((segment) => ({ name: segment.name, value: segment.value }))
            }]
        };
    }

    private readonly updateFrame = (): void => {
        if (this.destroyed || !this.visible) return;
        const canvasRect = this.viewer.scene.canvas.getBoundingClientRect();
        const containerRect = (this.viewer.container as HTMLElement).getBoundingClientRect();
        const offsetX = canvasRect.left - containerRect.left;
        const offsetY = canvasRect.top - containerRect.top;
        const visible: ScreenEntry[] = [];

        for (const entry of this.entries.values()) {
            if (this.hideBehindGlobe && !isPointVisible(this.viewer, entry.position)) {
                hide(entry.element);
                continue;
            }
            const projected = projectToCanvas(this.viewer, entry.position);
            if (!projected || !isInsideCanvas(projected, canvasRect.width, canvasRect.height, this.size)) {
                hide(entry.element);
                continue;
            }
            visible.push({ entry, point: new Cartesian2(projected.x + offsetX, projected.y + offsetY) });
        }

        if (!this.clustering) {
            this.clearClusters();
            for (const item of visible) positionElement(item.entry.element, item.point);
            return;
        }
        this.renderClusters(visible);
    };

    private renderClusters(entries: ScreenEntry[]): void {
        const groups = clusterByDistance(entries, this.clusterPixelRange);
        const activeKeys = new Set<string>();
        for (const group of groups) {
            if (group.length === 1) {
                const singleton = group[0]!;
                positionElement(singleton.entry.element, singleton.point);
                continue;
            }
            for (const item of group) hide(item.entry.element);
            const ids = group.map((item) => item.entry.data.id).sort();
            const key = ids.join('|');
            activeKeys.add(key);
            const center = group.reduce(
                (sum, item) => new Cartesian2(sum.x + item.point.x, sum.y + item.point.y),
                new Cartesian2()
            );
            center.x /= group.length;
            center.y /= group.length;
            const cluster = this.clusters.get(key) ?? this.createCluster(key, ids);
            cluster.element.textContent = String(group.length);
            cluster.element.setAttribute('aria-label', `${group.length} 个统计点`);
            positionElement(cluster.element, center);
        }
        for (const [key, cluster] of this.clusters) {
            if (activeKeys.has(key)) continue;
            cluster.element.remove();
            this.clusters.delete(key);
        }
    }

    private createCluster(key: string, ids: string[]): ClusterEntry {
        const element = document.createElement('button');
        element.type = 'button';
        element.className = 'wmcs-echarts-pie-layer__cluster';
        element.title = '点击放大聚合区域';
        element.addEventListener('click', () => this.zoomToMembers(ids));
        this.root.appendChild(element);
        const cluster = { element };
        this.clusters.set(key, cluster);
        return cluster;
    }

    private zoomToMembers(ids: string[]): void {
        const positions = ids
            .map((id) => this.entries.get(id)?.position)
            .filter((position): position is Cartesian3 => Boolean(position));
        if (!positions.length) return;
        const sphere = BoundingSphere.fromPoints(positions);
        const offset = new HeadingPitchRange(0, -Math.PI / 2, Math.max(sphere.radius * 3, 50_000));
        void this.viewer.camera.flyToBoundingSphere(sphere, { duration: 0.7, offset });
    }

    private clearClusters(): void {
        for (const cluster of this.clusters.values()) cluster.element.remove();
        this.clusters.clear();
    }

    private requestRender(): void { this.viewer.scene.requestRender(); }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[EchartsPieLayer] The layer has been destroyed.');
    }
}

function clusterByDistance(entries: ScreenEntry[], range: number): ScreenEntry[][] {
    const groups: ScreenEntry[][] = [];
    const unvisited = new Set(entries);
    for (const seed of entries) {
        if (!unvisited.delete(seed)) continue;
        const group = [seed];
        for (let index = 0; index < group.length; index += 1) {
            const current = group[index]!;
            for (const candidate of Array.from(unvisited)) {
                if (Cartesian2.distance(current.point, candidate.point) > range) continue;
                unvisited.delete(candidate);
                group.push(candidate);
            }
        }
        groups.push(group);
    }
    return groups;
}

function positionElement(element: HTMLElement, point: Cartesian2): void {
    element.hidden = false;
    element.style.transform = `translate3d(${point.x}px,${point.y}px,0) translate(-50%,-50%)`;
}

function hide(element: HTMLElement): void {
    element.hidden = true;
    element.style.transform = HIDDEN_TRANSFORM;
}

function projectToCanvas(viewer: Viewer, position: Cartesian3): Cartesian2 | undefined {
    const transforms = SceneTransforms as unknown as {
        worldToWindowCoordinates?: (scene: typeof viewer.scene, value: Cartesian3) => Cartesian2 | undefined;
        wgs84ToWindowCoordinates?: (scene: typeof viewer.scene, value: Cartesian3) => Cartesian2 | undefined;
    };
    return transforms.worldToWindowCoordinates?.(viewer.scene, position)
        ?? transforms.wgs84ToWindowCoordinates?.(viewer.scene, position);
}

const surfaceScratch = new Cartesian3();
const normalScratch = new Cartesian3();
const toCameraScratch = new Cartesian3();

function isPointVisible(viewer: Viewer, position: Cartesian3): boolean {
    const ellipsoid = viewer.scene.globe.ellipsoid;
    const surface = ellipsoid.scaleToGeodeticSurface(position, surfaceScratch);
    if (!surface) return true;
    const normal = ellipsoid.geodeticSurfaceNormal(surface, normalScratch);
    const toCamera = Cartesian3.subtract(viewer.camera.positionWC, surface, toCameraScratch);
    return Cartesian3.dot(normal, toCamera) > 0;
}

function isInsideCanvas(point: Cartesian2, width: number, height: number, margin: number): boolean {
    return point.x >= -margin && point.x <= width + margin
        && point.y >= -margin && point.y <= height + margin;
}

function toCartesian(datum: EchartsPieDatum): Cartesian3 {
    return Cartesian3.fromDegrees(datum.longitude, datum.latitude, datum.height ?? 0);
}

function copyDatum(datum: EchartsPieDatum): EchartsPieDatum {
    return {
        ...datum,
        segments: datum.segments.map((segment) => ({ ...segment })),
        properties: datum.properties ? { ...datum.properties } : undefined
    };
}

function validateUniqueIds(data: EchartsPieDatum[]): void {
    const ids = new Set<string>();
    for (const datum of data) {
        validateDatum(datum);
        if (ids.has(datum.id)) throw new Error(`[EchartsPieLayer] Duplicate id "${datum.id}".`);
        ids.add(datum.id);
    }
}

function validateDatum(datum: EchartsPieDatum): void {
    if (!datum.id?.trim()) throw new TypeError('[EchartsPieLayer] datum.id is required.');
    if (!datum.name?.trim()) throw new TypeError(`[EchartsPieLayer] datum.name is required for "${datum.id}".`);
    if (!Number.isFinite(datum.longitude) || datum.longitude < -180 || datum.longitude > 180) {
        throw new RangeError(`[EchartsPieLayer] longitude must be between -180 and 180 for "${datum.id}".`);
    }
    if (!Number.isFinite(datum.latitude) || datum.latitude < -90 || datum.latitude > 90) {
        throw new RangeError(`[EchartsPieLayer] latitude must be between -90 and 90 for "${datum.id}".`);
    }
    if (!datum.segments.length) throw new RangeError(`[EchartsPieLayer] segments cannot be empty for "${datum.id}".`);
    for (const segment of datum.segments) {
        if (!segment.name?.trim() || !Number.isFinite(segment.value) || segment.value < 0) {
            throw new RangeError(`[EchartsPieLayer] segment name and non-negative value are required for "${datum.id}".`);
        }
    }
}

function positiveNumber(value: number | undefined, fallback: number, name: string): number {
    const resolved = value ?? fallback;
    if (!Number.isFinite(resolved) || resolved <= 0) throw new RangeError(`[EchartsPieLayer] ${name} must be positive.`);
    return resolved;
}

function formatNumber(value: number): string {
    return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value);
}

function ensureContainerPosition(container: HTMLElement): void {
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
}

function ensureStyles(documentRef: Document): void {
    if (documentRef.getElementById(STYLE_ID)) return;
    const style = documentRef.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `.wmcs-echarts-pie-layer{position:absolute;z-index:1000;inset:0;overflow:hidden;pointer-events:none}.wmcs-echarts-pie-layer__item{position:absolute;top:0;left:0;border-radius:50%;background:radial-gradient(circle,var(--wmcs-echarts-pie-center,#fff) 0 52%,transparent 53%);filter:drop-shadow(0 4px 7px rgb(0 0 0 / 32%));pointer-events:auto;will-change:transform}.wmcs-echarts-pie-layer__cluster{position:absolute;top:0;left:0;display:grid;width:42px;height:42px;padding:0;place-items:center;border:2px solid rgb(255 255 255 / 82%);border-radius:50%;color:#fff;background:#43ad67;box-shadow:0 0 0 7px rgb(67 173 103 / 24%),0 5px 12px rgb(0 0 0 / 35%);cursor:pointer;pointer-events:auto;font:700 14px/1 system-ui,sans-serif;will-change:transform}.wmcs-echarts-pie-layer__cluster:hover{background:#2e9251}.wmcs-echarts-pie-layer__cluster:focus-visible{outline:2px solid #fff;outline-offset:3px}.wmcs-echarts-pie-layer [hidden]{display:none!important}`;
    documentRef.head.appendChild(style);
}
