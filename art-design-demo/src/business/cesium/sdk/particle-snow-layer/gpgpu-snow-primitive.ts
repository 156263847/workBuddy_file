import {
    BlendingState,
    BoundingSphere,
    Cartesian3,
    Cartesian4,
    Color,
    ComponentDatatype,
    Ellipsoid,
    Matrix4,
    PrimitiveType,
    Transforms,
    WebGLConstants
} from 'cesium';
import {
    cesiumInternal,
    type DrawCommandLike,
    type FrameStateLike,
    type RenderStateLike,
    type ShaderProgramLike,
    type VertexArrayLike
} from './cesium-internal';
import type { ParticleSnowRegion } from './types';

export interface GpgpuSnowPrimitiveOptions {
    region: ParticleSnowRegion;
    minHeight: number;
    height: number;
    particleCount: number;
    fallSpeed: number;
    flakeSize: number;
    windEast: number;
    windNorth: number;
    swayAmplitude: number;
    swayFrequency: number;
    color: Color;
    opacity: number;
    fadeDistance: number;
}

function buildVertexShader(glsl300: boolean): string {
    const prefix = glsl300
        ? `in vec2 a_uv;   // 实例化：粒子网格 uv
out float v_alpha;
out float v_viewZ;
out float v_rot;
out float v_seed;
`
        : `attribute vec2 a_uv;   // 实例化：粒子网格 uv
varying float v_alpha;
varying float v_viewZ;
varying float v_rot;
varying float v_seed;
`;
    return `${prefix}
uniform float u_time;
uniform vec3 u_center;
uniform vec3 u_east;
uniform vec3 u_north;
uniform vec3 u_up;
uniform float u_halfWidth;
uniform float u_halfLength;
uniform float u_radius;
uniform float u_minHeight;
uniform float u_heightSpan;
uniform float u_fallSpeed;
uniform float u_windEast;
uniform float u_windNorth;
uniform float u_flakeSize;
uniform float u_swayAmplitude;
uniform float u_swayFrequency;

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
    vec2 uv = a_uv;

    float h1 = hash(uv);
    float h2 = hash(uv + vec2(17.31, 51.07));
    float h3 = hash(uv + vec2(91.13, 7.71));

    vec2 local;
    float wrapW = u_halfWidth * 2.0;
    float wrapL = u_halfLength * 2.0;
    if (u_radius > 0.0) {
        float r = u_radius * sqrt(h1);
        float a = h2 * 6.28318530718;
        local = vec2(cos(a), sin(a)) * r;
    } else {
        local = vec2((h1 - 0.5) * wrapW, (h2 - 0.5) * wrapL);
    }

    // 生命周期相位：每个雪花错开，持续飘落。
    float period = u_heightSpan / max(u_fallSpeed, 0.001);
    float elapsed = u_time + h3 * period;
    float t = mod(elapsed, period);
    float fall = t * u_fallSpeed;
    float h = u_minHeight + (u_heightSpan - fall);

    // 雪花横向摆动：每个雪花相位错开，缓慢左右飘动，模拟被风吹得打旋。
    float sway = sin(u_time * u_swayFrequency + h3 * 6.28318530718) * u_swayAmplitude;
    float sway2 = cos(u_time * u_swayFrequency * 0.7 + h2 * 6.28318530718) * u_swayAmplitude * 0.5;

    // 东风/北风参数：整体平移整个降雪场（米），雪花在雪场内的分布不受影响。
    vec3 world = u_center
        + u_east * (local.x + u_windEast + sway)
        + u_north * (local.y + u_windNorth + sway2)
        + u_up * h;

    // 生命周期透明度：顶部/底部渐隐，避免跳变
    float life = (h - u_minHeight) / u_heightSpan;
    v_alpha = smoothstep(0.0, 0.08, life) * (1.0 - smoothstep(0.9, 1.0, life));

    vec3 camPos = czm_encodedCameraPositionMCHigh + czm_encodedCameraPositionMCLow;
    vec3 rel = world - camPos;
    vec4 eye = czm_modelViewRelativeToEye * vec4(rel, 1.0);
    v_viewZ = max(-eye.z, 0.1);

    // 每片雪花的随机朝向与相位，片段着色器据此绘制六角雪花图案
    v_rot = h2 * 6.28318530718;
    v_seed = h3;

    vec4 clip = czm_projection * eye;
    gl_Position = clip;

    // 屏幕空间点大小：近处可见六角雪花，远处退化为小点
    float mpp = czm_metersPerPixel(eye, czm_pixelRatio);
    float px = u_flakeSize / max(mpp, 1e-6);
    gl_PointSize = clamp(px, 2.0, 64.0);

    v_depthFromNearPlusOne = (clip.w - czm_currentFrustum.x) + 1.0;
}
`;
}

