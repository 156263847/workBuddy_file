import {
    Cartesian3,
    Cartographic,
    Color,
    Ellipsoid,
    JulianDate,
    Matrix3,
    Matrix4,
    PostProcessStage,
    Transforms,
    type Scene,
    type Viewer
} from 'cesium';
import type { CloudLayerOptions, CloudLayerState } from './types';

const DEFAULTS = {
    cloudBottom: 1500,
    cloudTop: 6000,
    coverage: 0.5,
    density: 1,
    detail: 40,
    windEast: 0,
    windNorth: 0,
    seed: 1,
    opacity: 1
} as const;

const DEFAULT_COLOR = '#ffffff';

const MIN_DETAIL = 8;
const MAX_DETAIL = 64;

/** 单帧最大时间步长（秒），避免切后台回来云层瞬移。 */
const MAX_FRAME_STEP = 0.1;

/** 云漂移偏移量回绕阈值（米），防止浮点精度漂移。 */
const WIND_WRAP = 100000;

/**
 * 体积云全屏片元着色器：把 Cesium 渲染完的整帧画面（colorTexture）交给
 * 这段 GLSL 逐像素加工——对天空像素沿视线 ray marching 一个「地球同心球壳」
 * 云层，用 3D fBm 噪声定义云形，按 Beer-Lambert 前后向合成散射光。
 */
