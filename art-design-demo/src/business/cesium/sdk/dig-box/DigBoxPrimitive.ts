import {
    Cartesian3,
    Cartesian2,
    Color,
    ColorGeometryInstanceAttribute,
    GeometryInstance,
    HorizontalOrigin,
    LabelCollection,
    PolylineColorAppearance,
    PolylineGeometry,
    Primitive,
    VerticalOrigin
} from 'cesium';
import type { DigBoxOptions, DigBoxPoint, DigBoxSceneLike } from './types';

const DEFAULT_OPTIONS = {
    columns: 1, rows: 1, layers: 5, height: 15_000, opacity: 1, width: 1, show: true,
    frameVisibility: { south: false, east: false, north: true, west: true },
    showHeightAxis: true, showHeightLabels: true, heightTickInterval: 3_000, highlightHeights: [4_000, 4_500]
} as const;
type ResolvedOptions = {
    columns: number;
    rows: number;
    layers: number;
    height: number;
    opacity: number;
    width: number;
    show: boolean;
    color?: string | Color;
    frameVisibility: { south: boolean; east: boolean; north: boolean; west: boolean };
    frameColor?: string | Color;
    showHeightAxis: boolean;
    showHeightLabels: boolean;
    heightTickInterval: number;
    highlightHeights: number[];
    highlightColor?: string | Color;
};

function positiveInteger(value: number | undefined, fallback: number, name: string): number {
    const resolved = value ?? fallback;
    if (!Number.isInteger(resolved) || resolved < 1) throw new RangeError(`[DigBoxPrimitive] ${name} 必须为正整数`);
    return resolved;
}
function nonNegative(value: number | undefined, fallback: number, name: string): number {
    const resolved = value ?? fallback;
    if (!Number.isFinite(resolved) || resolved < 0) throw new RangeError(`[DigBoxPrimitive] ${name} 必须为非负数`);
    return resolved;
}
function resolveColor(color: string | Color | undefined, opacity: number): Color {
    const base = typeof color === 'string' ? Color.fromCssColorString(color) : (color?.clone() ?? Color.WHITE.clone());
    return base.withAlpha(base.alpha * opacity);
}

/** 根据四个底面角点绘制三维经纬度坐标网格。 */
export class DigBoxPrimitive {
    private readonly scene: DigBoxSceneLike;
    private primitive?: Primitive;
    private points: [DigBoxPoint, DigBoxPoint, DigBoxPoint, DigBoxPoint];
    private options: ResolvedOptions;
    private readonly labels: LabelCollection;
    private destroyed = false;

