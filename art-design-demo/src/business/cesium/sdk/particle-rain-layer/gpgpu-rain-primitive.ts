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
import type { ParticleRainRegion } from './types';

export interface GpgpuRainPrimitiveOptions {
    region: ParticleRainRegion;
    minHeight: number;
    height: number;
    particleCount: number;
    fallSpeed: number;
    dropSize: number;
    windEast: number;
    windNorth: number;
    color: Color;
    opacity: number;
    fadeDistance: number;
}

function buildVertexShader(glsl300: boolean): string {
    const prefix = glsl300
        ? `in float a_flag; // 0=雨滴头(下), 1=拖尾(上)
in vec2 a_uv;   // 实例化：粒子网格 uv
out float v_flag;
out float v_alpha;
out float v_viewZ;
`
        : `attribute float a_flag; // 0=雨滴头(下), 1=拖尾(上)
attribute vec2 a_uv;   // 实例化：粒子网格 uv
varying float v_flag;
varying float v_alpha;
varying float v_viewZ;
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
uniform float u_dropLen;

float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
    float flag = a_flag;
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

    // 生命周期相位：每个粒子错开，持续下落。
    // 注意：h3 必须按“周期内的相位”错开，若直接 t = u_time + h3*period，
    // 则 h3*period*fallSpeed = h3*heightSpan 是 heightSpan 的整数倍，mod 后会抵消，
    // 导致所有粒子同相位下落（一片整体平移，而不是一滴一滴）。
    float period = u_heightSpan / max(u_fallSpeed, 0.001);
    float elapsed = u_time + h3 * period;
    float t = mod(elapsed, period);
    float fall = t * u_fallSpeed;
    float h = u_minHeight + (u_heightSpan - fall);

    // 东风/北风参数：直接把整个降雨场沿东西/南北方向平移（米），
    // 粒子在雨场内的分布与下落轨迹不受影响（始终垂直下落）。
    vec3 world = u_center
        + u_east * (local.x + u_windEast)
        + u_north * (local.y + u_windNorth)
        + u_up * h;

    // 生命周期透明度：顶部/底部渐隐，避免跳变
    float life = (h - u_minHeight) / u_heightSpan;
    v_alpha = smoothstep(0.0, 0.08, life) * (1.0 - smoothstep(0.9, 1.0, life));

    // 世界空间雨滴：垂直向下的短线段（雨滴头在下、拖尾在上）。
    // flag=0 是雨滴头（下方、亮），flag=1 是拖尾（上方、淡）。
    vec3 p = world + u_up * u_dropLen * flag;

    vec3 camPos = czm_encodedCameraPositionMCHigh + czm_encodedCameraPositionMCLow;
    vec3 rel = p - camPos;
    vec4 eye = czm_modelViewRelativeToEye * vec4(rel, 1.0);
    v_viewZ = max(-eye.z, 0.0);

    vec4 clip = czm_projection * eye;
    gl_Position = clip;
    v_flag = 1.0 - flag; // 1=头(亮), 0=尾(淡)
    v_depthFromNearPlusOne = (clip.w - czm_currentFrustum.x) + 1.0;
}
`;
}

function buildFragmentShader(glsl300: boolean): string {
    const prefix = glsl300
        ? `precision highp float;
in float v_flag;
in float v_alpha;
in float v_viewZ;
`
        : `precision highp float;
varying float v_flag;
varying float v_alpha;
varying float v_viewZ;
`;
    const output = glsl300 ? 'out_FragColor' : 'gl_FragColor';
    return `${prefix}
uniform vec3 u_color;
uniform float u_opacity;
uniform float u_fadeDistance;

void main() {
    // 雨滴：底部亮（雨滴头）、顶部淡（拖尾）
    float head = mix(0.12, 1.0, v_flag);
    float distFade = 1.0 - clamp(v_viewZ / max(u_fadeDistance, 1.0), 0.0, 1.0);
    float alpha = v_alpha * u_opacity * distFade * head;
    if (alpha <= 0.004) discard;
    ${output} = vec4(u_color * (0.55 + 0.45 * head), alpha);
}
`;
}

/**
 * GPGPU 降雨图元（实例化绘制）：所有雨滴的位置/生命周期都在 GPU 顶点着色器里计算，
 * 每个雨滴是一条垂直向下的世界空间短线段（雨滴头亮、拖尾淡）；
 * 东风/北风参数用于整体平移整个降雨场。
 * 基础几何只有 1 条线段（2 顶点），通过 instanceDivisor=1 的 a_uv 属性 + instanceCount
 * 一次性绘制全部雨滴，CPU 每帧只推一个 DrawCommand。
 */
export class GpgpuRainPrimitive {
    private readonly options: GpgpuRainPrimitiveOptions;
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
    private dropLen = 20;
    private windEast = 0;
    private windNorth = 0;
    private colorVec = new Cartesian3();
    private opacity = 0;
    private fadeDistance = 50000;

    show = true;

    constructor(
        options: GpgpuRainPrimitiveOptions,
        timeUniform: () => number = () => (performance.now() / 1000) % 100000
    ) {
        this.options = options;
        this.timeUniform = timeUniform;
        this.applyGeometry(options);
        this.boundingSphere = this.computeBoundingSphere(options);
    }

    setFallSpeed(v: number): void { this.fallSpeed = Math.max(0, v); }
    setDropSize(v: number): void { this.dropLen = Math.max(0, v); }
    setWind(east: number, north: number): void { this.windEast = east; this.windNorth = north; }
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

    private applyGeometry(options: GpgpuRainPrimitiveOptions): void {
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
        this.dropLen = options.dropSize;
        this.windEast = options.windEast;
        this.windNorth = options.windNorth;
        this.opacity = options.opacity;
        this.fadeDistance = options.fadeDistance;
        Cartesian3.fromElements(options.color.red, options.color.green, options.color.blue, this.colorVec);
    }

    private computeBoundingSphere(options: GpgpuRainPrimitiveOptions): BoundingSphere {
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

        // 实例化绘制：基础几何只有一条线段（2 个顶点），每个雨滴是一个实例。
        // 属性 0：a_flag（逐顶点，0=雨滴头 / 1=拖尾）。
        const flagBuffer = new Float32Array([0, 1]);
        // 属性 1：a_uv（逐实例，divisor=1，每个实例一份网格 uv，用于 hash 出该雨滴的位置/相位）。
        const uvArray = new Float32Array(count * 2);
        for (let i = 0; i < count; i++) {
            uvArray[i * 2] = (i % width) / width;
            uvArray[i * 2 + 1] = Math.floor(i / width) / height;
        }

        const flagVertexBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: flagBuffer,
            usage: WebGLConstants.STATIC_DRAW
        });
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
                    vertexBuffer: flagVertexBuffer,
                    componentsPerAttribute: 1,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 0,
                    strideInBytes: 4,
                    instanceDivisor: 0
                },
                {
                    index: 1,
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

        const attributeLocations = { a_flag: 0, a_uv: 1 };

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
            primitiveType: PrimitiveType.LINES,
            pass: cesiumInternal.Pass.TRANSLUCENT,
            shaderProgram: this.shaderProgram,
            renderState: this.renderState,
            vertexArray: this.vertexArray,
            count: 2,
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
                u_dropLen: () => that.dropLen,
                u_color: () => that.colorVec,
                u_opacity: () => that.opacity,
                u_fadeDistance: () => that.fadeDistance
            }
        }) as unknown as DrawCommandLike;
    }
}
