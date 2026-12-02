import {
    BoundingSphere,
    Cartesian2,
    Cartesian3,
    Cartesian4,
    Color,
    Ellipsoid,
    Matrix4,
    PostProcessStage,
    SceneTransforms,
    Transforms,
    type Viewer
} from 'cesium';
import { LightningBoltPrimitive, type LightningBoltStyle } from './lightning-bolt-primitive';
import { buildBoltVertexData, generateBoltPolylines, type BoltVec3 } from './lightning-bolt';
import type { LightningLayerOptions, LightningLayerState, LightningRegion, LightningStrikeInfo } from './types';

const DEFAULTS = {
    cloudBaseHeight: 1500,
    groundHeight: 0,
    boltCount: 1,
    segments: 96,
    jitter: 0.35,
    branchDepth: 1,
    branches: 3,
    thickness: 1.8,
    glowWidth: 26,
    intensity: 1,
    frequency: 0.15,
    returnStrokes: 3,
    strikeDuration: 0.16,
    screenFlash: 0.35,
    screenFlashRadius: 900,
    screenFlashNear: 2000,
    screenFlashFar: 9000,
    fadeDistance: 40000
} as const;

/** 默认雷击区域半边长（米）：不传 region 时，生成以相机为中心的矩形区域。 */
const DEFAULT_REGION_HALF_SIZE = 3000;

const DEFAULT_COLOR = '#f2f7ff';
const DEFAULT_GLOW_COLOR = '#005eff';

const METERS_PER_DEGREE = 111320;

/** 全屏环境补光：在闪电落点附近做径向衰减叠加，避免整屏均匀发白。 */
const FLASH_SHADER = `
uniform sampler2D colorTexture;
uniform float flash;
uniform vec3 flashColor;
uniform vec2 flashCenter;
uniform float glowRadius;
uniform vec2 viewportSize;
#if __VERSION__ == 300
in vec2 v_textureCoordinates;
#else
varying vec2 v_textureCoordinates;
#endif

void main() {
#if __VERSION__ == 300
    vec4 source = texture(colorTexture, v_textureCoordinates);
#else
    vec4 source = texture2D(colorTexture, v_textureCoordinates);
#endif
    vec2 delta = (v_textureCoordinates - flashCenter) * viewportSize;
    float distance = length(delta) / max(glowRadius, 1.0);
    float falloff = exp(-distance * distance * 2.2);
    float amount = clamp(flash, 0.0, 1.0) * (0.16 + 0.84 * falloff);
    source.rgb = clamp(source.rgb + flashColor * amount, 0.0, 1.0);
#if __VERSION__ == 300
    out_FragColor = source;
#else
    gl_FragColor = source;
#endif
}`;

