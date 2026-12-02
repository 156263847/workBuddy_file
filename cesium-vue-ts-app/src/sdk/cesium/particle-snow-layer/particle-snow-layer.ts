import { Color, type Viewer } from 'cesium';
import { GpgpuSnowPrimitive } from './gpgpu-snow-primitive';
import type { ParticleSnowLayerOptions, ParticleSnowLayerState, ParticleSnowRegion } from './types';

const DEFAULTS = {
    height: 2000,
    minHeight: 0,
    particleCount: 30000,
    fallSpeed: 80,
    flakeSize: 6,
    windEast: 0,
    windNorth: 0,
    swayAmplitude: 8,
    swayFrequency: 1.2,
    opacity: 0.85,
    fadeDistance: 50000
} as const;

/** 默认降雪区域半边长（米）：不传 region 时，生成以相机为中心的矩形区域。 */
const DEFAULT_REGION_HALF_SIZE = 3000;

/** 默认雪花颜色：白色。 */
const DEFAULT_COLOR = '#ffffff';

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function cssColor(value: string | Color | undefined, fallback: Color): Color {
    if (value instanceof Color) return Color.clone(value);
    if (typeof value === 'string') return Color.fromCssColorString(value) ?? Color.clone(fallback);
    return Color.clone(fallback);
}

function normalizeRegion(region: ParticleSnowRegion): ParticleSnowRegion {
    if (region.type === 'circle') {
        const lon = clamp(region.lon, -180, 180);
        const lat = clamp(region.lat, -90, 90);
        const radius = Math.max(1, region.radius);
        if (region.radius <= 0) {
            throw new RangeError('[ParticleSnowLayer] circle 区域 radius 必须大于 0。');
        }
        return { type: 'circle', lon, lat, radius };
    }
    const minLon = clamp(region.minLon, -180, 180);
    const maxLon = clamp(region.maxLon, -180, 180);
    const minLat = clamp(region.minLat, -90, 90);
    const maxLat = clamp(region.maxLat, -90, 90);
    if (minLon >= maxLon || minLat >= maxLat) {
        throw new RangeError('[ParticleSnowLayer] bbox 区域必须满足 minLon < maxLon 且 minLat < maxLat。');
    }
    return { type: 'bbox', minLon, minLat, maxLon, maxLat };
}

/** 以给定经纬度为中心，生成边长约 2 × DEFAULT_REGION_HALF_SIZE 米的默认矩形降雪区域。 */
function defaultBBoxRegion(lon: number, lat: number): ParticleSnowRegion {
    const metersPerDegree = 111320;
    const halfLat = DEFAULT_REGION_HALF_SIZE / metersPerDegree;
    const halfLon = DEFAULT_REGION_HALF_SIZE / (metersPerDegree * Math.max(0.001, Math.cos((lat * Math.PI) / 180)));
    return {
        type: 'bbox',
        minLon: lon - halfLon,
        minLat: lat - halfLat,
        maxLon: lon + halfLon,
        maxLat: lat + halfLat
    };
}

/**
 * GPGPU 粒子降雪：所有雪花的位置/生命周期都在 GPU 顶点着色器里计算，
 * CPU 每帧只推一个 DrawCommand，可支撑数万~十万级雪花。
 */
export class ParticleSnowLayer {
    private readonly viewer: Viewer;
    private readonly baselineShouldAnimate: boolean;
    private readonly baselineRegion: ParticleSnowRegion;
    private primitive?: GpgpuSnowPrimitive;
    private state: ParticleSnowLayerState;
    private destroyed = false;

    constructor(viewer: Viewer, options: ParticleSnowLayerOptions = {}) {
        if (!viewer?.scene?.primitives) {
            throw new TypeError('[ParticleSnowLayer] viewer 必须是有效的 Cesium Viewer。');
        }
        this.viewer = viewer;
        // 粒子图元依赖时钟推进驱动 u_time；默认 shouldAnimate=false 会停住动画。
        this.baselineShouldAnimate = viewer.clock.shouldAnimate;
        viewer.clock.shouldAnimate = true;
        this.baselineRegion = this.resolveRegion(viewer, options.region);
        this.state = this.normalizeState(options);
        this.rebuild();
        this.apply();
    }