const CLOUD_SHADER = `
#if __VERSION__ == 300
in vec2 v_textureCoordinates;
#else
varying vec2 v_textureCoordinates;
#endif

uniform sampler2D colorTexture;
uniform sampler2D depthTexture;

uniform float u_innerRadius;   // 地球半径 + 云底高度（米）
uniform float u_outerRadius;   // 地球半径 + 云顶高度（米）
uniform float u_coverage;      // 覆盖率 0~1
uniform float u_density;       // 密度倍率
uniform float u_detail;        // 采样步数
uniform float u_opacity;       // 整体不透明度 0~1
uniform float u_seed;          // 噪声种子
uniform vec3  u_cloudColor;
uniform vec3  u_windOffset;    // 世界空间漂移偏移（米）

// 光线步进的距离与步长上限。云层噪声最低倍频波长约 2.5km，单步超过 400m 就无法
// 分辨云的基本形状；因此限制最远行进距离，超出部分用距离淡出收尾。
const float MAX_MARCH_DISTANCE = 12000.0;
const float MAX_MARCH_STEP = 400.0;

float hash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(
            mix(hash13(i + vec3(0.0, 0.0, 0.0)), hash13(i + vec3(1.0, 0.0, 0.0)), f.x),
            mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
        mix(
            mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x),
            mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
}

// 云形噪声各倍频的振幅和：0.5 + 0.25 + … + 0.03125。
const float FBM_MEAN = 0.484375; // 即 0.5 × Σamp，作为噪声均值

// octaveLimit：仍可分辨到的最高倍频序号（由采样步长按 Nyquist 上限推出）。
// 超出该序号的倍频会折叠成摩尔纹，这里平滑淡出，再把偏离均值的分量按方差归一化，
// 使云形的均值与起伏幅度都不随步长改变（远场不会突然变厚/变薄）。
float fbm(vec3 p, float octaveLimit) {
    float f = 0.0;
    float keptSum = 0.0;
    float keptSq = 0.0;
    float totalSq = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 5; i++) {
        float w = clamp(octaveLimit - float(i), 0.0, 1.0);
        f += amp * noise3(p) * w;
        keptSum += amp * w;
        keptSq += amp * amp * w * w;
        totalSq += amp * amp;
        p = p * 2.02 + vec3(19.19);
        amp *= 0.5;
    }
    float scale = keptSq > 1e-4 ? min(sqrt(totalSq / keptSq), 4.0) : 0.0;
    return FBM_MEAN + (f - 0.5 * keptSum) * scale;
}

// 光线与以地心为球心的球面求交（返回近/远交点距离，未命中返回 (-1, -1)）。
vec2 raySphere(vec3 ro, vec3 rd, float radius) {
    float b = dot(ro, rd);
    float c = dot(ro, ro) - radius * radius;
    float h = b * b - c;
    if (h < 0.0) return vec2(-1.0, -1.0);
    h = sqrt(h);
    return vec2(-b - h, -b + h);
}

// 云层竖直轮廓：云底稀疏 -> 中部浓密 -> 云顶稀疏（不含水平噪声）。
float cloudProfile(vec3 p) {
    float thickness = max(u_outerRadius - u_innerRadius, 1.0);
    float h = (length(p) - u_innerRadius) / thickness;
    if (h < 0.0 || h > 1.0) return 0.0;
    return smoothstep(0.0, 0.22, h) * (1.0 - smoothstep(0.5, 1.0, h));
}

// 云层噪声密度（0~1，不含竖直轮廓）。
// stepLength 为该采样点处的步长（米），用于按 Nyquist 上限裁剪噪声倍频。
float cloudDensity(vec3 p, float stepLength) {
    vec3 samplePos = (p + u_windOffset) * 0.0004 + vec3(u_seed * 13.37);
    // 步长换算到噪声空间后，按「每波长至少 2 个采样」的 Nyquist 边界裁剪倍频序号；
    // log2(2.02) ≈ 1.014 是每个倍频提升的序号量，detailNoise 坐标再 ×3.1 即多 1.63 级。
    float noiseStep = max(stepLength * 0.0004, 1e-5);
    float octaveLimit = (-log2(noiseStep) - 1.0) / 1.014;
    float base = fbm(samplePos, octaveLimit);
    float detailNoise = fbm(samplePos * 3.1 + vec3(7.77), octaveLimit - 1.63);
    float shape = base * 0.7 + detailNoise * 0.3;
    return smoothstep(1.0 - u_coverage, 1.12, shape);
}

// 当前覆盖率下的平均密度（对噪声场取期望），用于倍频被裁掉后的远场兜底。
float averageDensity() {
    return clamp(0.8 * (u_coverage - 0.48), 0.0, 1.0);
}

void main() {
#if __VERSION__ == 300
    vec4 source = texture(colorTexture, v_textureCoordinates);
    float depth = texture(depthTexture, v_textureCoordinates).r;
#else
    vec4 source = texture2D(colorTexture, v_textureCoordinates);
    float depth = texture2D(depthTexture, v_textureCoordinates).r;
#endif

    vec3 ro = czm_viewerPositionWC;
    vec4 eyeForDir = czm_windowToEyeCoordinates(gl_FragCoord.xy, min(depth, 0.5));
    vec3 rd = normalize((czm_inverseView * vec4(normalize(eyeForDir.xyz), 0.0)).xyz);

    // 天空像素无几何；几何像素取实际片元距离，用于把云层裁剪到几何之前。
    float distToScene = 1.0e7;
    if (depth < 0.999) {
        vec4 eyeCoordinate = czm_windowToEyeCoordinates(gl_FragCoord.xy, depth);
        eyeCoordinate /= eyeCoordinate.w;
        vec4 world4 = czm_inverseView * eyeCoordinate;
        vec3 worldPos = world4.xyz / world4.w;
        distToScene = length(worldPos - ro);
    }

    // 计算光线与云层球壳的交点区间。
    vec2 inner = raySphere(ro, rd, u_innerRadius);
    vec2 outer = raySphere(ro, rd, u_outerRadius);
    float rCam = length(ro);
    float t0;
    float t1;
    if (rCam < u_innerRadius) {
        // 相机在云底以下：离开内球后进入云层。
        t0 = max(inner.y, 0.0);
        t1 = outer.y;
    } else if (rCam < u_outerRadius) {
        // 相机在云层内部：立刻开始，到前方第一个球面边界为止。
        t0 = 0.0;
        t1 = inner.x > 0.0 ? min(inner.x, outer.y) : outer.y;
    } else {
        // 相机在云顶以上：进入外球后到内球边界为止。
        t0 = max(outer.x, 0.0);
        t1 = inner.x > 0.0 ? min(inner.x, outer.y) : outer.y;
    }
    t1 = min(t1, distToScene);

    vec3 result = source.rgb;
    if (t1 > t0 && u_opacity > 0.0) {
        int steps = int(clamp(u_detail, 8.0, 64.0));
        // 步长按「细采样距离 / 步数」决定，并夹在 [8m, 400m]：
        // 掠射视线 t1 可达上百公里，等分步长会大于云层厚度并直接跨过噪声特征。
        float span = t1 - t0;
        float dt = clamp(min(span, MAX_MARCH_DISTANCE) / float(steps), 8.0, MAX_MARCH_STEP);
        float marchLength = dt * float(steps);
        bool truncated = span > marchLength + 1.0;
        float avgDens = averageDensity();
        // 逐像素抖动采样相位：同一条视线不再共用固定偏移，残余走样被打散成高频噪点。
        // 只依赖 gl_FragCoord（不掺帧号），静止画面不会闪烁。
        float jitter = hash13(vec3(gl_FragCoord.xy, 13.7));
        vec3 sunDir = normalize(czm_sunDirectionWC);
        vec3 inscatter = vec3(0.0);
        float transmittance = 1.0;
        float t = t0 + jitter * dt;
        for (int i = 0; i < 64; i++) {
            if (i >= steps || transmittance < 0.02 || t > t1) break;
            vec3 p = ro + rd * t;
            // 细采样末端把噪声密度平滑过渡到平均密度，与远场兜底无缝衔接。
            float blend = truncated ? smoothstep(marchLength * 0.7, marchLength, t - t0) : 0.0;
            float dens = mix(cloudDensity(p, dt), avgDens, blend) * cloudProfile(p);
            if (dens > 0.002) {
                float sigma = dens * u_density * 0.003; // 消光系数（1/米）
                float slabAlpha = 1.0 - exp(-sigma * dt);
                float h = clamp((length(p) - u_innerRadius) / max(u_outerRadius - u_innerRadius, 1.0), 0.0, 1.0);
                float heightShade = mix(0.45, 1.0, smoothstep(0.0, 1.0, h));
                float cosAngle = max(dot(rd, sunDir), 0.0);
                float powder = 1.0 - exp(-dens * 3.0);
                float light = heightShade * (0.5 + 1.5 * cosAngle * (0.45 + 0.55 * powder));
                inscatter += transmittance * u_cloudColor * light * slabAlpha;
                transmittance *= 1.0 - slabAlpha;
            }
            t += dt;
        }
        // 远场兜底：超出细采样范围的部分按平均密度整体积分。
        // 掠射时这段距离很长，按平均密度累积仍能得到实心云海，云层不会在远处凭空消失。
        float tailLength = t1 - t0 - marchLength;
        if (truncated && tailLength > 1.0 && transmittance > 0.02) {
            vec3 pTail = ro + rd * (t0 + marchLength + tailLength * 0.5);
            float densTail = avgDens * cloudProfile(pTail);
            if (densTail > 0.002) {
                float sigma = densTail * u_density * 0.003;
                float tailAlpha = 1.0 - exp(-sigma * tailLength);
                float h = clamp((length(pTail) - u_innerRadius) / max(u_outerRadius - u_innerRadius, 1.0), 0.0, 1.0);
                float heightShade = mix(0.45, 1.0, smoothstep(0.0, 1.0, h));
                float cosAngle = max(dot(rd, sunDir), 0.0);
                float powder = 1.0 - exp(-densTail * 3.0);
                float light = heightShade * (0.5 + 1.5 * cosAngle * (0.45 + 0.55 * powder));
                inscatter += transmittance * u_cloudColor * light * tailAlpha;
                transmittance *= 1.0 - tailAlpha;
            }
        }
        result = result * transmittance + inscatter;
        result = mix(source.rgb, result, u_opacity);
    }

#if __VERSION__ == 300
    out_FragColor = vec4(result, source.a);
#else
    gl_FragColor = vec4(result, source.a);
#endif
}`;

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function cssColor(value: string | Color | undefined, fallback: Color): Color {
    if (value instanceof Color) return Color.clone(value);
    if (typeof value === 'string') return Color.fromCssColorString(value) ?? Color.clone(fallback);
    return Color.clone(fallback);
}