interface GroundPoint {
    lon: number;
    lat: number;
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function cssColor(value: string | Color | undefined, fallback: Color): Color {
    if (value instanceof Color) return Color.clone(value);
    if (typeof value === 'string') return Color.fromCssColorString(value) ?? Color.clone(fallback);
    return Color.clone(fallback);
}

/** 单次回击的亮度包络：快速起亮 + 三次方衰减。 */
function strikeEnvelope(t: number, duration: number): number {
    if (t < 0 || t > duration || duration <= 0) return 0;
    const progress = t / duration;
    const attack = 0.12;
    if (progress < attack) return progress / attack;
    return Math.pow(1 - (progress - attack) / (1 - attack), 3);
}

function normalizeRegion(region: LightningRegion): LightningRegion {
    if (region.type === 'circle') {
        if (!(region.radius > 0)) {
            throw new RangeError('[LightningLayer] circle 区域 radius 必须大于 0。');
        }
        return {
            type: 'circle',
            lon: clamp(region.lon, -180, 180),
            lat: clamp(region.lat, -90, 90),
            radius: region.radius
        };
    }
    const minLon = clamp(region.minLon, -180, 180);
    const maxLon = clamp(region.maxLon, -180, 180);
    const minLat = clamp(region.minLat, -90, 90);
    const maxLat = clamp(region.maxLat, -90, 90);
    if (minLon >= maxLon || minLat >= maxLat) {
        throw new RangeError('[LightningLayer] bbox 区域必须满足 minLon < maxLon 且 minLat < maxLat。');
    }
    return { type: 'bbox', minLon, minLat, maxLon, maxLat };
}

function regionCenter(region: LightningRegion): GroundPoint {
    if (region.type === 'circle') return { lon: region.lon, lat: region.lat };
    return { lon: (region.minLon + region.maxLon) / 2, lat: (region.minLat + region.maxLat) / 2 };
}

function defaultBBoxRegion(lon: number, lat: number): LightningRegion {
    const halfLat = DEFAULT_REGION_HALF_SIZE / METERS_PER_DEGREE;
    const halfLon = DEFAULT_REGION_HALF_SIZE / (METERS_PER_DEGREE * Math.max(0.001, Math.cos((lat * Math.PI) / 180)));
    return {
        type: 'bbox',
        minLon: lon - halfLon,
        minLat: lat - halfLat,
        maxLon: lon + halfLon,
        maxLat: lat + halfLat
    };
}

/**
 * 闪电图层：程序化生成折线闪电几何（主通道 + 递归分支），
 * 以屏幕空间恒定像素宽度的发光带状三角形绘制，并用 PostProcessStage 做落点周围的径向环境补光。
 *
 * 时序按真实雷击建模：一次雷击由 1 次主回击 + 若干次弱回击组成，各自有独立的亮度包络；
 * 通过 `onStrike` 回调把落点、距离交给业务层，用于按 `distance / 343` 延迟播放雷声。
 */
export class LightningLayer {
    private readonly viewer: Viewer;
    private readonly baselineShouldAnimate: boolean;
    private readonly baselineRegion: LightningRegion;
    private primitive?: LightningBoltPrimitive;
    private flashStage?: PostProcessStage;
    private state: LightningLayerState;
    private destroyed = false;

    private onStrike?: (info: LightningStrikeInfo) => void;

    private origin = new Cartesian3();
    private east = new Cartesian3();
    private north = new Cartesian3();
    private up = new Cartesian3();
    private originInverse = new Matrix4();
    private boundingSphere = new BoundingSphere(Cartesian3.ZERO, 1);
    private centerLon = 0;
    private centerLat = 0;
    private halfSpanLon = 0;
    private halfSpanLat = 0;
    private radiusMeters = 0;

    private readonly scratchTarget = new Cartesian3();
    private readonly scratchLocal = new Cartesian3();
    private readonly scratchWindow = new Cartesian2();
    private readonly flashColorVec = new Cartesian3();
    private readonly flashCenterScratch = new Cartesian2();
    private readonly viewportScratch = new Cartesian2();

    private flashCenter = { x: 0.5, y: 0.5 };
    /** 全屏补光按落点距离计算的衰减系数：远处为 0（屏幕不闪），近处为 1。 */
    private screenFlashFactor = 0;
    private lastStrike?: LightningStrikeInfo;

    private elapsed = 0;
    private nextStrikeAt = 1.5;
    private strikeElapsed = Number.POSITIVE_INFINITY;
    private pulses: { start: number; duration: number }[] = [];
    private flash = 0;
    private lastTick = 0;
    private rafId = 0;

    constructor(viewer: Viewer, options: LightningLayerOptions = {}) {
        if (!viewer?.scene?.primitives) {
            throw new TypeError('[LightningLayer] viewer 必须是有效的 Cesium Viewer。');
        }
        this.viewer = viewer;
        // 闪烁包络依赖每帧刷新，默认 shouldAnimate=false 会让场景停在首帧。
        this.baselineShouldAnimate = viewer.clock.shouldAnimate;
        viewer.clock.shouldAnimate = true;

        this.baselineRegion = this.resolveRegion(viewer, options.region);
        this.state = this.normalizeState(options);
        this.onStrike = options.onStrike;

        this.rebuildScene();
        this.rebuildPrimitive();
        this.ensureFlashStage();
        this.scheduleNextStrike();
        this.startTicker();
    }