    get options(): ParticleSnowLayerState {
        return {
            ...this.state,
            region: { ...this.state.region },
            color: Color.clone(this.state.color)
        };
    }

    get show(): boolean {
        return this.state.visible;
    }

    set show(value: boolean) {
        this.setVisible(value);
    }

    setVisible(visible: boolean): this {
        this.assertAlive();
        this.state.visible = Boolean(visible);
        this.apply();
        return this;
    }

    /** 粒子数量（雪花数），需要重建图元。 */
    setParticleCount(count: number): this {
        this.assertAlive();
        this.state.particleCount = Math.max(1, Math.floor(count));
        this.rebuild();
        this.apply();
        return this;
    }

    /** 下落速度（米/秒）。 */
    setFallSpeed(speed: number): this {
        this.assertAlive();
        this.state.fallSpeed = Math.max(0, speed);
        this.primitive?.setFallSpeed(this.state.fallSpeed);
        return this;
    }

    /** 雪花直径（米），近处可见六角雪花，实时生效。 */
    setFlakeSize(size: number): this {
        this.assertAlive();
        this.state.flakeSize = Math.max(0, size);
        this.primitive?.setFlakeSize(this.state.flakeSize);
        return this;
    }

    /** 设置风场水平分量（米/秒，东、北方向）。 */
    setWind(east: number, north?: number): this {
        this.assertAlive();
        this.state.windEast = east;
        if (north !== undefined) this.state.windNorth = north;
        this.primitive?.setWind(this.state.windEast, this.state.windNorth);
        return this;
    }

    /** 雪花横向摆动（幅度米、频率弧度/秒）。 */
    setSway(amplitude: number, frequency?: number): this {
        this.assertAlive();
        this.state.swayAmplitude = Math.max(0, amplitude);
        if (frequency !== undefined) this.state.swayFrequency = Math.max(0, frequency);
        this.primitive?.setSway(this.state.swayAmplitude, this.state.swayFrequency);
        return this;
    }

    /** 雪花不透明度 0~1。 */
    setOpacity(opacity: number): this {
        this.assertAlive();
        this.state.opacity = clamp(opacity, 0, 1);
        this.primitive?.setOpacity(this.state.opacity);
        return this;
    }

    /** 雪花颜色。 */
    setColor(color: string | Color): this {
        this.assertAlive();
        this.state.color = cssColor(color, Color.WHITE);
        this.primitive?.setColor(this.state.color);
        return this;
    }

    /** 距离渐隐半径（米）。 */
    setFadeDistance(distance: number): this {
        this.assertAlive();
        this.state.fadeDistance = Math.max(1, distance);
        this.primitive?.setFadeDistance(this.state.fadeDistance);
        return this;
    }

    /** 发射高度上限（米），需要重建图元。 */
    setHeight(height: number): this {
        this.assertAlive();
        this.state.height = Math.max(0, height);
        this.rebuild();
        this.apply();
        return this;
    }

    /** 雪底高度（米），需要重建图元。 */
    setMinHeight(height: number): this {
        this.assertAlive();
        this.state.minHeight = Math.max(0, height);
        this.rebuild();
        this.apply();
        return this;
    }

    /** 设置降雪区域；传 null 恢复构造时的默认区域。 */
    setRegion(region: ParticleSnowRegion | null): this {
        this.assertAlive();
        this.state.region = region ? normalizeRegion(region) : { ...this.baselineRegion };
        this.rebuild();
        this.apply();
        return this;
    }

    /** 一次性更新多个参数。 */
    setOptions(options: ParticleSnowLayerOptions): this {
        this.assertAlive();
        this.state = this.normalizeState({ ...this.state, ...options });
        this.rebuild();
        this.apply();
        return this;
    }

