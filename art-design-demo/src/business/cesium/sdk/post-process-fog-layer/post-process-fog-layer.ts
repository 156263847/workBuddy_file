import { Cartesian3, Cartographic, Color, Ellipsoid, PostProcessStage, type Scene, type Viewer } from 'cesium';
import type { PostProcessFogLayerOptions, PostProcessFogLayerState, PostProcessFogModel } from './types';

/** 参数文档默认值，reset 时还原。 */
const FOG_DEFAULTS = {
    opacity: 0.8,
    fogBottom: 0,
    fogTop: 800,
    fogModel: 'linear' as PostProcessFogModel,
    density: 0.002,
    falloff: 3,
    fogStartDistance: 0,
    maxCameraHeight: 500000,
    disableSceneFog: true
} as const;

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function cssColor(value: string | Color | undefined, fallback: Color): Color {
    if (value instanceof Color) return Color.clone(value);
    if (typeof value === 'string') return Color.fromCssColorString(value) ?? Color.clone(fallback);
    return Color.clone(fallback);
}

/**
 * 后处理高度雾片元着色器。
 *
 * 核心思路（参考 gis夏夜「Cesium 后处理高度雾：沿视线积分」）：
 * 1. 从 depthTexture 读取深度，反推片元世界坐标；
 * 2. 用 length(world) - u_earthRadiusOnCamera 估算相机/片元高程；
 * 3. 求视线在雾层 [u_fogBottom, u_fogTop] 内的路径与积分起止高度；
 * 4. 对线性/指数浓度模型沿视线做解析积分（把积分换元到竖直方向，除以视线
 *    在径向的投影速率 vh，避免逐点 ray marching）；
 * 5. 用 optical / (optical + 1.0) 软归一化后与雾色混合。
 *
 * 说明：Cesium 14 的后处理 depthTexture 是单通道纹理，`.r` 存的是对数深度
 * （未开对数深度时就是标准深度），直接交给 czm_windowToEyeCoordinates 即可，
 * 它内部会按 LOG_DEPTH 宏自动区分两种编码。
 */