    get options(): LightningLayerState {
        return {
            ...this.state,
            region: { ...this.state.region },
            color: Color.clone(this.state.color),
            glowColor: Color.clone(this.state.glowColor)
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
        if (!this.state.visible) {
            this.flash = 0;
            this.primitive?.setFlash(0);
        }
        if (this.flashStage) this.flashStage.enabled = this.state.visible && this.state.screenFlash > 0;
        return this;
    }

    /** 立即触发一次雷击（不受 frequency 限制）。 */
    triggerStrike(): this {
        this.assertAlive();
        if (!this.state.visible) return this;
        this.buildStrike();
        this.schedulePulses();
        this.emitStrike();
        this.scheduleNextStrike();
        return this;
    }

    /** 设置雷击区域；传 null 恢复构造时的默认区域。 */
    setRegion(region: LightningRegion | null): this {
        this.assertAlive();
        this.state.region = region ? normalizeRegion(region) : { ...this.baselineRegion };
        this.rebuildScene();
        this.rebuildPrimitive();
        return this;
    }

    /** 云底高度（米）：闪电起点。 */
    setCloudBaseHeight(height: number): this {
        this.assertAlive();
        this.state.cloudBaseHeight = Math.max(0, height);
        this.rebuildScene();
        this.rebuildPrimitive();
        return this;
    }

    /** 落点高度（米）。 */
    setGroundHeight(height: number): this {
        this.assertAlive();
        this.state.groundHeight = Math.max(0, height);
        this.rebuildScene();
        this.rebuildPrimitive();
        return this;
    }

    /** 单次雷击的闪电条数。 */
    setBoltCount(count: number): this {
        this.assertAlive();
        this.state.boltCount = Math.max(1, Math.round(count));
        return this;
    }

    /** 主通道折线分段数。 */
    setSegments(segments: number): this {
        this.assertAlive();
        this.state.segments = clamp(Math.round(segments), 8, 512);
        return this;
    }

    /** 折线抖动强度 0~1。 */
    setJitter(jitter: number): this {
        this.assertAlive();
        this.state.jitter = clamp(jitter, 0, 1);
        return this;
    }

    /** 分支递归深度与每层分支数。 */
    setBranches(depth: number, branches?: number): this {
        this.assertAlive();
        this.state.branchDepth = Math.max(0, Math.round(depth));
        if (branches !== undefined) this.state.branches = Math.max(0, Math.round(branches));
        return this;
    }

    /** 核心线宽（像素）。 */
    setThickness(thickness: number): this {
        this.assertAlive();
        this.state.thickness = Math.max(0.4, thickness);
        this.syncStyle();
        return this;
    }

    /** 光晕宽度（像素）。 */
    setGlowWidth(width: number): this {
        this.assertAlive();
        this.state.glowWidth = Math.max(1, width);
        this.syncStyle();
        return this;
    }

    /** 核心颜色。 */
    setColor(color: string | Color): this {
        this.assertAlive();
        this.state.color = cssColor(color, Color.WHITE);
        this.syncStyle();
        return this;
    }

    /** 光晕颜色。 */
    setGlowColor(color: string | Color): this {
        this.assertAlive();
        this.state.glowColor = cssColor(color, Color.WHITE);
        this.syncStyle();
        return this;
    }

    /** 闪电亮度 0~1。 */
    setIntensity(intensity: number): this {
        this.assertAlive();
        this.state.intensity = clamp(intensity, 0, 1);
        this.syncStyle();
        return this;
    }

    /** 平均触发频率（次/秒），0 表示只手动触发。 */
    setFrequency(frequency: number): this {
        this.assertAlive();
        this.state.frequency = clamp(frequency, 0, 5);
        this.scheduleNextStrike();
        return this;
    }

    /** 单次雷击的回击次数。 */
    setReturnStrokes(count: number): this {
        this.assertAlive();
        this.state.returnStrokes = clamp(Math.round(count), 1, 6);
        return this;
    }

    /** 单次回击的亮度包络时长（秒）。 */
    setStrikeDuration(duration: number): this {
        this.assertAlive();
        this.state.strikeDuration = clamp(duration, 0.04, 1.5);
        return this;
    }

    /** 全屏环境补光强度 0~1，0 关闭。 */
    setScreenFlash(intensity: number): this {
        this.assertAlive();
        this.state.screenFlash = clamp(intensity, 0, 1);
        if (this.flashStage) this.flashStage.enabled = this.state.visible && this.state.screenFlash > 0;
        return this;
    }

    /** 全屏补光的距离门限（米）：near 以内全量补光，far 以外不闪。 */
    setScreenFlashRange(near: number, far?: number): this {
        this.assertAlive();
        this.state.screenFlashNear = Math.max(0, near);
        if (far !== undefined) this.state.screenFlashFar = Math.max(this.state.screenFlashNear + 1, far);
        else this.state.screenFlashFar = Math.max(this.state.screenFlashNear + 1, this.state.screenFlashFar);
        return this;
    }

    /** 距离渐隐半径（米）。 */
    setFadeDistance(distance: number): this {
        this.assertAlive();
        this.state.fadeDistance = Math.max(1, distance);
        return this;
    }

    /** 雷击回调。 */
    setOnStrike(callback?: (info: LightningStrikeInfo) => void): this {
        this.assertAlive();
        this.onStrike = callback;
        return this;
    }

    /** 一次性更新多个参数。 */
    setOptions(options: LightningLayerOptions): this {
        this.assertAlive();
        this.state = this.normalizeState({ ...this.state, ...options });
        if ('onStrike' in options) this.onStrike = options.onStrike;
        this.rebuildScene();
        this.rebuildPrimitive();
        this.scheduleNextStrike();
        if (this.flashStage) this.flashStage.enabled = this.state.visible && this.state.screenFlash > 0;
        return this;
    }

    /** 还原为文档默认值（不改变 visible 与 region）。 */
    reset(): this {
        this.assertAlive();
        this.state.cloudBaseHeight = DEFAULTS.cloudBaseHeight;
        this.state.groundHeight = DEFAULTS.groundHeight;
        this.state.boltCount = DEFAULTS.boltCount;
        this.state.segments = DEFAULTS.segments;
        this.state.jitter = DEFAULTS.jitter;
        this.state.branchDepth = DEFAULTS.branchDepth;
        this.state.branches = DEFAULTS.branches;
        this.state.thickness = DEFAULTS.thickness;
        this.state.glowWidth = DEFAULTS.glowWidth;
        this.state.color = cssColor(DEFAULT_COLOR, Color.WHITE);
        this.state.glowColor = cssColor(DEFAULT_GLOW_COLOR, Color.WHITE);
        this.state.intensity = DEFAULTS.intensity;
        this.state.frequency = DEFAULTS.frequency;
        this.state.returnStrokes = DEFAULTS.returnStrokes;
        this.state.strikeDuration = DEFAULTS.strikeDuration;
        this.state.screenFlash = DEFAULTS.screenFlash;
        this.state.screenFlashRadius = DEFAULTS.screenFlashRadius;
        this.state.screenFlashNear = DEFAULTS.screenFlashNear;
        this.state.screenFlashFar = DEFAULTS.screenFlashFar;
        this.state.fadeDistance = DEFAULTS.fadeDistance;
        this.rebuildScene();
        this.rebuildPrimitive();
        this.scheduleNextStrike();
        if (this.flashStage) this.flashStage.enabled = this.state.visible && this.state.screenFlash > 0;
        return this;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.stopTicker();
        if (this.flashStage) {
            this.viewer.scene.postProcessStages.remove(this.flashStage);
            this.flashStage = undefined;
        }
        if (this.primitive) {
            // PrimitiveCollection.remove 默认销毁图元
            this.viewer.scene.primitives.remove(this.primitive);
            this.primitive = undefined;
        }
        this.viewer.clock.shouldAnimate = this.baselineShouldAnimate;
    }

    // ── 内部实现 ─────────────────────────────────────────

    private startTicker(): void {
        if (typeof requestAnimationFrame !== 'function') return;
        this.lastTick = performance.now();
        this.rafId = requestAnimationFrame(this.tick);
    }

    private stopTicker(): void {
        if (!this.rafId) return;
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.rafId);
        this.rafId = 0;
    }

