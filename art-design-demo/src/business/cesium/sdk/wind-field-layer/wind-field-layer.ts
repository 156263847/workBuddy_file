import {
    Cartesian3,
    Cartesian4,
    Color,
    Ellipsoid,
    Matrix4,
    Transforms,
    type Viewer
} from 'cesium';
import { GpgpuWindPrimitive, type GpgpuWindStop, type WindArrowSample } from './gpgpu-wind-primitive';
import type {
    WindColorStop,
    WindFieldBounds,
    WindFieldGrid,
    WindFieldLayerMetadata,
    WindFieldLayerOptions,
    WindFieldLegendStop,
    WindFieldSample
} from './types';

/** 默认风速色标（米/秒），与气象图层组的蓝-青-绿-黄-红渐变一致。 */
const DEFAULT_SPEED_STOPS: WindColorStop[] = [
    { value: 0, color: [0, 120, 255, 220] },
    { value: 5, color: [0, 220, 180, 220] },
    { value: 10, color: [60, 220, 40, 220] },
    { value: 15, color: [255, 220, 0, 230] },
    { value: 20, color: [255, 40, 0, 240] }
];

const DEFAULT_MIN_SPEED = 0;
const DEFAULT_MAX_SPEED = 20;
const DEFAULT_ARROW_SIZE = 28;
const DEFAULT_OPACITY = 0.9;
const DEFAULT_FADE_DISTANCE = 50000;