function buildFragmentShader(glsl300: boolean): string {
    const prefix = glsl300
        ? `precision highp float;
in float v_alpha;
in float v_viewZ;
in float v_rot;
in float v_seed;
`
        : `precision highp float;
varying float v_alpha;
varying float v_viewZ;
varying float v_rot;
varying float v_seed;
`;
    const output = glsl300 ? 'out_FragColor' : 'gl_FragColor';
    return `${prefix}
uniform vec3 u_color;
uniform float u_opacity;
uniform float u_fadeDistance;

// 正六边形 SDF：返回负值在内部、正值在外部（平顶朝向）。
float sdHexagon(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
}

// 胶囊（带圆头线段）SDF：用于六条主枝与侧枝，圆头更接近图标感。
float sdCapsule(vec2 p, vec2 a, vec2 b, float r) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h) - r;
}

void main() {
    // 点精灵局部坐标：中心为原点，范围约 [-1, 1]
    vec2 p = gl_PointCoord * 2.0 - 1.0;

    // 每片雪花随机旋转，朝向各不相同
    float c = cos(v_rot);
    float s = sin(v_rot);
    p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);

    // 旋转矩阵常量：±60°（侧枝方向）、+30°（让六边形顶点对准主枝）
    const float PI3 = 1.0471975512;
    mat2 rotPlus = mat2(0.5, 0.8660254, -0.8660254, 0.5);
    mat2 rotMinus = mat2(0.5, -0.8660254, 0.8660254, 0.5);
    mat2 rot30 = mat2(0.8660254, 0.5, -0.5, 0.8660254);

    float w = 0.055;
    float dArms = 1.0;
    for (int i = 0; i < 6; i++) {
        float ang = float(i) * PI3;
        vec2 dir = vec2(cos(ang), sin(ang));
        vec2 dp = rotPlus * dir;
        vec2 dm = rotMinus * dir;

        // 主枝
        dArms = min(dArms, sdCapsule(p, vec2(0.0), dir * 0.86, w));
        // 第一对侧枝（中段，向外张开）
        dArms = min(dArms, sdCapsule(p, dir * 0.40, dir * 0.40 + dp * 0.26, w * 0.8));
        dArms = min(dArms, sdCapsule(p, dir * 0.40, dir * 0.40 + dm * 0.26, w * 0.8));
        // 第二对侧枝（近梢）
        dArms = min(dArms, sdCapsule(p, dir * 0.64, dir * 0.64 + dp * 0.18, w * 0.8));
        dArms = min(dArms, sdCapsule(p, dir * 0.64, dir * 0.64 + dm * 0.18, w * 0.8));
    }

    // 中心正六边形（实心核），旋转 30° 使六个顶点对准六条主枝
    float hub = sdHexagon(rot30 * p, 0.22);

    // 组合形状：六条主枝 + 两侧枝 + 中心六边形核
    float d = min(dArms, hub);
    float shape = 1.0 - smoothstep(-0.02, 0.02, d);

    // 随雪花相位轻微明暗抖动
    float flicker = 0.92 + 0.08 * sin(v_seed * 6.28318530718);

    float distFade = 1.0 - clamp(v_viewZ / max(u_fadeDistance, 1.0), 0.0, 1.0);
    float alpha = v_alpha * u_opacity * distFade * shape * flicker;
    if (alpha <= 0.004) discard;
    ${output} = vec4(u_color * 0.9, alpha);
}
`;
}

/**
 * GPGPU 降雪图元（实例化点精灵）：所有雪花的位置/生命周期都在 GPU 顶点着色器里计算，
 * 以 POINTS 点精灵绘制，点大小按「雪花世界尺寸 / 视距」换算，近处展开成六角雪花图案、
 * 远处退化为小点；并带横向摆动。东风/北风参数用于整体平移整个降雪场。
 * 基础几何只有 1 个点（1 顶点），通过 instanceDivisor=1 的 a_uv 属性 + instanceCount
 * 一次性绘制全部雪花，CPU 每帧只推一个 DrawCommand。
 */
export class GpgpuSnowPrimitive {
    private readonly options: GpgpuSnowPrimitiveOptions;
    private readonly boundingSphere: BoundingSphere;
    private readonly timeUniform: () => number;