/**
 * 天气云层：CesiumJS + 自定义 GLSL PostProcessStage 的体积云。
 *
 * 思路与 UE5 后处理一致：Cesium 渲染完的整帧画面（colorTexture + depthTexture）
 * 交给一段全屏片元着色器逐像素加工。着色器在屏幕空间重建视线，对「地球同心球壳
 * 云层」做 ray marching，用 3D fBm 噪声定义云形，按 Beer-Lambert 前后向合成
 * 散射光，从而在天空渲染出有体积感的云层，而不是贴在天空上的图片。
 */
export class CloudLayer {
    private readonly scene: Scene;
    private readonly viewer: Viewer;
    private stage?: PostProcessStage;
    private state: CloudLayerState;
    private destroyed = false;
    private readonly baselineShouldAnimate: boolean;
    private readonly cloudColorVec3 = new Cartesian3();
    private readonly windOffsetVec3 = new Cartesian3();
    private readonly windVector = new Cartesian3();
    private readonly scratchCartographic = new Cartographic();
    private readonly scratchMatrix = new Matrix4();
    private readonly scratchRotation = new Matrix3();
    private readonly scratchColumn = new Cartesian3();
    private removePreUpdate?: () => void;
    private lastTime?: JulianDate;

    constructor(viewer: Viewer, options: CloudLayerOptions = {}) {
        if (!viewer?.scene?.postProcessStages) {
            throw new TypeError('[CloudLayer] viewer 必须是有效的 Cesium Viewer。');
        }
        this.scene = viewer.scene;
        this.viewer = viewer;
        this.baselineShouldAnimate = viewer.clock.shouldAnimate;
        viewer.clock.shouldAnimate = true;
        this.state = this.normalizeState(options);
        this.updateCloudColor();
        this.updateWindVector();
        this.stage = this.scene.postProcessStages.add(
            new PostProcessStage({
                name: 'wmcs-weather-cloud',
                fragmentShader: CLOUD_SHADER,
                uniforms: {
                    u_innerRadius: () => this.computeEarthRadius() + this.state.cloudBottom,
                    u_outerRadius: () => this.computeEarthRadius() + this.state.cloudTop,
                    u_coverage: () => this.state.coverage,
                    u_density: () => this.state.density,
                    u_detail: () => this.state.detail,
                    u_opacity: () => this.state.opacity,
                    u_seed: () => this.state.seed,
                    u_cloudColor: () => this.cloudColorVec3,
                    u_windOffset: () => this.windOffsetVec3
                }
            })
        ) as PostProcessStage;
        this.apply();
        this.removePreUpdate = this.scene.preUpdate.addEventListener((_scene, time) => this.onPreUpdate(time));
        this.scene.requestRender();
    }