function finite(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function validateGrid(grid: WindFieldGrid): WindFieldGrid {
    if (!grid || grid.width < 2 || grid.height < 2) throw new RangeError('[WindFieldLayer] 网格尺寸无效。');
    const bounds = grid.bounds;
    if (!bounds || bounds.west >= bounds.east || bounds.south >= bounds.north) throw new RangeError('[WindFieldLayer] bounds 必须满足 west < east 且 south < north。');
    if (!grid.u || grid.u.length < grid.width * grid.height || !grid.v || grid.v.length < grid.width * grid.height) throw new RangeError('[WindFieldLayer] u/v 长度必须与网格一致。');
    return grid;
}

function isNoData(grid: WindFieldGrid, u: number, v: number): boolean {
    if (grid.noDataValue !== undefined && (u === grid.noDataValue || v === grid.noDataValue)) return true;
    return false;
}

function rgba(color: WindColorStop['color']): [number, number, number] {
    if (Array.isArray(color)) {
        const rgb = color as readonly number[];
        return [rgb[0]! / 255, rgb[1]! / 255, rgb[2]! / 255].map((c) => Math.max(0, Math.min(1, c))) as [number, number, number];
    }
    const value = color as string | Color;
    const resolved = value instanceof Color ? Color.clone(value) : (Color.fromCssColorString(value) ?? Color.WHITE);
    return [resolved.red, resolved.green, resolved.blue];
}

function normalizeStops(stops: WindColorStop[]): GpgpuWindStop[] {
    const normalized = stops
        .map((stop) => ({ value: Number(stop.value), color: rgba(stop.color) }))
        .filter((stop) => finite(stop.value))
        .sort((a, b) => a.value - b.value);
    if (normalized.length < 2) throw new RangeError('[WindFieldLayer] colorStops 至少需要两个有效色标。');
    return normalized;
}

/**
 * 风场图层：接收规则网格 u/v 风分量数据，用 GPGPU 实例化点精灵渲染「立体箭头」二维风场。
 * 每个采样点是一个箭头实例，颜色由风速经色标纹理查表得到（图例与气象图层组一致）。
 */
export class WindFieldLayer {
    private readonly viewer: Viewer;
    private readonly state: {
        visible: boolean;
        height: number;
        maxSamples: number;
        minSpeed: number;
        maxSpeed: number;
        arrowSize: number;
        opacity: number;
        fadeDistance: number;
        interpFactor: number;
        mode: '2d' | '3d';
        id: string;
    };
    private readonly colorStops: WindColorStop[];
    private normalizedStops: GpgpuWindStop[];

    private primitive?: GpgpuWindPrimitive;
    private destroyed = false;
    private gridValue?: WindFieldGrid;
    private samplesValue: WindFieldSample[] = [];
    private arrowsValue: WindArrowSample[] = [];
    private metadataValue: WindFieldLayerMetadata | null = null;

    constructor(viewer: Viewer, options: WindFieldLayerOptions = {}) {
        if (!viewer?.scene?.primitives) throw new TypeError('[WindFieldLayer] viewer 必须是有效的 Cesium Viewer。');
        this.viewer = viewer;
        this.state = {
            visible: options.visible !== false,
            height: options.height ?? 1000,
            maxSamples: Math.max(1, Math.floor(options.maxSamples ?? 900)),
            minSpeed: options.minSpeed ?? DEFAULT_MIN_SPEED,
            maxSpeed: options.maxSpeed ?? DEFAULT_MAX_SPEED,
            arrowSize: Math.max(4, options.arrowSize ?? DEFAULT_ARROW_SIZE),
            opacity: Math.max(0, Math.min(1, options.opacity ?? DEFAULT_OPACITY)),
            fadeDistance: Math.max(1, options.fadeDistance ?? DEFAULT_FADE_DISTANCE),
            interpFactor: Math.max(1, Math.min(4, options.interpFactor ?? 1)),
            mode: options.mode ?? '2d',
            id: options.id ?? `wind-field-${Date.now()}`
        };
        if (this.state.minSpeed >= this.state.maxSpeed) throw new RangeError('[WindFieldLayer] minSpeed 必须小于 maxSpeed。');
        this.colorStops = options.colorStops ?? DEFAULT_SPEED_STOPS;
        this.normalizedStops = normalizeStops(this.colorStops);
    }

    get metadata(): WindFieldLayerMetadata | null {
        return this.metadataValue ? { ...this.metadataValue, bounds: { ...this.metadataValue.bounds } } : null;
    }
    get samples(): WindFieldSample[] { return this.samplesValue.map((sample) => ({ ...sample })); }
    get grid(): WindFieldGrid | undefined { return this.gridValue; }
    get show(): boolean { return this.state.visible; }
    set show(value: boolean) { this.setVisible(value); }

    /** 设置风场网格数据：抽稀采样、统计风速并重建实例化箭头图元。 */
    setData(data: WindFieldGrid): this {
        this.assertAlive();
        this.gridValue = validateGrid(data);
        const built = this.buildSamples(this.gridValue);
        this.samplesValue = built.samples;
        this.arrowsValue = built.arrows;
        this.metadataValue = this.computeMetadata(this.gridValue, built.samples);
        this.rebuild();
        console.log(
            `[WindFieldLayer] 风场数据已接收：${this.gridValue.width} x ${this.gridValue.height} 网格，` +
            `${built.arrows.length} 个实例化箭头（速度 ${this.metadataValue.minSpeed}~${this.metadataValue.maxSpeed} m/s）。`,
            { metadata: this.metadataValue, arrows: built.arrows }
        );
        return this;
    }

    setVisible(value: boolean): this {
        this.assertAlive();
        this.state.visible = Boolean(value);
        this.apply();
        return this;
    }

    setOpacity(opacity: number): this {
        this.assertAlive();
        this.state.opacity = Math.max(0, Math.min(1, opacity));
        this.primitive?.setOpacity(this.state.opacity);
        return this;
    }

    setArrowSize(size: number): this {
        this.assertAlive();
        this.state.arrowSize = Math.max(4, size);
        this.primitive?.setArrowSize(this.state.arrowSize);
        return this;
    }

    setFadeDistance(distance: number): this {
        this.assertAlive();
        this.state.fadeDistance = Math.max(1, distance);
        this.primitive?.setFadeDistance(this.state.fadeDistance);
        return this;
    }

    /** 开启/关闭风场动画（箭头沿风向流动）。 */
    setAnimate(animate: boolean): this {
        this.assertAlive();
        this.primitive?.setAnimate(animate);
        return this;
    }

    /** 设置动画播放速度倍率（0.1 ~ 5.0）。 */
    setSpeedMultiplier(multiplier: number): this {
        this.assertAlive();
        this.primitive?.setSpeedMultiplier(multiplier);
        return this;
    }

    /** 设置插值因子（1~4），重新采样并重建箭头图元。 */
    setInterpFactor(factor: number): this {
        this.assertAlive();
        this.state.interpFactor = Math.max(1, Math.min(4, Math.round(factor)));
        if (this.gridValue) {
            const built = this.buildSamples(this.gridValue);
            this.samplesValue = built.samples;
            this.arrowsValue = built.arrows;
            this.metadataValue = this.computeMetadata(this.gridValue, built.samples);
            this.rebuild();
        }
        return this;
    }

    setMode(mode: '2d' | '3d'): this {
        this.assertAlive();
        if (mode !== this.state.mode) {
            this.state.mode = mode;
            this.rebuild();
        }
        return this;
    }

    setMaxSamples(count: number): this {
        this.assertAlive();
        const clamped = Math.max(100, Math.min(5000, Math.floor(count)));
        if (clamped !== this.state.maxSamples) {
            this.state.maxSamples = clamped;
            if (this.gridValue) {
                const built = this.buildSamples(this.gridValue);
                this.samplesValue = built.samples;
                this.arrowsValue = built.arrows;
                this.metadataValue = this.computeMetadata(this.gridValue, built.samples);
                this.rebuild();
            }
        }
        return this;
    }

    /** 设置风速色标（value → color），实时重建箭头图元。 */
    setColorStops(stops: WindColorStop[]): this {
        this.assertAlive();
        this.normalizedStops = normalizeStops(stops);
        this.rebuild();
        return this;
    }

    /** 设置色标风速范围，实时重建箭头图元。 */
    setSpeedRange(minSpeed: number, maxSpeed: number): this {
        this.assertAlive();
        if (minSpeed >= maxSpeed) throw new RangeError('[WindFieldLayer] minSpeed 必须小于 maxSpeed。');
        this.state.minSpeed = minSpeed;
        this.state.maxSpeed = maxSpeed;
        this.rebuild();
        return this;
    }

    /** 设置3D箭头显示/隐藏 */
    setArrowVisible(visible: boolean): this {
        this.assertAlive();
        if (this.primitive) {
            this.primitive.show = visible;
        }
        return this;
    }

    /** 图例色标（供 UI 绘制速度色带）。 */
    getLegend(): WindFieldLegendStop[] {
        return this.normalizedStops.map((stop) => ({
            value: stop.value,
            color: `rgb(${Math.round(stop.color[0] * 255)}, ${Math.round(stop.color[1] * 255)}, ${Math.round(stop.color[2] * 255)})`
        }));
    }

    clear(): this {
        this.assertAlive();
        this.gridValue = undefined;
        this.samplesValue = [];
        this.arrowsValue = [];
        this.metadataValue = null;
        this.rebuild();
        return this;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        if (this.primitive) {
            this.viewer.scene.primitives.remove(this.primitive);
            this.primitive = undefined;
        }
        this.gridValue = undefined;
        this.samplesValue = [];
        this.arrowsValue = [];
        this.metadataValue = null;
    }

    // ── 内部实现 ─────────────────────────────────────────

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[WindFieldLayer] 图层已销毁。');
    }

    private rebuild(): void {
        if (this.primitive) {
            this.viewer.scene.primitives.remove(this.primitive);
            this.primitive = undefined;
        }
        if (this.arrowsValue.length === 0) return;
        this.primitive = new GpgpuWindPrimitive({
            samples: this.arrowsValue,
            minSpeed: this.state.minSpeed,
            maxSpeed: this.state.maxSpeed,
            stops: this.normalizedStops,
            arrowSize: this.state.arrowSize,
            opacity: this.state.opacity,
            fadeDistance: this.state.fadeDistance,
            mode: this.state.mode
        });
        this.viewer.scene.primitives.add(this.primitive);
        this.apply();
    }

    private apply(): void {
        if (this.primitive) this.primitive.show = this.state.visible;
    }

    private buildSamples(grid: WindFieldGrid): { samples: WindFieldSample[]; arrows: WindArrowSample[] } {
        const stride = Math.max(1, Math.ceil(Math.sqrt((grid.width * grid.height) / this.state.maxSamples)));
        const samples: WindFieldSample[] = [];
        const arrows: WindArrowSample[] = [];
        const matrix = new Matrix4();
        const column = new Cartesian4();
        const east = new Cartesian3();
        const north = new Cartesian3();
        
        // 插值因子：在每个网格单元内生成更多粒子
        const interpFactor = this.state.interpFactor; // 每个网格单元内插值 interpFactor x interpFactor 个粒子
        
        for (let y = 0; y < grid.height; y += stride) {
            for (let x = 0; x < grid.width; x += stride) {
                // 获取当前网格点的值
                const u00 = Number(grid.u[y * grid.width + x]);
                const v00 = Number(grid.v[y * grid.width + x]);
                
                // 获取相邻网格点的值（用于插值）
                const x1 = Math.min(x + stride, grid.width - 1);
                const y1 = Math.min(y + stride, grid.height - 1);
                const u10 = Number(grid.u[y * grid.width + x1]);
                const v10 = Number(grid.v[y * grid.width + x1]);
                const u01 = Number(grid.u[y1 * grid.width + x]);
                const v01 = Number(grid.v[y1 * grid.width + x]);
                const u11 = Number(grid.u[y1 * grid.width + x1]);
                const v11 = Number(grid.v[y1 * grid.width + x1]);
                
                // 在每个网格单元内生成多个插值粒子
                for (let iy = 0; iy < interpFactor; iy++) {
                    for (let ix = 0; ix < interpFactor; ix++) {
                        const fx = ix / interpFactor;
                        const fy = iy / interpFactor;
                        
                        // 双线性插值
                        const u = u00 * (1 - fx) * (1 - fy) + u10 * fx * (1 - fy) + u01 * (1 - fx) * fy + u11 * fx * fy;
                        const v = v00 * (1 - fx) * (1 - fy) + v10 * fx * (1 - fy) + v01 * (1 - fx) * fy + v11 * fx * fy;
                        
                        if (!finite(u) || !finite(v) || isNoData(grid, u, v)) continue;
                        const speed = Math.sqrt(u * u + v * v);
                        if (speed < 1e-6) continue;
                        
                        const longitude = grid.bounds.west + ((x + fx * stride) / Math.max(1, grid.width - 1)) * (grid.bounds.east - grid.bounds.west);
                        const latitude = grid.bounds.north - ((y + fy * stride) / Math.max(1, grid.height - 1)) * (grid.bounds.north - grid.bounds.south);
                        samples.push({ longitude, latitude, u, v, speed, direction: Math.atan2(u, v) });

                        const position = Cartesian3.fromDegrees(longitude, latitude, this.state.height);
                        const enu = Transforms.eastNorthUpToFixedFrame(position, Ellipsoid.WGS84, matrix);
                        Matrix4.getColumn(enu, 0, column);
                        east.x = column.x; east.y = column.y; east.z = column.z;
                        Matrix4.getColumn(enu, 1, column);
                        north.x = column.x; north.y = column.y; north.z = column.z;
                        const direction = Cartesian3.normalize(
                            new Cartesian3(east.x * u + north.x * v, east.y * u + north.y * v, east.z * u + north.z * v),
                            new Cartesian3()
                        );
                        arrows.push({ position, direction, speed });
                    }
                }
            }
        }
        return { samples, arrows };
    }

    private computeMetadata(grid: WindFieldGrid, samples: WindFieldSample[]): WindFieldLayerMetadata {
        let valid = 0;
        let minSpeed = Number.POSITIVE_INFINITY;
        let maxSpeed = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < grid.width * grid.height; i += 1) {
            const u = Number(grid.u[i]);
            const v = Number(grid.v[i]);
            if (!finite(u) || !finite(v) || isNoData(grid, u, v)) continue;
            valid += 1;
            const speed = Math.sqrt(u * u + v * v);
            minSpeed = Math.min(minSpeed, speed);
            maxSpeed = Math.max(maxSpeed, speed);
        }
        const bounds: WindFieldBounds = { ...grid.bounds };
        return {
            width: grid.width,
            height: grid.height,
            bounds,
            valid,
            minSpeed: valid ? minSpeed : null,
            maxSpeed: valid ? maxSpeed : null,
            samples: samples.length
        };
    }
}