const FOG_SHADER = `
#if __VERSION__ == 300
in vec2 v_textureCoordinates;
#else
varying vec2 v_textureCoordinates;
#endif

uniform sampler2D colorTexture;
uniform sampler2D depthTexture;

uniform vec3 u_fogColor;
uniform float u_fogBottom;
uniform float u_fogTop;
uniform float u_layerThickness;
uniform float u_density;
uniform float u_falloff;
uniform float u_fogModel;        // 0 = linear, 1 = exponential
uniform float u_fogStartDis;     // 起雾距离（米）
uniform float u_maxCameraHeight; // 相机高于该高度无雾
uniform float u_opacity;
uniform float u_earthRadiusOnCamera;
uniform vec3 u_cameraPositionWC;

// 高度 h 处的雾浓度（单位：每米）
float fogDensityAtHeight(float h) {
    float t = clamp((h - u_fogBottom) / u_layerThickness, 0.0, 1.0);
    if (u_fogModel < 0.5) {
        return u_density * (1.0 - t);
    }
    return u_density * exp(-u_falloff * t);
}

// 浓度函数在高度区间 [a, b] 上的解析积分（光学厚度，不含 1/vh 项）
float integrateFog(float a, float b) {
    float ta = clamp((a - u_fogBottom) / u_layerThickness, 0.0, 1.0);
    float tb = clamp((b - u_fogBottom) / u_layerThickness, 0.0, 1.0);
    if (u_fogModel < 0.5) {
        // 线性：∫ g(1 - t) dh = g * R * [t - t²/2]
        return u_density * u_layerThickness * ((tb - 0.5 * tb * tb) - (ta - 0.5 * ta * ta));
    }
    // 指数：∫ g·e^(-k·t) dh = g * R/k * [e^(-k·ta) - e^(-k·tb)]
    float k = u_falloff;
    if (k < 0.01) {
        return u_density * u_layerThickness * (tb - ta);
    }
    return u_density * (u_layerThickness / k) * (exp(-k * ta) - exp(-k * tb));
}

void main() {
#if __VERSION__ == 300
    vec4 sceneColor = texture(colorTexture, v_textureCoordinates);
    float depth = texture(depthTexture, v_textureCoordinates).r;
#else
    vec4 sceneColor = texture2D(colorTexture, v_textureCoordinates);
    float depth = texture2D(depthTexture, v_textureCoordinates).r;
#endif

    vec4 result = sceneColor;

    float cameraHeight = length(u_cameraPositionWC) - u_earthRadiusOnCamera;
    bool fogOn = u_opacity > 0.0 && u_fogTop > u_fogBottom && cameraHeight <= u_maxCameraHeight;
    if (fogOn) {
        float h0 = cameraHeight;
        // 天空 / 远平面无几何：深度接近 1
        float isSky = step(0.999, depth);

        // 视线方向（世界系）：与深度无关，几何与天空通用。
        // czm_windowToEyeCoordinates 返回的 xyz 即视线方向（z 为 -1），归一化即可。
        vec4 eyeForDir = czm_windowToEyeCoordinates(gl_FragCoord.xy, min(depth, 0.5));
        vec3 worldDir = normalize((czm_inverseView * vec4(normalize(eyeForDir.xyz), 0.0)).xyz);

        // 视线在竖直（地心径向）方向的投影速率，带符号：向上为正。
        vec3 radial = u_cameraPositionWC / max(length(u_cameraPositionWC), 1.0);
        float vh = dot(worldDir, radial);
        float vhAbs = abs(vh);

        // 片元端高度与相机-片元距离；天空按视线方向延伸到无穷处理。
        float hFar;
        float distToFar;
        if (isSky > 0.5) {
            hFar = vh >= 0.0 ? 1.0e9 : -1.0e9;
            distToFar = 1.0e7;
        } else {
            vec4 eyeCoordinate = czm_windowToEyeCoordinates(gl_FragCoord.xy, depth);
            eyeCoordinate /= eyeCoordinate.w;
            vec4 world4 = czm_inverseView * eyeCoordinate;
            vec3 worldPos = world4.xyz / world4.w;
            hFar = length(worldPos) - u_earthRadiusOnCamera;
            distToFar = length(worldPos - u_cameraPositionWC);
        }

        // 起雾距离处的高度（高度沿视线线性变化：h(s) = h0 + vh * s）
        float hNear = h0 + vh * u_fogStartDis;
        float hLo = min(hNear, hFar);
        float hHi = max(hNear, hFar);
        float a = clamp(hLo, u_fogBottom, u_fogTop);
        float b = clamp(hHi, u_fogBottom, u_fogTop);

        float fogAmount = 0.0;
        if (b > a) {
            if (vhAbs > 0.02) {
                float optical = integrateFog(a, b) / vhAbs;
                fogAmount = optical / (optical + 1.0);
            } else {
                // 平视退化：高度几乎不变，直接用当前高度浓度乘以雾内路径长度。
                float inside = step(u_fogBottom, h0) * step(h0, u_fogTop);
                float pathLen = max(distToFar - u_fogStartDis, 0.0);
                if (isSky > 0.5) {
                    pathLen = 1.0e7;
                }
                float optical = fogDensityAtHeight(clamp(h0, u_fogBottom, u_fogTop)) * pathLen * inside;
                fogAmount = optical / (optical + 1.0);
            }
        }

        result.rgb = mix(result.rgb, u_fogColor, clamp(fogAmount * u_opacity, 0.0, 1.0));
    }

#if __VERSION__ == 300
    out_FragColor = result;
#else
    gl_FragColor = result;
#endif
}`;