    private vertexArray?: VertexArrayLike;
    private shaderProgram?: ShaderProgramLike;
    private renderState?: RenderStateLike;
    private drawCommand?: DrawCommandLike;
    private destroyed = false;

    private center = new Cartesian3();
    private east = new Cartesian3();
    private north = new Cartesian3();
    private up = new Cartesian3();
    private halfWidth = 0;
    private halfLength = 0;
    private radius = 0;
    private minHeight = 0;
    private heightSpan = 0;
    private fallSpeed = 0;
    private flakeSize = 6;
    private windEast = 0;
    private windNorth = 0;
    private swayAmplitude = 0;
    private swayFrequency = 0;
    private colorVec = new Cartesian3();
    private opacity = 0;
    private fadeDistance = 50000;

    show = true;

    constructor(
        options: GpgpuSnowPrimitiveOptions,
        timeUniform: () => number = () => (performance.now() / 1000) % 100000
    ) {
        this.options = options;
        this.timeUniform = timeUniform;
        this.applyGeometry(options);
        this.boundingSphere = this.computeBoundingSphere(options);
    }

    setFallSpeed(v: number): void { this.fallSpeed = Math.max(0, v); }
    setFlakeSize(v: number): void { this.flakeSize = Math.max(0, v); }
    setWind(east: number, north: number): void { this.windEast = east; this.windNorth = north; }
    setSway(amplitude: number, frequency: number): void {
        this.swayAmplitude = Math.max(0, amplitude);
        this.swayFrequency = Math.max(0, frequency);
    }
    setOpacity(v: number): void { this.opacity = Math.max(0, Math.min(1, v)); }
    setFadeDistance(v: number): void { this.fadeDistance = Math.max(1, v); }
    setColor(color: Color): void {
        Cartesian3.fromElements(color.red, color.green, color.blue, this.colorVec);
    }

    update(frameState: FrameStateLike): void {
        if (this.destroyed || !this.show) return;
        if (!this.drawCommand) this.createDrawCommand(frameState);
        frameState.commandList.push(this.drawCommand);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.vertexArray?.destroy();
        this.shaderProgram?.destroy();
        this.vertexArray = undefined;
        this.shaderProgram = undefined;
        this.drawCommand = undefined;
    }

    isDestroyed(): boolean {
        return this.destroyed;
    }

    private applyGeometry(options: GpgpuSnowPrimitiveOptions): void {
        const region = options.region;
        const lon = region.type === 'circle' ? region.lon : (region.minLon + region.maxLon) / 2;
        const lat = region.type === 'circle' ? region.lat : (region.minLat + region.maxLat) / 2;

        const surface = Cartesian3.fromDegrees(lon, lat, 0);
        this.center = surface;
        const enu = Transforms.eastNorthUpToFixedFrame(surface, Ellipsoid.WGS84, new Matrix4());
        const column = new Cartesian4();
        Matrix4.getColumn(enu, 0, column);
        this.east = Cartesian3.fromElements(column.x, column.y, column.z, new Cartesian3());
        Matrix4.getColumn(enu, 1, column);
        this.north = Cartesian3.fromElements(column.x, column.y, column.z, new Cartesian3());
        Matrix4.getColumn(enu, 2, column);
        this.up = Cartesian3.fromElements(column.x, column.y, column.z, new Cartesian3());

        if (region.type === 'circle') {
            this.radius = region.radius;
            this.halfWidth = region.radius;
            this.halfLength = region.radius;
        } else {
            const width = Cartesian3.distance(
                Cartesian3.fromDegrees(region.minLon, lat, 0),
                Cartesian3.fromDegrees(region.maxLon, lat, 0)
            );
            const length = Cartesian3.distance(
                Cartesian3.fromDegrees(lon, region.minLat, 0),
                Cartesian3.fromDegrees(lon, region.maxLat, 0)
            );
            this.radius = 0;
            this.halfWidth = width / 2;
            this.halfLength = length / 2;
        }

        this.minHeight = options.minHeight;
        this.heightSpan = Math.max(1, options.height - options.minHeight);
        this.fallSpeed = options.fallSpeed;
        this.flakeSize = options.flakeSize;
        this.windEast = options.windEast;
        this.windNorth = options.windNorth;
        this.swayAmplitude = options.swayAmplitude;
        this.swayFrequency = options.swayFrequency;
        this.opacity = options.opacity;
        this.fadeDistance = options.fadeDistance;
        Cartesian3.fromElements(options.color.red, options.color.green, options.color.blue, this.colorVec);
    }

