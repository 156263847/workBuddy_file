import {
    BlendingState,
    BoundingSphere,
    Cartesian3,
    Color,
    ComponentDatatype,
    Matrix4,
    PrimitiveType,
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
import { BOLT_VERTEX_FLOATS } from './lightning-bolt';

export interface LightningBoltStyle {
    /** 核心通道颜色。 */
    color: Color;
    /** 外层光晕颜色。 */
    glowColor: Color;
    /** 核心线宽（像素）。 */
    thickness: number;
    /** 光晕总宽度（像素）。 */
    glowWidth: number;
    /** 整体亮度 0~1。 */
    intensity: number;
}

export interface LightningBoltPrimitiveOptions {
    /** 区域中心（ECEF）。 */
    origin: Cartesian3;
    /** 区域中心的东向单位向量。 */
    east: Cartesian3;
    /** 区域中心的北向单位向量。 */
    north: Cartesian3;
    /** 区域中心的天向单位向量。 */
    up: Cartesian3;
    boundingSphere: BoundingSphere;
    style: LightningBoltStyle;
}

function buildVertexShader(glsl300: boolean): string {
    const prefix = glsl300
        ? `in vec3 a_start;
in vec3 a_end;
in float a_t;
in float a_side;
out float v_alpha;
out float v_side;
`
        : `attribute vec3 a_start;
attribute vec3 a_end;
attribute float a_t;
attribute float a_side;
varying float v_alpha;
varying float v_side;
`;
    return `${prefix}
uniform vec3 u_origin;
uniform vec3 u_east;
uniform vec3 u_north;
uniform vec3 u_up;
uniform float u_halfWidth;
uniform float u_alpha;
uniform float u_flash;
uniform float u_distanceFade;

vec3 boltWorld(vec3 local) {
    return u_origin + u_east * local.x + u_north * local.y + u_up * local.z;
}

void main() {
    vec3 cameraPosition = czm_encodedCameraPositionMCHigh + czm_encodedCameraPositionMCLow;

    vec4 eyeStart = czm_modelViewRelativeToEye * vec4(boltWorld(a_start) - cameraPosition, 1.0);
    vec4 eyeEnd = czm_modelViewRelativeToEye * vec4(boltWorld(a_end) - cameraPosition, 1.0);
    vec4 clipStart = czm_projection * eyeStart;
    vec4 clipEnd = czm_projection * eyeEnd;

    // 任一端点在相机后方时直接丢弃，避免投影翻转导致的异常三角形。
    if (clipStart.w <= 0.0 || clipEnd.w <= 0.0) {
        gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
        v_alpha = 0.0;
        v_side = 0.0;
        return;
    }

    // 屏幕空间法线：让闪电在任何视角下都保持恒定的像素宽度。
    vec2 halfViewport = max(czm_viewport.zw, vec2(1.0)) * 0.5;
    vec2 screenStart = clipStart.xy / clipStart.w * halfViewport;
    vec2 screenEnd = clipEnd.xy / clipEnd.w * halfViewport;
    vec2 delta = screenEnd - screenStart;
    float deltaLength = length(delta);
    vec2 normal = deltaLength > 1e-4 ? vec2(-delta.y, delta.x) / deltaLength : vec2(0.0, 1.0);

    vec4 clip = mix(clipStart, clipEnd, a_t);
    clip.xy += normal * (u_halfWidth * a_side) / halfViewport * clip.w;

    gl_Position = clip;
    v_alpha = u_alpha * u_flash * u_distanceFade;
    v_side = a_side;
    // 对数深度：由 Cesium 内置函数写入 v_depthFromNearPlusOne 并修正 z。
    czm_vertexLogDepth();
}
`;
}

function buildFragmentShader(glsl300: boolean): string {
    const prefix = glsl300
        ? `precision highp float;
in float v_alpha;
in float v_side;
`
        : `precision highp float;
varying float v_alpha;
varying float v_side;
`;
    const output = glsl300 ? 'out_FragColor' : 'gl_FragColor';
    return `${prefix}
uniform vec3 u_color;
uniform float u_softness;

void main() {
    // 带状三角形在边缘处降低亮度：光晕层 softness 大、核心层为 0。
    float soft = 1.0 - abs(v_side) * u_softness;
    float alpha = v_alpha * max(soft, 0.0);
    if (alpha <= 0.002) discard;
#ifdef LOG_DEPTH
    czm_writeLogDepth(v_depthFromNearPlusOne);
#endif
    ${output} = vec4(u_color, alpha);
}
`;
}

/**
 * 闪电几何图元：以屏幕空间加宽的带状三角形绘制折线闪电，
 * 同一份顶点数据画三遍（外层光晕 / 中层过渡 / 核心通道），加法混合叠加出发光效果。
 */
export class LightningBoltPrimitive {
    private readonly origin: Cartesian3;
    private readonly east: Cartesian3;
    private readonly north: Cartesian3;
    private readonly up: Cartesian3;
    private readonly boundingSphere: BoundingSphere;

    private vertexArray?: VertexArrayLike;
    private shaderProgram?: ShaderProgramLike;
    private commands: DrawCommandLike[] = [];
    private geometry?: Float32Array;
    private geometryDirty = true;
    private destroyed = false;

    private readonly coreColor = new Cartesian3();
    private readonly midColor = new Cartesian3();
    private readonly haloColor = new Cartesian3();
    private coreHalfWidth = 1;
    private midHalfWidth = 3;
    private haloHalfWidth = 12;
    private intensity = 1;

    private flash = 0;
    private distanceFade = 1;

    show = true;

    constructor(options: LightningBoltPrimitiveOptions) {
        this.origin = options.origin;
        this.east = options.east;
        this.north = options.north;
        this.up = options.up;
        this.boundingSphere = options.boundingSphere;
        this.applyStyle(options.style);
    }

    /** 更新一次雷击的折线几何；真正的 GPU 资源在下一帧 update 时重建。 */
    setGeometry(geometry: Float32Array): void {
        this.geometry = geometry;
        this.geometryDirty = true;
    }

    setStyle(style: LightningBoltStyle): void {
        this.applyStyle(style);
    }

    /** 亮度包络 0~1，由图层按回击时序驱动。 */
    setFlash(value: number): void {
        this.flash = Math.max(0, Math.min(1, value));
    }

    /** 距离渐隐系数 0~1。 */
    setDistanceFade(value: number): void {
        this.distanceFade = Math.max(0, Math.min(1, value));
    }

    update(frameState: FrameStateLike): void {
        if (this.destroyed || !this.show) return;
        if (!this.geometry || this.geometry.length === 0) return;
        if (this.geometryDirty) this.rebuild(frameState);
        for (const command of this.commands) frameState.commandList.push(command);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.destroyGpuResources();
    }

    isDestroyed(): boolean {
        return this.destroyed;
    }

    private applyStyle(style: LightningBoltStyle): void {
        Cartesian3.fromElements(style.color.red, style.color.green, style.color.blue, this.coreColor);
        Cartesian3.fromElements(style.glowColor.red, style.glowColor.green, style.glowColor.blue, this.haloColor);
        Cartesian3.fromElements(
            style.color.red * 0.6 + style.glowColor.red * 0.4,
            style.color.green * 0.6 + style.glowColor.green * 0.4,
            style.color.blue * 0.6 + style.glowColor.blue * 0.4,
            this.midColor
        );

        const coreHalf = Math.max(0.5, style.thickness * 0.5);
        const midHalf = Math.max(coreHalf + 1, style.thickness * 2.4);
        const haloHalf = Math.max(midHalf + 1, style.glowWidth * 0.5);
        this.coreHalfWidth = coreHalf;
        this.midHalfWidth = midHalf;
        this.haloHalfWidth = haloHalf;
        this.intensity = Math.max(0, Math.min(1, style.intensity));
    }

    private destroyGpuResources(): void {
        this.vertexArray?.destroy();
        this.shaderProgram?.destroy();
        this.vertexArray = undefined;
        this.shaderProgram = undefined;
        this.commands = [];
    }

    private rebuild(frameState: FrameStateLike): void {
        const geometry = this.geometry;
        if (!geometry) return;

        const context = frameState.context as unknown as {
            _gl: WebGL2RenderingContext;
            webgl2?: boolean;
        };
        const webgl2 =
            Boolean(context.webgl2) ||
            (typeof WebGL2RenderingContext !== 'undefined' && context._gl instanceof WebGL2RenderingContext);
        const useGLSL300 = webgl2 && typeof cesiumInternal.demodernizeShader === 'function';

        this.destroyGpuResources();

        const stride = BOLT_VERTEX_FLOATS * 4;
        const vertexBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: geometry,
            usage: WebGLConstants.STATIC_DRAW
        });

        this.vertexArray = new cesiumInternal.VertexArray({
            context,
            attributes: [
                {
                    index: 0,
                    vertexBuffer,
                    componentsPerAttribute: 3,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 0,
                    strideInBytes: stride,
                    instanceDivisor: 0
                },
                {
                    index: 1,
                    vertexBuffer,
                    componentsPerAttribute: 3,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 12,
                    strideInBytes: stride,
                    instanceDivisor: 0
                },
                {
                    index: 2,
                    vertexBuffer,
                    componentsPerAttribute: 1,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 24,
                    strideInBytes: stride,
                    instanceDivisor: 0
                },
                {
                    index: 3,
                    vertexBuffer,
                    componentsPerAttribute: 1,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 28,
                    strideInBytes: stride,
                    instanceDivisor: 0
                }
            ]
        }) as unknown as VertexArrayLike;

        const attributeLocations = { a_start: 0, a_end: 1, a_t: 2, a_side: 3 };

        const renderState = cesiumInternal.RenderState.fromCache({
            cull: { enabled: false },
            depthTest: { enabled: true },
            depthMask: false,
            blending: BlendingState.ADDITIVE_BLEND
        }) as unknown as RenderStateLike;

        this.shaderProgram = cesiumInternal.ShaderProgram.fromCache({
            context,
            vertexShaderSource: new cesiumInternal.ShaderSource({ sources: [buildVertexShader(useGLSL300)] }),
            fragmentShaderSource: new cesiumInternal.ShaderSource({ sources: [buildFragmentShader(useGLSL300)] }),
            attributeLocations
        }) as unknown as ShaderProgramLike;

        const vertexCount = geometry.length / BOLT_VERTEX_FLOATS;

        const createCommand = (
            color: Cartesian3,
            halfWidth: number,
            alpha: number,
            softness: number
        ): DrawCommandLike => new cesiumInternal.DrawCommand({
            boundingVolume: this.boundingSphere,
            modelMatrix: Matrix4.IDENTITY,
            primitiveType: PrimitiveType.TRIANGLES,
            pass: cesiumInternal.Pass.TRANSLUCENT,
            shaderProgram: this.shaderProgram,
            renderState,
            vertexArray: this.vertexArray,
            count: vertexCount,
            uniformMap: {
                u_origin: () => this.origin,
                u_east: () => this.east,
                u_north: () => this.north,
                u_up: () => this.up,
                u_halfWidth: () => halfWidth,
                u_color: () => color,
                u_alpha: () => alpha * this.intensity,
                u_flash: () => this.flash,
                u_distanceFade: () => this.distanceFade,
                u_softness: () => softness
            }
        }) as unknown as DrawCommandLike;

        this.commands = [
            createCommand(this.haloColor, this.haloHalfWidth, 0.22, 1),
            createCommand(this.midColor, this.midHalfWidth, 0.5, 0.55),
            createCommand(this.coreColor, this.coreHalfWidth, 1, 0)
        ];
        this.geometryDirty = false;
    }
}