    private readonly tick = (): void => {
        if (this.destroyed) return;
        const now = performance.now();
        const delta = Math.min(0.12, Math.max(0, (now - this.lastTick) / 1000));
        this.lastTick = now;
        this.advance(delta);
        if (!this.destroyed) this.rafId = requestAnimationFrame(this.tick);
    };

    private advance(delta: number): void {
        if (!this.state.visible) return;
        this.elapsed += delta;

        if (this.state.frequency > 0 && this.elapsed >= this.nextStrikeAt) {
            this.buildStrike();
            this.schedulePulses();
            this.emitStrike();
            this.scheduleNextStrike();
        }

        if (this.strikeElapsed !== Number.POSITIVE_INFINITY) {
            this.strikeElapsed += delta;
            let value = 0;
            let end = 0;
            for (const pulse of this.pulses) {
                value = Math.max(value, strikeEnvelope(this.strikeElapsed - pulse.start, pulse.duration));
                end = Math.max(end, pulse.start + pulse.duration);
            }
            this.flash = clamp(value * this.state.intensity, 0, 1);
            if (this.strikeElapsed >= end) {
                this.strikeElapsed = Number.POSITIVE_INFINITY;
                this.flash = 0;
            }
            this.publishFlash();
        }

        if (this.flash > 0) this.viewer.scene.requestRender();
    }