/**
 * Cesium 后处理高度雾：在屏幕空间把雾浓度沿视线做解析积分。
 *
 * 本层用单个 PostProcessStage 实现：对每个像素从深度反推世界坐标，按相机/片元高程
 * 求视线穿过雾层的路径，对线性或指数浓度模型解析积分，得到与视角相关的雾量——
 * 同一目标点，视线越平穿过雾层越长雾越浓，越垂直雾越淡。
 */
export class PostProcessFogLayer {
    private readonly scene: Scene;
    private stage?: PostProcessStage;
    private state: PostProcessFogLayerState;
    private destroyed = false;
    private readonly baselineSceneFog: boolean;
    private readonly fogColorVec3 = new Cartesian3();
    private readonly scratchCartographic = new Cartographic();

    constructor(viewer: Viewer, options: PostProcessFogLayerOptions = {}) {
        if (!viewer?.scene?.postProcessStages) {
            throw new TypeError('[PostProcessFogLayer] viewer 必须是有效的 Cesium Viewer。');
        }
        this.scene = viewer.scene;
        this.baselineSceneFog = this.scene.fog.enabled;
        this.state = this.normalizeState(options);
        this.updateFogColor();
        this.stage = this.scene.postProcessStages.add(new PostProcessStage({
            name: 'wmcs-post-process-fog',
            fragmentShader: FOG_SHADER,
            uniforms: {
                u_fogColor: () => this.fogColorVec3,
                u_fogBottom: () => this.state.fogBottom,
                u_fogTop: () => this.state.fogTop,
                u_layerThickness: () => Math.max(this.state.fogTop - this.state.fogBottom, 1e-4),
                u_density: () => this.state.density,
                u_falloff: () => this.state.falloff,
                u_fogModel: () => (this.state.fogModel === 'exponential' ? 1 : 0),
                u_fogStartDis: () => this.state.fogStartDistance,
                u_maxCameraHeight: () => this.state.maxCameraHeight,
                u_opacity: () => this.state.opacity,
                u_earthRadiusOnCamera: () => this.computeEarthRadiusOnCamera(),
                u_cameraPositionWC: () => this.scene.camera.positionWC
            }
        })) as PostProcessStage;
        this.apply();
    }

