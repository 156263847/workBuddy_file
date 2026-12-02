import { Cartesian2, Cartesian3, SceneTransforms, Viewer } from 'cesium';
import { LinesChart, ScatterChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { init, use, type ECharts, type EChartsCoreOption } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';

use([LinesChart, ScatterChart, GridComponent, TooltipComponent, CanvasRenderer]);

/** 地理坐标点，height 使用米。 */
export interface EchartsLinePoint {
    longitude: number;
    latitude: number;
    height?: number;
}

/** 一条带方向效果的地理流线，points 至少包含起点和终点。 */
export interface EchartsLineRoute {
    id: string;
    name: string;
    points: EchartsLinePoint[];
    value?: number;
    color?: string;
    width?: number;
    properties?: Record<string, unknown>;
}

export interface EchartsLinesSelectEvent {
    route: EchartsLineRoute;
    point: EchartsLinePoint;
}

export interface EchartsLinesLayerOptions {
    data?: EchartsLineRoute[];
    show?: boolean;
    /** 线条颜色，单条 route.color 优先。 */
    lineColor?: string;
    lineWidth?: number;
    /** 是否显示沿线运动的方向粒子。 */
    animation?: boolean;
    effectPeriod?: number;
    effectTrailLength?: number;
    effectSymbolSize?: number;
    pointSize?: number;
    pointColor?: string;
    tooltip?: boolean;
    hideBehindGlobe?: boolean;
    zIndex?: number;
    onClick?: (event: EchartsLinesSelectEvent) => void;
}

interface ProjectedRoute {
    route: EchartsLineRoute;
    coords: number[][];
    start: number[];
    end: number[];
}

const STYLE_ID = 'wmcs-echarts-lines-layer-styles';

/**
 * 将地理流线投影到 Cesium 画布，并使用 ECharts lines + scatter 绘制。
 * 地图投影负责位置，ECharts 负责视觉效果，因此不依赖 Mars3D。
 */
export class EchartsLinesLayer {
    private readonly viewer: Viewer;
    private readonly root: HTMLDivElement;
    private readonly chart: ECharts;
    private readonly removePostRender: () => void;
    private readonly resizeObserver?: ResizeObserver;
    private readonly onClick?: (event: EchartsLinesSelectEvent) => void;
    private readonly lineColor: string;
    private readonly lineWidth: number;
    private readonly animation: boolean;
    private readonly effectPeriod: number;
    private readonly effectTrailLength: number;
    private readonly effectSymbolSize: number;
    private readonly pointSize: number;
    private readonly pointColor: string;
    private readonly tooltip: boolean;
    private readonly hideBehindGlobe: boolean;
    private visible: boolean;
    private routes: EchartsLineRoute[] = [];
    private destroyed = false;
    private lastFrameKey = '';

    constructor(viewer: Viewer, options: EchartsLinesLayerOptions = {}) {
        if (typeof document === 'undefined') throw new Error('[EchartsLinesLayer] Browser DOM is required.');
        if (viewer.isDestroyed()) throw new Error('[EchartsLinesLayer] Cannot attach to a destroyed Viewer.');
        this.viewer = viewer;
        this.visible = options.show ?? true;
        this.lineColor = options.lineColor ?? '#52d5ff';
        this.lineWidth = positiveNumber(options.lineWidth, 1.5, 'lineWidth');
        this.animation = options.animation ?? true;
        this.effectPeriod = positiveNumber(options.effectPeriod, 4, 'effectPeriod');
        this.effectTrailLength = clamp(options.effectTrailLength ?? 0.25, 0, 1);
        this.effectSymbolSize = positiveNumber(options.effectSymbolSize, 5, 'effectSymbolSize');
        this.pointSize = positiveNumber(options.pointSize, 5, 'pointSize');
        this.pointColor = options.pointColor ?? '#fff3bf';
        this.tooltip = options.tooltip ?? true;
        this.hideBehindGlobe = options.hideBehindGlobe ?? true;
        this.onClick = options.onClick;

        ensureStyles();
        const container = viewer.container as HTMLElement;
        ensureContainerPosition(container);
        this.root = document.createElement('div');
        this.root.className = 'wmcs-echarts-lines-layer';
        this.root.style.zIndex = String(options.zIndex ?? 1000);
        this.root.hidden = !this.visible;
        container.appendChild(this.root);
        this.chart = init(this.root, undefined, {
            renderer: 'canvas',
            width: container.clientWidth,
            height: container.clientHeight
        });
        this.chart.on('click', (params) => {
            const event = params as unknown as { seriesType?: string; data?: { route?: EchartsLineRoute } | null };
            if (event.seriesType !== 'scatter') return;
            const route = event.data?.route;
            const point = route?.points[route.points.length - 1];
            if (route && point) this.onClick?.({ route: copyRoute(route), point: { ...point } });
        });
        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => {
                if (!this.destroyed) this.resize();
            });
            this.resizeObserver.observe(container);
        }
        this.removePostRender = viewer.scene.postRender.addEventListener(this.updateFrame);
        if (options.data) this.setData(options.data);
    }

    get show(): boolean { return this.visible; }
    set show(value: boolean) { this.setShow(value); }
    get count(): number { return this.routes.length; }
    get isDestroyed(): boolean { return this.destroyed; }

    setData(data: EchartsLineRoute[]): void {
        this.assertAlive();
        validateRoutes(data);
        this.routes = data.map(copyRoute);
        this.lastFrameKey = '';
        this.requestRender();
    }

    add(route: EchartsLineRoute): void {
        this.assertAlive();
        validateRoute(route);
        if (this.routes.some((item) => item.id === route.id)) {
            throw new Error(`[EchartsLinesLayer] Duplicate id "${route.id}".`);
        }
        this.routes.push(copyRoute(route));
        this.lastFrameKey = '';
        this.requestRender();
    }

    upsert(route: EchartsLineRoute): void {
        this.assertAlive();
        validateRoute(route);
        const index = this.routes.findIndex((item) => item.id === route.id);
        if (index < 0) this.routes.push(copyRoute(route));
        else this.routes[index] = copyRoute(route);
        this.lastFrameKey = '';
        this.requestRender();
    }

    remove(id: string): boolean {
        this.assertAlive();
        const index = this.routes.findIndex((route) => route.id === id);
        if (index < 0) return false;
        this.routes.splice(index, 1);
        this.lastFrameKey = '';
        this.requestRender();
        return true;
    }

    clear(): void {
        this.assertAlive();
        this.routes = [];
        this.lastFrameKey = '';
        this.requestRender();
    }

    setShow(show: boolean): void {
        this.assertAlive();
        this.visible = show;
        this.root.hidden = !show;
        this.requestRender();
    }

    resize(): void {
        this.assertAlive();
        const container = this.viewer.container as HTMLElement;
        this.chart.resize({ width: container.clientWidth, height: container.clientHeight });
        this.lastFrameKey = '';
        this.requestRender();
    }

    destroy(): void {
        if (this.destroyed) return;
        this.removePostRender();
        this.resizeObserver?.disconnect();
        this.chart.dispose();
        this.root.remove();
        this.destroyed = true;
    }

    private readonly updateFrame = (): void => {
        if (this.destroyed || !this.visible) return;
        const container = this.viewer.container as HTMLElement;
        const canvasRect = this.viewer.scene.canvas.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        const offsetX = canvasRect.left - containerRect.left;
        const offsetY = canvasRect.top - containerRect.top;
        const projected: ProjectedRoute[] = [];

        for (const route of this.routes) {
            const coords: number[][] = [];
            let hidden = false;
            for (const point of route.points) {
                const position = Cartesian3.fromDegrees(point.longitude, point.latitude, point.height ?? 0);
                if (this.hideBehindGlobe && !isPointVisible(this.viewer, position)) {
                    hidden = true;
                    break;
                }
                const screen = projectToCanvas(this.viewer, position);
                if (!screen) {
                    hidden = true;
                    break;
                }
                coords.push([screen.x + offsetX, screen.y + offsetY]);
            }
            if (hidden || coords.length < 2) continue;
            projected.push({ route, coords, start: coords[0]!, end: coords[coords.length - 1]! });
        }

        const frameKey = projected.map((item) => `${item.route.id}:${item.coords.flat().map((value) => value.toFixed(1)).join(',')}`).join('|');
        if (frameKey === this.lastFrameKey) return;
        this.lastFrameKey = frameKey;
        this.chart.setOption(this.createOption(projected, container.clientWidth, container.clientHeight), true);
    };

    private createOption(projected: ProjectedRoute[], width: number, height: number): EChartsCoreOption {
        return {
            animation: this.animation,
            animationDuration: 350,
            animationDurationUpdate: 0,
            grid: { left: 0, right: 0, top: 0, bottom: 0 },
            xAxis: { min: 0, max: width, show: false, type: 'value' },
            yAxis: { min: 0, max: height, show: false, type: 'value', inverse: true },
            tooltip: this.tooltip ? {
                trigger: 'item',
                backgroundColor: 'rgba(8, 22, 34, .94)',
                borderColor: 'rgba(118, 224, 255, .45)',
                textStyle: { color: '#eafaff', fontSize: 12 },
                formatter: (params: { data?: { route?: EchartsLineRoute } }) => {
                    const route = params.data?.route;
                    return route ? `${route.name}<br/>流量：${formatNumber(route.value ?? 0)}` : '';
                }
            } : undefined,
            series: [
                {
                    name: '流线',
                    type: 'lines',
                    coordinateSystem: 'cartesian2d',
                    polyline: true,
                    silent: true,
                    zlevel: 1,
                    lineStyle: { width: this.lineWidth, opacity: 0.78, color: this.lineColor },
                    effect: {
                        show: this.animation,
                        period: this.effectPeriod,
                        trailLength: this.effectTrailLength,
                        symbol: 'circle',
                        symbolSize: this.effectSymbolSize,
                        color: '#fff7d6'
                    },
                    data: projected.map((item) => ({
                        coords: item.coords,
                        route: item.route,
                        lineStyle: { color: item.route.color ?? this.lineColor, width: item.route.width ?? this.lineWidth }
                    }))
                },
                {
                    name: '目的地',
                    type: 'scatter',
                    coordinateSystem: 'cartesian2d',
                    zlevel: 2,
                    symbolSize: this.pointSize,
                    itemStyle: { color: this.pointColor, shadowBlur: 8, shadowColor: this.pointColor },
                    data: projected.map((item) => ({ value: item.end, route: item.route }))
                }
            ]
        };
    }

    private requestRender(): void { this.viewer.scene.requestRender(); }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[EchartsLinesLayer] The layer has been destroyed.');
    }
}