    private publishFlash(): void {
        if (!this.primitive) return;
        this.updateScreenFlashFactor();
        this.primitive.setFlash(this.flash);
        this.primitive.setDistanceFade(this.computeDistanceFade());
        this.viewer.scene.requestRender();
    }

    /**
     * 全屏补光只对近距离雷击生效：落点靠近相机时全量补光，
     * 超过 `screenFlashFar` 后完全关闭，避免远处闪电把整屏打白。
     */
    private updateScreenFlashFactor(): void {
        const strike = this.lastStrike;
        if (!strike) {
            this.screenFlashFactor = 0;
            return;
        }
        const end = Cartesian3.fromDegrees(
            strike.end.lon,
            strike.end.lat,
            strike.end.height,
            Ellipsoid.WGS84,
            this.scratchTarget
        );
        const distance = Cartesian3.distance(this.viewer.camera.positionWC, end);
        const near = this.state.screenFlashNear;
        const far = Math.max(near + 1, this.state.screenFlashFar);
        const ratio = clamp((far - distance) / (far - near), 0, 1);
        this.screenFlashFactor = ratio * ratio * (3 - 2 * ratio);
    }

    private computeDistanceFade(): number {
        const distance = Cartesian3.distance(this.viewer.camera.positionWC, this.origin);
        const ratio = Math.min(1, distance / Math.max(1, this.state.fadeDistance));
        return Math.max(0.08, Math.pow(1 - ratio, 1.2));
    }

    private scheduleNextStrike(): void {
        if (!(this.state.frequency > 0)) {
            this.nextStrikeAt = Number.POSITIVE_INFINITY;
            return;
        }
        const interval = 1 / this.state.frequency;
        this.nextStrikeAt = this.elapsed + interval * (0.6 + Math.random() * 0.8);
    }

    private schedulePulses(): void {
        const count = clamp(Math.round(this.state.returnStrokes), 1, 6);
        const pulses: { start: number; duration: number }[] = [];
        let start = 0;
        for (let index = 0; index < count; index += 1) {
            const duration = index === 0 ? this.state.strikeDuration : this.state.strikeDuration * 0.8;
            pulses.push({ start, duration });
            start += duration + 0.04 + Math.random() * 0.05;
        }
        this.pulses = pulses;
        this.strikeElapsed = 0;
        this.flash = this.state.intensity;
        this.publishFlash();
    }