    /** 还原为文档默认值（不改变 visible 与 region）。 */
    reset(): this {
        this.assertAlive();
        this.state.height = DEFAULTS.height;
        this.state.minHeight = DEFAULTS.minHeight;
        this.state.particleCount = DEFAULTS.particleCount;
        this.state.fallSpeed = DEFAULTS.fallSpeed;
        this.state.flakeSize = DEFAULTS.flakeSize;
        this.state.windEast = DEFAULTS.windEast;
        this.state.windNorth = DEFAULTS.windNorth;
        this.state.swayAmplitude = DEFAULTS.swayAmplitude;
        this.state.swayFrequency = DEFAULTS.swayFrequency;
        this.state.opacity = DEFAULTS.opacity;
        this.state.fadeDistance = DEFAULTS.fadeDistance;
        this.state.color = cssColor(undefined, Color.fromCssColorString(DEFAULT_COLOR) ?? Color.WHITE);
        this.rebuild();
        this.apply();
        return this;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        if (this.primitive) {
            // PrimitiveCollection.remove 默认销毁图元
            this.viewer.scene.primitives.remove(this.primitive);
            this.primitive = undefined;
        }
        this.viewer.clock.shouldAnimate = this.baselineShouldAnimate;
    }

    // ── 内部实现 ─────────────────────────────────────────

    private rebuild(): void {
        if (this.primitive) {
            this.viewer.scene.primitives.remove(this.primitive);
            this.primitive = undefined;
        }
        this.primitive = new GpgpuSnowPrimitive({
            region: this.state.region,
            minHeight: this.state.minHeight,
            height: this.state.height,
            particleCount: this.state.particleCount,
            fallSpeed: this.state.fallSpeed,
            flakeSize: this.state.flakeSize,
            windEast: this.state.windEast,
            windNorth: this.state.windNorth,
            swayAmplitude: this.state.swayAmplitude,
            swayFrequency: this.state.swayFrequency,
            color: this.state.color,
            opacity: this.state.opacity,
            fadeDistance: this.state.fadeDistance
        });
        this.viewer.scene.primitives.add(this.primitive);
    }

    private apply(): void {
        if (this.primitive) this.primitive.show = this.state.visible;
    }

    private resolveRegion(viewer: Viewer, region?: ParticleSnowRegion | null): ParticleSnowRegion {
        if (region) return normalizeRegion(region);
        const cartographic = viewer.camera.positionCartographic;
        const lon = cartographic?.longitude !== undefined ? (cartographic.longitude * 180) / Math.PI : 116.39;
        const lat = cartographic?.latitude !== undefined ? (cartographic.latitude * 180) / Math.PI : 39.9;
        return defaultBBoxRegion(lon, lat);
    }

    private normalizeState(options: ParticleSnowLayerOptions): ParticleSnowLayerState {
        return {
            visible: options.visible !== false,
            region: options.region ? normalizeRegion(options.region) : { ...this.baselineRegion },
            height: Math.max(0, options.height ?? DEFAULTS.height),
            minHeight: Math.max(0, options.minHeight ?? DEFAULTS.minHeight),
            particleCount: Math.max(1, Math.floor(options.particleCount ?? DEFAULTS.particleCount)),
            fallSpeed: Math.max(0, options.fallSpeed ?? DEFAULTS.fallSpeed),
            flakeSize: Math.max(0, options.flakeSize ?? DEFAULTS.flakeSize),
            windEast: options.wind?.east ?? DEFAULTS.windEast,
            windNorth: options.wind?.north ?? DEFAULTS.windNorth,
            swayAmplitude: Math.max(0, options.swayAmplitude ?? DEFAULTS.swayAmplitude),
            swayFrequency: Math.max(0, options.swayFrequency ?? DEFAULTS.swayFrequency),
            color: cssColor(options.color, Color.fromCssColorString(DEFAULT_COLOR) ?? Color.WHITE),
            opacity: clamp(options.opacity ?? DEFAULTS.opacity, 0, 1),
            fadeDistance: Math.max(1, options.fadeDistance ?? DEFAULTS.fadeDistance)
        };
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[ParticleSnowLayer] 图层已销毁。');
    }
}

/** 便于示例页面直接创建一套 GPGPU 粒子降雪。 */
export function createParticleSnowDemo(viewer: Viewer, options: ParticleSnowLayerOptions = {}): ParticleSnowLayer {
    return new ParticleSnowLayer(viewer, options);
}