function validateRoutes(routes: EchartsLineRoute[]): void {
    const ids = new Set<string>();
    for (const route of routes) {
        validateRoute(route);
        if (ids.has(route.id)) throw new Error(`[EchartsLinesLayer] Duplicate id "${route.id}".`);
        ids.add(route.id);
    }
}

function validateRoute(route: EchartsLineRoute): void {
    if (!route.id?.trim()) throw new TypeError('[EchartsLinesLayer] route.id is required.');
    if (!route.name?.trim()) throw new TypeError(`[EchartsLinesLayer] route.name is required for "${route.id}".`);
    if (!Array.isArray(route.points) || route.points.length < 2) {
        throw new RangeError(`[EchartsLinesLayer] route.points must contain at least two points for "${route.id}".`);
    }
    route.points.forEach((point) => {
        if (!Number.isFinite(point.longitude) || point.longitude < -180 || point.longitude > 180) {
            throw new RangeError(`[EchartsLinesLayer] longitude must be between -180 and 180 for "${route.id}".`);
        }
        if (!Number.isFinite(point.latitude) || point.latitude < -90 || point.latitude > 90) {
            throw new RangeError(`[EchartsLinesLayer] latitude must be between -90 and 90 for "${route.id}".`);
        }
    });
}

function copyRoute(route: EchartsLineRoute): EchartsLineRoute {
    return { ...route, points: route.points.map((point) => ({ ...point })), properties: route.properties ? { ...route.properties } : undefined };
}