    private buildStrike(): void {
        const polylines: Float32Array[] = [];
        const random = Math.random;
        let mainStart: GroundPoint = { lon: this.centerLon, lat: this.centerLat };
        let mainEnd: GroundPoint = { lon: this.centerLon, lat: this.centerLat };
        let mainStartHeight = this.state.cloudBaseHeight;

        for (let index = 0; index < this.state.boltCount; index += 1) {
            const startPoint = this.randomGroundPoint(0.95);
            const endPoint = this.randomGroundPoint(0.3);
            const startHeight = this.state.cloudBaseHeight * (0.9 + random() * 0.2);
            const start = this.toLocal(startPoint.lon, startPoint.lat, startHeight);
            const end = this.toLocal(endPoint.lon, endPoint.lat, this.state.groundHeight);

            polylines.push(
                ...generateBoltPolylines({
                    start,
                    end,
                    segments: this.state.segments,
                    jitter: this.state.jitter,
                    branchDepth: this.state.branchDepth,
                    branches: this.state.branches,
                    random
                })
            );

            if (index === 0) {
                mainStart = startPoint;
                mainEnd = endPoint;
                mainStartHeight = startHeight;
            }
        }

        this.primitive?.setGeometry(buildBoltVertexData(polylines));
        this.lastStrike = {
            start: { lon: mainStart.lon, lat: mainStart.lat, height: mainStartHeight },
            end: { lon: mainEnd.lon, lat: mainEnd.lat, height: this.state.groundHeight },
            distance: 0,
            intensity: this.state.intensity,
            timestamp: Date.now()
        };
        this.flashCenter = this.computeFlashCenter(mainEnd);
    }

    private computeFlashCenter(point: GroundPoint): { x: number; y: number } {
        const scene = this.viewer.scene;
        const height = (this.state.cloudBaseHeight + this.state.groundHeight) / 2;
        const position = Cartesian3.fromDegrees(point.lon, point.lat, height, Ellipsoid.WGS84, this.scratchTarget);
        const window = SceneTransforms.worldToWindowCoordinates(scene, position, this.scratchWindow);
        // worldToWindowCoordinates 返回 CSS 像素、原点在左上角；转成纹理 UV（原点左下角）。
        const width = scene.canvas.clientWidth || 1;
        const heightPixels = scene.canvas.clientHeight || 1;
        if (!window) return { x: 0.5, y: 0.5 };
        return { x: window.x / width, y: 1 - window.y / heightPixels };
    }

    private emitStrike(): void {
        if (!this.onStrike || !this.lastStrike) return;
        const info = this.lastStrike;
        const position = Cartesian3.fromDegrees(info.end.lon, info.end.lat, info.end.height);
        this.onStrike({
            ...info,
            distance: Cartesian3.distance(this.viewer.camera.positionWC, position),
            intensity: this.state.intensity,
            timestamp: Date.now()
        });
    }

    private randomGroundPoint(spread: number): GroundPoint {
        if (this.state.region.type === 'circle') {
            const angle = Math.random() * Math.PI * 2;
            const radius = this.radiusMeters * spread * Math.sqrt(Math.random());
            const deltaLat = (radius * Math.sin(angle)) / METERS_PER_DEGREE;
            const deltaLon =
                (radius * Math.cos(angle)) /
                (METERS_PER_DEGREE * Math.max(0.001, Math.cos((this.centerLat * Math.PI) / 180)));
            return { lon: this.centerLon + deltaLon, lat: this.centerLat + deltaLat };
        }
        return {
            lon: this.centerLon + (Math.random() * 2 - 1) * this.halfSpanLon * spread,
            lat: this.centerLat + (Math.random() * 2 - 1) * this.halfSpanLat * spread
        };
    }