    constructor(scene: DigBoxSceneLike, points: readonly DigBoxPoint[], options: DigBoxOptions = {}) {
        this.scene = scene;
        this.points = this.validatePoints(points);
        this.options = this.normalizeOptions(options);
        this.labels = this.scene.primitives.add(new LabelCollection({ show: this.options.show }));
        this.rebuild();
    }
    get show(): boolean { return this.options.show; }
    set show(value: boolean) {
        this.assertAlive();
        this.options.show = Boolean(value);
        if (this.primitive) this.primitive.show = this.options.show;
        this.labels.show = this.options.show;
        this.scene.requestRender?.();
    }
    setPoints(points: readonly DigBoxPoint[]): void { this.assertAlive(); this.points = this.validatePoints(points); this.rebuild(); }
    setOptions(options: DigBoxOptions): void {
        this.assertAlive();
        this.options = this.normalizeOptions({
            ...this.options,
            ...options,
            frameVisibility: { ...this.options.frameVisibility, ...options.frameVisibility }
        });
        this.rebuild();
    }
    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        if (this.primitive) this.scene.primitives.remove(this.primitive);
        this.scene.primitives.remove(this.labels);
        this.labels.removeAll();
        this.primitive = undefined;
        this.scene.requestRender?.();
    }

    private rebuild(): void {
        if (this.primitive) this.scene.primitives.remove(this.primitive);
        this.labels.show = this.options.show;
        const { columns, rows, layers, height, width, opacity, color } = this.options;
        const lineColor = ColorGeometryInstanceAttribute.fromColor(resolveColor(color, opacity));
        const frameColor = ColorGeometryInstanceAttribute.fromColor(resolveColor(this.options.frameColor ?? color, opacity));
        const highlightColor = ColorGeometryInstanceAttribute.fromColor(resolveColor(this.options.highlightColor ?? '#ff3030', opacity));
        const instances: GeometryInstance[] = [];
        for (let layer = 0; layer <= layers; layer += 1) {
            const z = layer * height / layers;
            for (let row = 0; row <= rows; row += 1) {
                const v = row / rows;
                if ((row === 0 && !this.options.frameVisibility.south) || (row === rows && !this.options.frameVisibility.north)) continue;
                instances.push(this.lineInstance(this.edgePoints('u', v, z, columns), width, lineColor));
            }
            for (let column = 0; column <= columns; column += 1) {
                const u = column / columns;
                if ((column === 0 && !this.options.frameVisibility.west) || (column === columns && !this.options.frameVisibility.east)) continue;
                instances.push(this.lineInstance(this.edgePoints('v', u, z, rows), width, lineColor));
            }
        }
        for (let row = 0; row <= rows; row += 1) {
            const v = row / rows;
            for (let column = 0; column <= columns; column += 1) {
                const u = column / columns;
                const isFrame = (row === 0 && this.options.frameVisibility.south)
                    || (row === rows && this.options.frameVisibility.north)
                    || (column === 0 && this.options.frameVisibility.west)
                    || (column === columns && this.options.frameVisibility.east);
                if (isFrame || (row > 0 && row < rows && column > 0 && column < columns)) {
                    instances.push(this.lineInstance([this.interpolatePoint(u, v, 0), this.interpolatePoint(u, v, height)], width, isFrame ? frameColor : lineColor));
                }
            }
        }
        for (const layerHeight of this.options.highlightHeights) {
            if (layerHeight < 0 || layerHeight > height) continue;
            for (const segment of this.frameSegments(layerHeight)) instances.push(this.lineInstance(segment, width, highlightColor));
        }
        this.addHeightAxisInstances(instances, width, lineColor, highlightColor);
        this.primitive = new Primitive({
            geometryInstances: instances,
            appearance: new PolylineColorAppearance({ translucent: opacity < 1 }),
            asynchronous: false,
            allowPicking: false,
            show: this.options.show
        });
        this.scene.primitives.add(this.primitive);
        this.updateHeightLabels();
        this.scene.requestRender?.();
    }
    private frameSegments(height: number): Cartesian3[][] {
        const corners = [
            this.interpolatePoint(0, 0, height), this.interpolatePoint(1, 0, height),
            this.interpolatePoint(1, 1, height), this.interpolatePoint(0, 1, height)
        ];
        return [
            ['south', corners[0], corners[1]], ['east', corners[1], corners[2]],
            ['north', corners[2], corners[3]], ['west', corners[3], corners[0]]
        ].filter(([side]) => this.options.frameVisibility[side as keyof typeof this.options.frameVisibility])
            .map(([, start, end]) => [start as Cartesian3, end as Cartesian3]);
    }
    private addHeightAxisInstances(
        instances: GeometryInstance[],
        width: number,
        axisColor: ColorGeometryInstanceAttribute,
        highlightColor: ColorGeometryInstanceAttribute
    ): void {
        if (!this.options.showHeightAxis) return;
        const interval = this.options.heightTickInterval;
        const tickHeights: number[] = [];
        for (let value = 0; value <= this.options.height; value += interval) tickHeights.push(value);
        for (const value of this.options.highlightHeights) if (value >= 0 && value <= this.options.height) tickHeights.push(value);
        const uniqueHeights = [...new Set(tickHeights)].sort((a, b) => a - b);
        const axes = [
            { u: 0, v: 0, tickU: 0.035, tickV: 0 },
            { u: 1, v: 1, tickU: -0.035, tickV: 0 }
        ];
        for (const axis of axes) {
            instances.push(this.lineInstance([
                this.interpolatePoint(axis.u, axis.v, 0),
                this.interpolatePoint(axis.u, axis.v, this.options.height)
            ], width, axisColor));
            for (const value of uniqueHeights) {
                const color = this.options.highlightHeights.includes(value) ? highlightColor : axisColor;
                instances.push(this.lineInstance([
                    this.interpolatePoint(axis.u, axis.v, value),
                    this.interpolatePoint(axis.u + axis.tickU, axis.v + axis.tickV, value)
                ], width, color));
            }
        }
    }
    private updateHeightLabels(): void {
        this.labels.removeAll();
        if (!this.options.showHeightLabels) return;
        const interval = this.options.heightTickInterval;
        const heights = new Set<number>();
        for (let value = 0; value <= this.options.height; value += interval) heights.add(value);
        for (const value of this.options.highlightHeights) if (value >= 0 && value <= this.options.height) heights.add(value);
        const labelColor = resolveColor(this.options.color, this.options.opacity);
        const highlightColor = resolveColor(this.options.highlightColor ?? '#ff3030', this.options.opacity);
        for (const height of [...heights].sort((a, b) => a - b)) {
            const emphasized = this.options.highlightHeights.includes(height);
            const color = emphasized ? highlightColor : labelColor;
            for (const side of ['left', 'right'] as const) {
                const anchor = side === 'left' ? this.interpolatePoint(0, 0, height) : this.interpolatePoint(1, 1, height);
                this.labels.add({
                    position: anchor,
                    text: `${(height / 1000).toFixed(height % 1000 === 0 ? 0 : 1)} km`,
                    fillColor: color,
                    font: 'bold 13px sans-serif',
                    horizontalOrigin: side === 'left' ? HorizontalOrigin.RIGHT : HorizontalOrigin.LEFT,
                    verticalOrigin: VerticalOrigin.CENTER,
                    pixelOffset: new Cartesian2(side === 'left' ? -8 : 8, 0)
                });
            }
        }
    }
    private lineInstance(positions: Cartesian3[], width: number, color: ColorGeometryInstanceAttribute): GeometryInstance {
        return new GeometryInstance({ geometry: new PolylineGeometry({ positions, width }), attributes: { color } });
    }
    private edgePoints(axis: 'u' | 'v', fixed: number, height: number, divisions: number): Cartesian3[] {
        const points: Cartesian3[] = [];
        for (let i = 0; i <= divisions; i += 1) {
            const u = i / divisions;
            points.push(axis === 'u' ? this.interpolatePoint(u, fixed, height) : this.interpolatePoint(fixed, u, height));
        }
        return points;
    }
    private interpolatePoint(u: number, v: number, heightOffset: number): Cartesian3 {
        const [p0, p1, p2, p3] = this.points;
        const longitude = (1 - u) * (1 - v) * p0.longitude + u * (1 - v) * p1.longitude + u * v * p2.longitude + (1 - u) * v * p3.longitude;
        const latitude = (1 - u) * (1 - v) * p0.latitude + u * (1 - v) * p1.latitude + u * v * p2.latitude + (1 - u) * v * p3.latitude;
        const baseHeight = (1 - u) * (1 - v) * (p0.height ?? 0) + u * (1 - v) * (p1.height ?? 0) + u * v * (p2.height ?? 0) + (1 - u) * v * (p3.height ?? 0);
        return Cartesian3.fromDegrees(longitude, latitude, baseHeight + heightOffset);
    }
    private validatePoints(points: readonly DigBoxPoint[]): [DigBoxPoint, DigBoxPoint, DigBoxPoint, DigBoxPoint] {
        if (points.length !== 4) throw new TypeError('[DigBoxPrimitive] 必须传入恰好四个角点');
        return points.map((point) => {
            if (!Number.isFinite(point.longitude) || point.longitude < -180 || point.longitude > 180 || !Number.isFinite(point.latitude) || point.latitude < -90 || point.latitude > 90) throw new RangeError('[DigBoxPrimitive] 角点经纬度超出有效范围');
            return { ...point };
        }) as [DigBoxPoint, DigBoxPoint, DigBoxPoint, DigBoxPoint];
    }
    private normalizeOptions(options: DigBoxOptions): ResolvedOptions {
        const normalized = { ...DEFAULT_OPTIONS, ...options,
            columns: positiveInteger(options.columns, DEFAULT_OPTIONS.columns, 'columns'),
            rows: positiveInteger(options.rows, DEFAULT_OPTIONS.rows, 'rows'),
            layers: positiveInteger(options.layers, DEFAULT_OPTIONS.layers, 'layers'),
            height: nonNegative(options.height, DEFAULT_OPTIONS.height, 'height'),
            opacity: options.opacity ?? DEFAULT_OPTIONS.opacity,
            width: options.width ?? DEFAULT_OPTIONS.width,
            show: options.show ?? DEFAULT_OPTIONS.show,
            frameVisibility: { ...DEFAULT_OPTIONS.frameVisibility, ...options.frameVisibility },
            showHeightAxis: options.showHeightAxis ?? DEFAULT_OPTIONS.showHeightAxis,
            showHeightLabels: options.showHeightLabels ?? DEFAULT_OPTIONS.showHeightLabels,
            heightTickInterval: options.heightTickInterval ?? DEFAULT_OPTIONS.heightTickInterval,
            highlightHeights: [...(options.highlightHeights ?? DEFAULT_OPTIONS.highlightHeights)]
        };
        if (normalized.opacity < 0 || normalized.opacity > 1) throw new RangeError('[DigBoxPrimitive] opacity 必须在 0~1');
        if (!Number.isFinite(normalized.width) || normalized.width <= 0) throw new RangeError('[DigBoxPrimitive] width 必须大于 0');
        if (!Number.isFinite(normalized.heightTickInterval) || normalized.heightTickInterval <= 0) throw new RangeError('[DigBoxPrimitive] heightTickInterval 必须大于 0');
        return normalized;
    }
    private assertAlive(): void { if (this.destroyed) throw new Error('[DigBoxPrimitive] 实例已销毁'); }
}

export function createDigBoxPrimitive(scene: DigBoxSceneLike, points: readonly DigBoxPoint[], options?: DigBoxOptions): DigBoxPrimitive {
    return new DigBoxPrimitive(scene, points, options);
}