function projectToCanvas(viewer: Viewer, position: Cartesian3): Cartesian2 | undefined {
    const transforms = SceneTransforms as unknown as {
        worldToWindowCoordinates?: (scene: typeof viewer.scene, value: Cartesian3) => Cartesian2 | undefined;
        wgs84ToWindowCoordinates?: (scene: typeof viewer.scene, value: Cartesian3) => Cartesian2 | undefined;
    };
    return transforms.worldToWindowCoordinates?.(viewer.scene, position) ?? transforms.wgs84ToWindowCoordinates?.(viewer.scene, position);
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

function positiveNumber(value: number | undefined, fallback: number, name: string): number {
    const resolved = value ?? fallback;
    if (!Number.isFinite(resolved) || resolved <= 0) throw new RangeError(`[EchartsLinesLayer] ${name} must be positive.`);
    return resolved;
}

function clamp(value: number, min: number, max: number): number { return Math.min(max, Math.max(min, value)); }
function formatNumber(value: number): string { return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value); }
function ensureContainerPosition(container: HTMLElement): void { if (getComputedStyle(container).position === 'static') container.style.position = 'relative'; }

function ensureStyles(): void {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = '.wmcs-echarts-lines-layer{position:absolute;inset:0;overflow:hidden;pointer-events:none}.wmcs-echarts-lines-layer canvas{pointer-events:auto}';
    document.head.appendChild(style);
}