    private computeBoundingSphere(options: GpgpuSnowPrimitiveOptions): BoundingSphere {
        const region = options.region;
        const lon = region.type === 'circle' ? region.lon : (region.minLon + region.maxLon) / 2;
        const lat = region.type === 'circle' ? region.lat : (region.minLat + region.maxLat) / 2;
        const midHeight = (options.minHeight + options.height) / 2;
        const center = Cartesian3.fromDegrees(lon, lat, midHeight);
        const extent = Math.max(this.halfWidth, this.halfLength);
        const radius = Math.max(extent, this.heightSpan / 2) * 1.3;
        return new BoundingSphere(center, radius);
    }

    private createDrawCommand(frameState: FrameStateLike): void {
        const context = frameState.context as unknown as {
            _gl: WebGL2RenderingContext;
            webgl2?: boolean;
        };
        const webgl2 =
            Boolean(context.webgl2) ||
            (typeof WebGL2RenderingContext !== 'undefined' && context._gl instanceof WebGL2RenderingContext);
        const useGLSL300 = webgl2 && typeof cesiumInternal.demodernizeShader === 'function';

        const count = Math.max(1, Math.floor(this.options.particleCount));
        const width = Math.ceil(Math.sqrt(count));
        const height = Math.ceil(count / width);

        // 实例化绘制：基础几何只有一个点（1 个顶点），每个雪花是一个实例。
        // 属性 0：a_uv（逐实例，divisor=1，每个实例一份网格 uv，用于 hash 出该雪花的位置/相位/旋转）。
        const uvArray = new Float32Array(count * 2);
        for (let i = 0; i < count; i++) {
            uvArray[i * 2] = (i % width) / width;
            uvArray[i * 2 + 1] = Math.floor(i / width) / height;
        }

        const uvVertexBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: uvArray,
            usage: WebGLConstants.STATIC_DRAW
        });

        this.vertexArray = new cesiumInternal.VertexArray({
            context,
            attributes: [
                {
                    index: 0,
                    vertexBuffer: uvVertexBuffer,
                    componentsPerAttribute: 2,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 0,
                    strideInBytes: 8,
                    instanceDivisor: 1
                }
            ]
        }) as unknown as VertexArrayLike;

        const attributeLocations = { a_uv: 0 };

        this.renderState = cesiumInternal.RenderState.fromCache({
            cull: { enabled: false },
            depthTest: { enabled: true },
            depthMask: false,
            blending: BlendingState.ALPHA_BLEND
        }) as unknown as RenderStateLike;

        this.shaderProgram = cesiumInternal.ShaderProgram.fromCache({
            context,
            vertexShaderSource: new cesiumInternal.ShaderSource({ sources: [buildVertexShader(useGLSL300)] }),
            fragmentShaderSource: new cesiumInternal.ShaderSource({ sources: [buildFragmentShader(useGLSL300)] }),
            attributeLocations
        }) as unknown as ShaderProgramLike;

        const that = this;
        this.drawCommand = new cesiumInternal.DrawCommand({
            boundingVolume: this.boundingSphere,
            modelMatrix: Matrix4.IDENTITY,
            primitiveType: PrimitiveType.POINTS,
            pass: cesiumInternal.Pass.TRANSLUCENT,
            shaderProgram: this.shaderProgram,
            renderState: this.renderState,
            vertexArray: this.vertexArray,
            count: 1,
            instanceCount: count,
            uniformMap: {
                u_time: () => that.timeUniform(),
                u_center: () => that.center,
                u_east: () => that.east,
                u_north: () => that.north,
                u_up: () => that.up,
                u_halfWidth: () => that.halfWidth,
                u_halfLength: () => that.halfLength,
                u_radius: () => that.radius,
                u_minHeight: () => that.minHeight,
                u_heightSpan: () => that.heightSpan,
                u_fallSpeed: () => that.fallSpeed,
                u_windEast: () => that.windEast,
                u_windNorth: () => that.windNorth,
                u_flakeSize: () => that.flakeSize,
                u_swayAmplitude: () => that.swayAmplitude,
                u_swayFrequency: () => that.swayFrequency,
                u_color: () => that.colorVec,
                u_opacity: () => that.opacity,
                u_fadeDistance: () => that.fadeDistance
            }
        }) as unknown as DrawCommandLike;
    }
}