    private toLocal(lon: number, lat: number, height: number): BoltVec3 {
        const target = Cartesian3.fromDegrees(lon, lat, height, Ellipsoid.WGS84, this.scratchTarget);
        const local = Matrix4.multiplyByPoint(this.originInverse, target, this.scratchLocal);
        return { x: local.x, y: local.y, z: local.z };
    }

    private resolveRegion(viewer: Viewer, region?: LightningRegion | null): LightningRegion {
        if (region) return normalizeRegion(region);
        const cartographic = viewer.camera.positionCartographic;
        const lon = cartographic?.longitude !== undefined ? (cartographic.longitude * 180) / Math.PI : 116.39;
        const lat = cartographic?.latitude !== undefined ? (cartographic.latitude * 180) / Math.PI : 39.9;
        return defaultBBoxRegion(lon, lat);
    }

    private normalizeState(options: LightningLayerOptions): LightningLayerState {
        return {
            visible: options.visible !== false,
            region: options.region ? normalizeRegion(options.region) : { ...this.baselineRegion },
            cloudBaseHeight: Math.max(0, options.cloudBaseHeight ?? DEFAULTS.cloudBaseHeight),
            groundHeight: Math.max(0, options.groundHeight ?? DEFAULTS.groundHeight),
            boltCount: clamp(Math.round(options.boltCount ?? DEFAULTS.boltCount), 1, 5),
            segments: clamp(Math.round(options.segments ?? DEFAULTS.segments), 8, 512),
            jitter: clamp(options.jitter ?? DEFAULTS.jitter, 0, 1),
            branchDepth: clamp(Math.round(options.branchDepth ?? DEFAULTS.branchDepth), 0, 4),
            branches: clamp(Math.round(options.branches ?? DEFAULTS.branches), 0, 8),
            thickness: Math.max(0.4, options.thickness ?? DEFAULTS.thickness),
            glowWidth: Math.max(1, options.glowWidth ?? DEFAULTS.glowWidth),
            color: cssColor(options.color, Color.fromCssColorString(DEFAULT_COLOR) ?? Color.WHITE),
            glowColor: cssColor(options.glowColor, Color.fromCssColorString(DEFAULT_GLOW_COLOR) ?? Color.WHITE),
            intensity: clamp(options.intensity ?? DEFAULTS.intensity, 0, 1),
            frequency: clamp(options.frequency ?? DEFAULTS.frequency, 0, 5),
            returnStrokes: clamp(Math.round(options.returnStrokes ?? DEFAULTS.returnStrokes), 1, 6),
            strikeDuration: clamp(options.strikeDuration ?? DEFAULTS.strikeDuration, 0.04, 1.5),
            screenFlash: clamp(options.screenFlash ?? DEFAULTS.screenFlash, 0, 1),
            screenFlashRadius: Math.max(1, options.screenFlashRadius ?? DEFAULTS.screenFlashRadius),
            screenFlashNear: Math.max(0, options.screenFlashNear ?? DEFAULTS.screenFlashNear),
            screenFlashFar: Math.max(
                Math.max(0, options.screenFlashNear ?? DEFAULTS.screenFlashNear) + 1,
                options.screenFlashFar ?? DEFAULTS.screenFlashFar
            ),
            fadeDistance: Math.max(1, options.fadeDistance ?? DEFAULTS.fadeDistance)
        };
    }