    get options(): CloudLayerState {
        return { ...this.state, color: Color.clone(this.state.color) };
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

    /** 云底高度（米，相对椭球面）。 */
    setCloudBottom(height: number): this {
        this.assertAlive();
        this.state.cloudBottom = Math.max(0, height);
        return this;
    }

    /** 云顶高度（米，相对椭球面）。 */
    setCloudTop(height: number): this {
        this.assertAlive();
        this.state.cloudTop = Math.max(0, height);
        return this;
    }

    /** 云覆盖率 0~1。 */
    setCoverage(coverage: number): this {
        this.assertAlive();
        this.state.coverage = clamp(coverage, 0, 1);
        return this;
    }

    /** 云密度（消光系数倍率）。 */
    setDensity(density: number): this {
        this.assertAlive();
        this.state.density = clamp(density, 0, 5);
        return this;
    }

    /** 光线步进采样数（8~64）。 */
    setDetail(detail: number): this {
        this.assertAlive();
        this.state.detail = Math.round(clamp(detail, MIN_DETAIL, MAX_DETAIL));
        return this;
    }

    /** 云层水平飘移（米/秒，东、北方向）。 */
    setWind(east: number, north?: number): this {
        this.assertAlive();
        this.state.windEast = east;
        if (north !== undefined) this.state.windNorth = north;
        this.updateWindVector();
        return this;
    }

    /** 噪声种子（改变云形）。 */
    setSeed(seed: number): this {
        this.assertAlive();
        this.state.seed = seed;
        return this;
    }

    /** 云整体不透明度 0~1。 */
    setOpacity(opacity: number): this {
        this.assertAlive();
        this.state.opacity = clamp(opacity, 0, 1);
        return this;
    }

    /** 云颜色。 */
    setColor(color: string | Color): this {
        this.assertAlive();
        this.state.color = cssColor(color, Color.WHITE);
        this.updateCloudColor();
        return this;
    }

    /** 一次性更新多个参数。 */
    setOptions(options: CloudLayerOptions): this {
        this.assertAlive();
        this.state = this.normalizeState({ ...this.state, ...options });
        this.updateCloudColor();
        this.updateWindVector();
        this.apply();
        return this;
    }

    /** 还原为文档默认值（不改变 visible）。 */
    reset(): this {
        this.assertAlive();
        this.state.cloudBottom = DEFAULTS.cloudBottom;
        this.state.cloudTop = DEFAULTS.cloudTop;
        this.state.coverage = DEFAULTS.coverage;
        this.state.density = DEFAULTS.density;
        this.state.detail = DEFAULTS.detail;
        this.state.windEast = DEFAULTS.windEast;
        this.state.windNorth = DEFAULTS.windNorth;
        this.state.seed = DEFAULTS.seed;
        this.state.opacity = DEFAULTS.opacity;
        this.state.color = cssColor(undefined, Color.fromCssColorString(DEFAULT_COLOR) ?? Color.WHITE);
        this.updateCloudColor();
        this.updateWindVector();
        this.apply();
        return this;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        if (this.removePreUpdate) {
            this.removePreUpdate();
            this.removePreUpdate = undefined;
        }
        if (this.stage) {
            this.scene.postProcessStages.remove(this.stage);
            this.stage = undefined;
        }
        this.viewer.clock.shouldAnimate = this.baselineShouldAnimate;
        this.scene.requestRender();
    }

    // ── 内部实现 ─────────────────────────────────────────

    private apply(): void {
        if (this.stage) this.stage.enabled = this.state.visible;
        this.scene.requestRender();
    }

    /** 近似的地球半径：相机位置地心距减去相机椭球高。 */
    private computeEarthRadius(): number {
        const worldPosition = this.scene.camera.positionWC;
        const cartographic = Ellipsoid.WGS84.cartesianToCartographic(worldPosition, this.scratchCartographic);
        return Cartesian3.magnitude(worldPosition) - cartographic.height;
    }

    private updateCloudColor(): void {
        Cartesian3.fromElements(
            this.state.color.red,
            this.state.color.green,
            this.state.color.blue,
            this.cloudColorVec3
        );
    }

    /** 把「东/北（米/秒）」风速换算成当前相机位置的世界空间向量。 */
    private updateWindVector(): void {
        if (this.state.windEast === 0 && this.state.windNorth === 0) {
            Cartesian3.clone(Cartesian3.ZERO, this.windVector);
            return;
        }
        const enu = Transforms.eastNorthUpToFixedFrame(
            this.scene.camera.positionWC,
            Ellipsoid.WGS84,
            this.scratchMatrix
        );
        const rotation = Matrix4.getMatrix3(enu, this.scratchRotation);
        const east = Matrix3.getColumn(rotation, 0, this.scratchColumn);
        const north = Matrix3.getColumn(rotation, 1, new Cartesian3());
        Cartesian3.multiplyByScalar(east, this.state.windEast, east);
        Cartesian3.multiplyByScalar(north, this.state.windNorth, north);
        Cartesian3.add(east, north, this.windVector);
    }

    private onPreUpdate(time: JulianDate): void {
        if (this.destroyed) return;
        if (!this.lastTime) {
            this.lastTime = time;
            return;
        }
        const dt = clamp(JulianDate.secondsDifference(time, this.lastTime), 0, MAX_FRAME_STEP);
        this.lastTime = time;
        if (this.windVector.equals(Cartesian3.ZERO)) return;
        Cartesian3.multiplyByScalar(this.windVector, dt, this.scratchColumn);
        Cartesian3.add(this.windOffsetVec3, this.scratchColumn, this.windOffsetVec3);
        this.wrapVector(this.windOffsetVec3);
    }

    private wrapVector(vector: Cartesian3): void {
        vector.x = ((vector.x % WIND_WRAP) + WIND_WRAP) % WIND_WRAP;
        vector.y = ((vector.y % WIND_WRAP) + WIND_WRAP) % WIND_WRAP;
        vector.z = ((vector.z % WIND_WRAP) + WIND_WRAP) % WIND_WRAP;
    }

    private normalizeState(options: CloudLayerOptions): CloudLayerState {
        return {
            visible: options.visible !== false,
            cloudBottom: Math.max(0, options.cloudBottom ?? DEFAULTS.cloudBottom),
            cloudTop: Math.max(0, options.cloudTop ?? DEFAULTS.cloudTop),
            coverage: clamp(options.coverage ?? DEFAULTS.coverage, 0, 1),
            density: clamp(options.density ?? DEFAULTS.density, 0, 5),
            detail: Math.round(clamp(options.detail ?? DEFAULTS.detail, MIN_DETAIL, MAX_DETAIL)),
            windEast: options.wind?.east ?? DEFAULTS.windEast,
            windNorth: options.wind?.north ?? DEFAULTS.windNorth,
            seed: options.seed ?? DEFAULTS.seed,
            opacity: clamp(options.opacity ?? DEFAULTS.opacity, 0, 1),
            color: cssColor(options.color, Color.fromCssColorString(DEFAULT_COLOR) ?? Color.WHITE)
        };
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[CloudLayer] 图层已销毁。');
    }
}

/** 便于示例页面直接创建一套体积云天气云层。 */
export function createCloudLayerDemo(viewer: Viewer, options: CloudLayerOptions = {}): CloudLayer {
    return new CloudLayer(viewer, options);
}