    get options(): PostProcessFogLayerState {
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

    setOpacity(opacity: number): this {
        this.assertAlive();
        this.state.opacity = clamp(opacity, 0, 1);
        return this;
    }

    setColor(color: string | Color): this {
        this.assertAlive();
        this.state.color = cssColor(color, Color.WHITE);
        this.updateFogColor();
        return this;
    }

    /** 雾底高度（米）：低于该高度为满雾。 */
    setFogBottom(fogBottom: number): this {
        this.assertAlive();
        this.state.fogBottom = Math.max(0, fogBottom);
        return this;
    }

    /** 雾顶高度（米）：高于该高度无雾；0 或 ≤ 雾底时关闭高度雾。 */
    setFogTop(fogTop: number): this {
        this.assertAlive();
        this.state.fogTop = Math.max(0, fogTop);
        return this;
    }

    setFogModel(fogModel: PostProcessFogModel): this {
        this.assertAlive();
        this.state.fogModel = fogModel === 'exponential' ? 'exponential' : 'linear';
        return this;
    }

    /** 浓度系数（线性模型为雾底处每米浓度）。 */
    setDensity(density: number): this {
        this.assertAlive();
        this.state.density = clamp(density, 0, 0.1);
        return this;
    }

    /** 指数模型衰减系数（越大低处衰减越快）。 */
    setFalloff(falloff: number): this {
        this.assertAlive();
        this.state.falloff = Math.max(0, falloff);
        return this;
    }

    /** 起雾距离（米）：相机到该距离内不累积雾。 */
    setFogStartDistance(distance: number): this {
        this.assertAlive();
        this.state.fogStartDistance = Math.max(0, distance);
        return this;
    }

    /** 相机高于该高度（米）时关闭雾。 */
    setMaxCameraHeight(height: number): this {
        this.assertAlive();
        this.state.maxCameraHeight = Math.max(0, height);
        return this;
    }

    /** 激活时是否关闭 Cesium 内置 scene.fog 以避免距离雾叠加。 */
    setDisableSceneFog(disable: boolean): this {
        this.assertAlive();
        this.state.disableSceneFog = Boolean(disable);
        this.apply();
        return this;
    }

    /** 一次性更新多个参数。 */
    setOptions(options: PostProcessFogLayerOptions): this {
        this.assertAlive();
        this.state = this.normalizeState({ ...this.state, ...options });
        this.updateFogColor();
        this.apply();
        return this;
    }

    /** 还原为文档默认值（不改变 visible 与 disableSceneFog）。 */
    reset(): this {
        this.assertAlive();
        this.state.opacity = FOG_DEFAULTS.opacity;
        this.state.fogBottom = FOG_DEFAULTS.fogBottom;
        this.state.fogTop = FOG_DEFAULTS.fogTop;
        this.state.fogModel = FOG_DEFAULTS.fogModel;
        this.state.density = FOG_DEFAULTS.density;
        this.state.falloff = FOG_DEFAULTS.falloff;
        this.state.fogStartDistance = FOG_DEFAULTS.fogStartDistance;
        this.state.maxCameraHeight = FOG_DEFAULTS.maxCameraHeight;
        this.apply();
        return this;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        if (this.stage) {
            this.scene.postProcessStages.remove(this.stage);
            this.stage = undefined;
        }
        if (this.state.disableSceneFog) {
            this.scene.fog.enabled = this.baselineSceneFog;
        }
    }

    /** 近似的地球半径：相机位置地心距减去相机椭球高，用于「地心距 - 半径」估高。 */
    private computeEarthRadiusOnCamera(): number {
        const worldPosition = this.scene.camera.positionWC;
        const cartographic = Ellipsoid.WGS84.cartesianToCartographic(worldPosition, this.scratchCartographic);
        return Cartesian3.magnitude(worldPosition) - cartographic.height;
    }

    private updateFogColor(): void {
        Cartesian3.fromElements(
            this.state.color.red,
            this.state.color.green,
            this.state.color.blue,
            this.fogColorVec3
        );
    }

    private normalizeState(options: PostProcessFogLayerOptions): PostProcessFogLayerState {
        return {
            visible: options.visible !== false,
            color: cssColor(options.color, Color.fromCssColorString('#dce9f5') ?? Color.WHITE),
            opacity: clamp(options.opacity ?? FOG_DEFAULTS.opacity, 0, 1),
            fogBottom: Math.max(0, options.fogBottom ?? FOG_DEFAULTS.fogBottom),
            fogTop: Math.max(0, options.fogTop ?? FOG_DEFAULTS.fogTop),
            fogModel: options.fogModel === 'exponential' ? 'exponential' : 'linear',
            density: clamp(options.density ?? FOG_DEFAULTS.density, 0, 0.1),
            falloff: Math.max(0, options.falloff ?? FOG_DEFAULTS.falloff),
            fogStartDistance: Math.max(0, options.fogStartDistance ?? FOG_DEFAULTS.fogStartDistance),
            maxCameraHeight: Math.max(0, options.maxCameraHeight ?? FOG_DEFAULTS.maxCameraHeight),
            disableSceneFog: options.disableSceneFog !== false
        };
    }

    private apply(): void {
        if (this.stage) this.stage.enabled = this.state.visible;
        if (this.state.disableSceneFog) {
            this.scene.fog.enabled = this.state.visible ? false : this.baselineSceneFog;
        }
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[PostProcessFogLayer] 图层已销毁。');
    }
}

/** 便于示例页面直接创建一套后处理视线积分高度雾。 */
export function createPostProcessFogDemo(viewer: Viewer, options: PostProcessFogLayerOptions = {}): PostProcessFogLayer {
    return new PostProcessFogLayer(viewer, options);
}