    private rebuildScene(): void {
        const center = regionCenter(this.state.region);
        this.centerLon = center.lon;
        this.centerLat = center.lat;

        const surface = Cartesian3.fromDegrees(center.lon, center.lat, 0);
        this.origin = surface;
        const enu = Transforms.eastNorthUpToFixedFrame(surface, Ellipsoid.WGS84, new Matrix4());
        this.originInverse = Matrix4.inverseTransformation(enu, new Matrix4());

        const column = new Cartesian4();
        Matrix4.getColumn(enu, 0, column);
        this.east = Cartesian3.fromElements(column.x, column.y, column.z, new Cartesian3());
        Matrix4.getColumn(enu, 1, column);
        this.north = Cartesian3.fromElements(column.x, column.y, column.z, new Cartesian3());
        Matrix4.getColumn(enu, 2, column);
        this.up = Cartesian3.fromElements(column.x, column.y, column.z, new Cartesian3());

        const cosLat = Math.max(0.001, Math.cos((center.lat * Math.PI) / 180));
        if (this.state.region.type === 'circle') {
            this.radiusMeters = this.state.region.radius;
            this.halfSpanLon = this.radiusMeters / (METERS_PER_DEGREE * cosLat);
            this.halfSpanLat = this.radiusMeters / METERS_PER_DEGREE;
        } else {
            this.radiusMeters = 0;
            this.halfSpanLon = (this.state.region.maxLon - this.state.region.minLon) / 2;
            this.halfSpanLat = (this.state.region.maxLat - this.state.region.minLat) / 2;
        }

        const halfWidthMeters = this.halfSpanLon * METERS_PER_DEGREE * cosLat;
        const halfLengthMeters = this.halfSpanLat * METERS_PER_DEGREE;
        const midHeight = (this.state.cloudBaseHeight + this.state.groundHeight) / 2;
        const extent = Math.max(
            halfWidthMeters,
            halfLengthMeters,
            (this.state.cloudBaseHeight - this.state.groundHeight) / 2 + this.state.glowWidth
        );
        this.boundingSphere = new BoundingSphere(
            Cartesian3.fromDegrees(center.lon, center.lat, midHeight),
            Math.max(1, extent * 1.4)
        );
    }

    private style(): LightningBoltStyle {
        return {
            color: Color.clone(this.state.color),
            glowColor: Color.clone(this.state.glowColor),
            thickness: this.state.thickness,
            glowWidth: this.state.glowWidth,
            intensity: this.state.intensity
        };
    }

    private rebuildPrimitive(): void {
        if (this.primitive) {
            this.viewer.scene.primitives.remove(this.primitive);
            this.primitive = undefined;
        }
        this.primitive = new LightningBoltPrimitive({
            origin: this.origin,
            east: this.east,
            north: this.north,
            up: this.up,
            boundingSphere: this.boundingSphere,
            style: this.style()
        });
        this.primitive.setFlash(this.flash);
        this.viewer.scene.primitives.add(this.primitive);
    }

    private syncStyle(): void {
        this.primitive?.setStyle(this.style());
    }

    private ensureFlashStage(): void {
        if (this.flashStage) return;
        this.flashStage = this.viewer.scene.postProcessStages.add(new PostProcessStage({
            name: 'wmcs-lightning-flash',
            fragmentShader: FLASH_SHADER,
            uniforms: {
                flash: () => this.flash * this.state.screenFlash * this.screenFlashFactor,
                flashColor: () => Cartesian3.fromElements(
                    this.state.color.red,
                    this.state.color.green,
                    this.state.color.blue,
                    this.flashColorVec
                ),
                flashCenter: () => Cartesian2.fromElements(
                    this.flashCenter.x,
                    this.flashCenter.y,
                    this.flashCenterScratch
                ),
                glowRadius: () => this.state.screenFlashRadius,
                viewportSize: () => Cartesian2.fromElements(
                    this.viewer.scene.canvas.clientWidth || 1,
                    this.viewer.scene.canvas.clientHeight || 1,
                    this.viewportScratch
                )
            }
        })) as PostProcessStage;
        this.flashStage.enabled = this.state.visible && this.state.screenFlash > 0;
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[LightningLayer] 图层已销毁。');
    }
}

/** 便于示例页面直接创建一套雷暴闪电场景。 */
export function createLightningDemo(viewer: Viewer, options: LightningLayerOptions = {}): LightningLayer {
    return new LightningLayer(viewer, {
        frequency: 0.22,
        returnStrokes: 3,
        boltCount: 2,
        branchDepth: 1,
        ...options
    });
}
