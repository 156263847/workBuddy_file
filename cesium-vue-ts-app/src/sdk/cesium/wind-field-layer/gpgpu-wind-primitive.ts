import {
    BlendingState,
    BoundingSphere,
    Cartesian3,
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

/** 单个箭头实例：世界坐标位置 + 世界空间单位风向 + 风速。 */
export interface WindArrowSample {
    position: Cartesian3;
    direction: Cartesian3;
    speed: number;
}

/** 归一化色标：value 为绝对风速，color 为 rgb（0~1）。 */
export interface GpgpuWindStop {
    value: number;
    color: [number, number, number];
}

export type WindFieldRenderMode = '2d' | '3d';

export interface GpgpuWindPrimitiveOptions {
    samples: WindArrowSample[];
    minSpeed: number;
    maxSpeed: number;
    stops: GpgpuWindStop[];
    arrowSize: number;
    opacity: number;
    fadeDistance: number;
    mode?: WindFieldRenderMode;
}

const RAMP_WIDTH = 256;

interface SamplerLike {
    minificationFilter: number;
    magnificationFilter: number;
    wrapS: number;
    wrapT: number;
}

/** Cesium 统一变量系统所需的 2D 纹理最小接口（与 cloud-volume 的纹理桥接同策略）。 */
class WindRampTexture {
    private readonly gl: WebGLRenderingContext | WebGL2RenderingContext;
    private readonly texture: WebGLTexture;
    private samplerValue: SamplerLike;
    private destroyed = false;

    readonly width: number;
    readonly height: number;

    constructor(context: { _gl: WebGLRenderingContext | WebGL2RenderingContext }, data: Uint8Array) {
        const gl = context._gl;
        this.gl = gl;
        this.width = RAMP_WIDTH;
        this.height = 1;
        this.texture = gl.createTexture() as WebGLTexture;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texture);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, RAMP_WIDTH, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(gl.TEXTURE_2D, null);
        this.samplerValue = {
            minificationFilter: gl.LINEAR,
            magnificationFilter: gl.LINEAR,
            wrapS: gl.CLAMP_TO_EDGE,
            wrapT: gl.CLAMP_TO_EDGE
        };
    }

    get _target(): number { return this.gl.TEXTURE_2D; }
    get _texture(): WebGLTexture { return this.texture; }
    get sampler(): SamplerLike { return this.samplerValue; }
    set sampler(sampler: SamplerLike) { this.samplerValue = sampler; }

    isDestroyed(): boolean { return this.destroyed; }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.gl.deleteTexture(this.texture);
    }
}

function colorAt(stops: GpgpuWindStop[], value: number): [number, number, number] {
    if (stops.length === 0) return [1, 1, 1];
    const first = stops[0]!;
    if (value <= first.value) return first.color;
    const last = stops[stops.length - 1]!;
    if (value >= last.value) return last.color;
    for (let i = 1; i < stops.length; i += 1) {
        const right = stops[i]!;
        if (value <= right.value) {
            const left = stops[i - 1]!;
            const span = right.value - left.value;
            const k = span > 0 ? (value - left.value) / span : 0;
            return [
                left.color[0] + (right.color[0] - left.color[0]) * k,
                left.color[1] + (right.color[1] - left.color[1]) * k,
                left.color[2] + (right.color[2] - left.color[2]) * k
            ];
        }
    }
    return last.color;
}

function buildRamp(stops: GpgpuWindStop[], minSpeed: number, maxSpeed: number): Uint8Array {
    const data = new Uint8Array(RAMP_WIDTH * 4);
    const span = Math.max(1e-9, maxSpeed - minSpeed);
    for (let x = 0; x < RAMP_WIDTH; x += 1) {
        const speed = minSpeed + (x / (RAMP_WIDTH - 1)) * span;
        const rgb = colorAt(stops, speed);
        const offset = x * 4;
        data[offset] = Math.round(rgb[0] * 255);
        data[offset + 1] = Math.round(rgb[1] * 255);
        data[offset + 2] = Math.round(rgb[2] * 255);
        data[offset + 3] = 255;
    }
    return data;
}

/**
 * 构建箭头模板顶点数据。
 * mode='2d': 平面箭头（矩形箭杆 + 三角形箭头，全部在 XY 平面）
 * mode='3d': 立体箭头（六面体箭杆 + 锥形箭头）
 * 箭头沿 +X 轴方向。
 */
function buildArrowTemplate(mode: WindFieldRenderMode = '2d'): { positions: Float32Array; normals: Float32Array; indices: Uint16Array } {
    if (mode === '3d') {
        return buildArrowTemplate3D();
    }
    return buildArrowTemplate2D();
}

function buildArrowTemplate2D(): { positions: Float32Array; normals: Float32Array; indices: Uint16Array } {
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];

    // 流线：非常细长的矩形，模拟线条效果
    const streamLength = 200.0;  // 流线长度
    const streamWidth = 3.0;     // 流线宽度（很细）

    // 4个顶点（细长矩形）
    const verts = [
        [-streamLength / 2, -streamWidth / 2, 0],
        [-streamLength / 2, streamWidth / 2, 0],
        [streamLength / 2, streamWidth / 2, 0],
        [streamLength / 2, -streamWidth / 2, 0],
    ];
    
    for (const vert of verts) {
        positions.push(...vert);
        normals.push(0, 0, 1);
    }
    indices.push(0, 1, 2, 0, 2, 3);

    return {
        positions: new Float32Array(positions),
        normals: new Float32Array(normals),
        indices: new Uint16Array(indices)
    };
}

function buildArrowTemplate3D(): { positions: Float32Array; normals: Float32Array; indices: Uint16Array } {
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];

    // 箭杆：六面体（box），沿 X 轴方向
    const shaftLength = 150.0;
    const shaftHalfW = 10.0; // half-width in Y
    const shaftHalfH = 10.0; // half-height in Z

    // 8 corners of the box
    const x0 = -shaftLength / 2, x1 = shaftLength / 2;
    const y0 = -shaftHalfW, y1 = shaftHalfW;
    const z0 = -shaftHalfH, z1 = shaftHalfH;

    // 6 faces, each face = 4 vertices + 4 indices (2 triangles)
    const faces: { verts: number[][]; normal: number[] }[] = [
        // +Z face (top)
        { verts: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], normal: [0, 0, 1] },
        // -Z face (bottom)
        { verts: [[x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0]], normal: [0, 0, -1] },
        // +Y face (right)
        { verts: [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], normal: [0, 1, 0] },
        // -Y face (left)
        { verts: [[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]], normal: [0, -1, 0] },
        // +X face (tip, connects to cone base)
        { verts: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], normal: [1, 0, 0] },
        // -X face (tail)
        { verts: [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], normal: [-1, 0, 0] },
    ];

    for (const face of faces) {
        const base = positions.length / 3;
        for (const v of face.verts) {
            positions.push(...v);
            normals.push(...face.normal);
        }
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    // 锥形箭头：8 段锥体
    const coneBase = positions.length / 3;
    const coneStart = shaftLength / 2;
    const coneLength = 80.0;
    const coneRadius = 30.0;
    const segments = 8;
    const tipX = coneStart + coneLength;

    // Tip vertex
    positions.push(tipX, 0, 0);
    normals.push(1, 0, 0);
    const tipIdx = positions.length / 3 - 1;

    // Base ring vertices
    const ringBase = positions.length / 3;
    for (let i = 0; i < segments; i++) {
        const angle = (i / segments) * Math.PI * 2;
        const cy = Math.cos(angle) * coneRadius;
        const cz = Math.sin(angle) * coneRadius;
        positions.push(coneStart, cy, cz);
        // Normal: blend of radial + forward
        const nx = 0.3;
        const ny = Math.cos(angle);
        const nz = Math.sin(angle);
        const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
        normals.push(nx / len, ny / len, nz / len);
    }

    // Side triangles
    for (let i = 0; i < segments; i++) {
        const curr = ringBase + i;
        const next = ringBase + ((i + 1) % segments);
        indices.push(curr, next, tipIdx);
    }

    // Base cap (fan from center)
    const capCenter = positions.length / 3;
    positions.push(coneStart, 0, 0);
    normals.push(-1, 0, 0);
    for (let i = 0; i < segments; i++) {
        const curr = ringBase + i;
        const next = ringBase + ((i + 1) % segments);
        indices.push(capCenter, next, curr);
    }

    return {
        positions: new Float32Array(positions),
        normals: new Float32Array(normals),
        indices: new Uint16Array(indices)
    };
}

function buildVertexShader(glsl300: boolean): string {
    const prefix = glsl300
        ? `in vec3 a_position;     // 流线模板顶点（局部坐标）
in vec3 a_normal;       // 法线
in vec4 a_instancePosSpeed;  // xyz 世界坐标，w 风速
in vec3 a_instanceDir;       // 世界空间单位风向
out float v_speedT;
out float v_viewZ;
out vec3 v_normal;
out float v_alphaFade;
out float v_lifeStage;      // 生命周期阶段 [0, 1]
out float v_trailFactor;    // 拖尾因子：尾部 0，头部 1
`
        : `attribute vec3 a_position;     // 流线模板顶点（局部坐标）
attribute vec3 a_normal;       // 法线
attribute vec4 a_instancePosSpeed;  // xyz 世界坐标，w 风速
attribute vec3 a_instanceDir;       // 世界空间单位风向
varying float v_speedT;
varying float v_viewZ;
varying vec3 v_normal;
varying float v_alphaFade;
varying float v_lifeStage;
varying float v_trailFactor;
`;
    return `${prefix}
uniform float u_minSpeed;
uniform float u_maxSpeed;
uniform float u_arrowSize;
uniform float u_time;
uniform bool u_animate;
uniform float u_speedMultiplier;

// 简单哈希函数，用于生成每个实例的随机相位
float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

void main() {
    vec3 worldPos = a_instancePosSpeed.xyz;
    float speed = a_instancePosSpeed.w;
    
    // a_instanceDir 已经是 3D 世界空间方向（通过 ENU 矩阵转换）
    vec3 windDir3D = normalize(a_instanceDir);
    
    // 构建局部坐标系：X 轴沿风向，Y 轴向右，Z 轴向上
    vec3 up = normalize(worldPos);  // 地心到表面的法线方向
    vec3 right = normalize(cross(up, windDir3D));  // Y 轴：向右
    vec3 actualUp = normalize(cross(windDir3D, right));  // Z 轴：向上
    
    // 旋转矩阵：X 轴沿风向，Y 轴向右，Z 轴向上
    mat3 rotation = mat3(windDir3D, right, actualUp);
    
    // 缩放流线模板（世界单位）
    float scale = u_arrowSize * (0.5 + 0.5 * speed);
    vec3 localOffset = rotation * (a_position * scale);
    
    // 计算拖尾因子：根据顶点在流线局部坐标中的 X 位置
    // 尾部（X 最小）= 0，头部（X 最大）= 1
    float streamLength = 200.0 * scale;
    v_trailFactor = clamp((a_position.x + streamLength * 0.5) / streamLength, 0.0, 1.0);
    
    // 动画：沿风向流动 + 生命周期
    vec3 animatedPos = worldPos;
    float alphaFade = 1.0;
    float lifeStage = 0.0;
    
    if (u_animate && speed > 0.5) {
        float phase = hash(worldPos);  // 每个实例的随机相位 [0, 1]
        float flowSpeed = speed * 500.0 * u_speedMultiplier;  // 流动速度（米/秒）× 播放倍速
        float lifetime = 8.0;  // 生命周期（秒）- 更长更平滑
        float t = mod(u_time + phase * lifetime, lifetime) / lifetime;  // [0, 1]
        lifeStage = t;
        
        // 沿风向偏移
        vec3 flowOffset = windDir3D * t * flowSpeed;
        animatedPos = worldPos + flowOffset;
        
        // 生命周期透明度衰减：
        // 0.0-0.15: 淡入（出生）
        // 0.15-0.85: 完全可见（生命期）
        // 0.85-1.0: 淡出（消亡）
        float fadeIn = smoothstep(0.0, 0.15, t);
        float fadeOut = 1.0 - smoothstep(0.85, 1.0, t);
        alphaFade = fadeIn * fadeOut;
        
        // 速度越快，透明度越高（增强流动感）
        float speedBoost = 0.6 + 0.4 * clamp(speed / 15.0, 0.0, 1.0);
        alphaFade *= speedBoost;
    }
    
    // 计算世界坐标
    vec3 world = animatedPos + localOffset;
    
    // 使用相对坐标变换（与雪花图层一致，避免精度问题）
    vec3 camPos = czm_encodedCameraPositionMCHigh + czm_encodedCameraPositionMCLow;
    vec3 rel = world - camPos;
    vec4 eye = czm_modelViewRelativeToEye * vec4(rel, 1.0);
    gl_Position = czm_projection * eye;
    
    // 变换法线到世界空间
    v_normal = normalize(rotation * a_normal);
    v_viewZ = max(-eye.z, 0.1);
    v_speedT = clamp((speed - u_minSpeed) / max(u_maxSpeed - u_minSpeed, 1e-6), 0.0, 1.0);
    v_alphaFade = alphaFade;
    v_lifeStage = lifeStage;
}
`;
}

function buildFragmentShader(glsl300: boolean): string {
    const sample = glsl300 ? 'texture' : 'texture2D';
    const prefix = glsl300
        ? `precision highp float;
in float v_speedT;
in float v_viewZ;
in vec3 v_normal;
in float v_alphaFade;
in float v_lifeStage;
in float v_trailFactor;
`
        : `precision highp float;
varying float v_speedT;
varying float v_viewZ;
varying vec3 v_normal;
varying float v_alphaFade;
varying float v_lifeStage;
varying float v_trailFactor;
`;
    const output = glsl300 ? 'out_FragColor' : 'gl_FragColor';
    return `${prefix}
uniform sampler2D u_ramp;
uniform float u_opacity;
uniform float u_fadeDistance;

void main() {
    // 从色标纹理获取基础颜色
    vec3 base = ${sample}(u_ramp, vec2(v_speedT, 0.5)).rgb;
    
    // 简单光照：环境光 + 漫反射
    vec3 lightDir = normalize(vec3(0.5, 0.3, 1.0));
    float diff = max(dot(normalize(v_normal), lightDir), 0.0);
    float ambient = 0.5;
    vec3 col = base * (ambient + diff * 0.5);
    
    // 流线拖尾效果：尾部透明度低，头部透明度高
    // 使用幂函数增强拖尾效果
    float trailFade = pow(v_trailFactor, 1.5);
    
    // 生命周期增强：在生命中期最亮，两端渐暗
    float lifeBrightness = 1.0;
    if (v_lifeStage > 0.0) {
        // 0.0-0.2: 渐亮（出生）
        // 0.2-0.8: 最亮（生命期）
        // 0.8-1.0: 渐暗（消亡）
        float brightIn = smoothstep(0.0, 0.2, v_lifeStage);
        float brightOut = 1.0 - smoothstep(0.8, 1.0, v_lifeStage);
        lifeBrightness = brightIn * brightOut;
        lifeBrightness = 0.4 + 0.6 * lifeBrightness;  // 保持最低亮度 0.4
    }
    
    // 应用拖尾和生命周期效果
    col *= lifeBrightness;
    
    // 距离衰减 + 动画淡入淡出 + 拖尾效果
    float distFade = 1.0 - clamp(v_viewZ / max(u_fadeDistance, 1.0), 0.0, 1.0);
    float alpha = u_opacity * distFade * v_alphaFade * trailFade;
    
    if (alpha <= 0.003) discard;
    ${output} = vec4(col, alpha);
}
`;
}

/**
 * GPGPU 风场图元（实例化3D箭头）：每个采样点是一个箭头实例，
 * 使用真正的3D几何体（箭杆+箭头），根据风向在世界空间中定向。
 */
export class GpgpuWindPrimitive {
    private readonly options: GpgpuWindPrimitiveOptions;
    private readonly boundingSphere: BoundingSphere;

    private vertexArray?: VertexArrayLike;
    private shaderProgram?: ShaderProgramLike;
    private renderState?: RenderStateLike;
    private drawCommand?: DrawCommandLike;
    private rampTexture?: WindRampTexture;
    private destroyed = false;

    private minSpeed = 0;
    private maxSpeed = 20;
    private arrowSize = 28;
    private opacity = 0.9;
    private fadeDistance = 50000;
    private animate = false;
    private speedMultiplier = 1.0;
    private startTime = 0;

    show = true;

    constructor(options: GpgpuWindPrimitiveOptions) {
        this.options = options;
        this.minSpeed = options.minSpeed;
        this.maxSpeed = options.maxSpeed;
        this.arrowSize = options.arrowSize;
        this.opacity = options.opacity;
        this.fadeDistance = options.fadeDistance;
        this.boundingSphere = computeBoundingSphere(options.samples);
    }

    setArrowSize(v: number): void { this.arrowSize = Math.max(4, v); }
    setOpacity(v: number): void { this.opacity = Math.max(0, Math.min(1, v)); }
    setFadeDistance(v: number): void { this.fadeDistance = Math.max(1, v); }
    setAnimate(v: boolean): void {
        this.animate = v;
        if (v) this.startTime = performance.now() / 1000;
    }
    setSpeedMultiplier(v: number): void { this.speedMultiplier = Math.max(0.1, v); }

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
        this.rampTexture?.destroy();
        this.vertexArray = undefined;
        this.shaderProgram = undefined;
        this.rampTexture = undefined;
        this.drawCommand = undefined;
    }

    isDestroyed(): boolean {
        return this.destroyed;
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

        const samples = this.options.samples;
        const instanceCount = Math.max(1, samples.length);

        // 构建箭头模板几何体（根据 mode 选择 2D 或 3D）
        const arrowTemplate = buildArrowTemplate(this.options.mode || '2d');
        const vertexCount = arrowTemplate.positions.length / 3;

        // 箭头模板顶点缓冲区
        const templatePositionBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: arrowTemplate.positions,
            usage: WebGLConstants.STATIC_DRAW
        });
        const templateNormalBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: arrowTemplate.normals,
            usage: WebGLConstants.STATIC_DRAW
        });

        // 索引缓冲区
        const indexBuffer = cesiumInternal.Buffer.createIndexBuffer({
            context,
            typedArray: arrowTemplate.indices,
            usage: WebGLConstants.STATIC_DRAW,
            indexDatatype: WebGLConstants.UNSIGNED_SHORT
        });

        // 实例化属性：a_instancePosSpeed(vec4) 与 a_instanceDir(vec3)
        const instancePosSpeed = new Float32Array(instanceCount * 4);
        const instanceDir = new Float32Array(instanceCount * 3);
        for (let i = 0; i < instanceCount; i += 1) {
            const s = samples[i]!;
            instancePosSpeed[i * 4] = s.position.x;
            instancePosSpeed[i * 4 + 1] = s.position.y;
            instancePosSpeed[i * 4 + 2] = s.position.z;
            instancePosSpeed[i * 4 + 3] = s.speed;
            instanceDir[i * 3] = s.direction.x;
            instanceDir[i * 3 + 1] = s.direction.y;
            instanceDir[i * 3 + 2] = s.direction.z;
        }

        const instancePosSpeedBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: instancePosSpeed,
            usage: WebGLConstants.STATIC_DRAW
        });
        const instanceDirBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: instanceDir,
            usage: WebGLConstants.STATIC_DRAW
        });

        this.vertexArray = new cesiumInternal.VertexArray({
            context,
            attributes: [
                {
                    // 箭头模板顶点位置（每个顶点）
                    index: 0,
                    vertexBuffer: templatePositionBuffer,
                    componentsPerAttribute: 3,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 0,
                    strideInBytes: 12,
                    instanceDivisor: 0
                },
                {
                    // 箭头模板法线（每个顶点）
                    index: 1,
                    vertexBuffer: templateNormalBuffer,
                    componentsPerAttribute: 3,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 0,
                    strideInBytes: 12,
                    instanceDivisor: 0
                },
                {
                    // 实例位置+风速（每个实例）
                    index: 2,
                    vertexBuffer: instancePosSpeedBuffer,
                    componentsPerAttribute: 4,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 0,
                    strideInBytes: 16,
                    instanceDivisor: 1
                },
                {
                    // 实例风向（每个实例）
                    index: 3,
                    vertexBuffer: instanceDirBuffer,
                    componentsPerAttribute: 3,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 0,
                    strideInBytes: 12,
                    instanceDivisor: 1
                }
            ],
            indexBuffer
        }) as unknown as VertexArrayLike;

        this.rampTexture = new WindRampTexture(
            context,
            buildRamp(this.options.stops, this.minSpeed, this.maxSpeed)
        );

        const attributeLocations = { 
            a_position: 0, 
            a_normal: 1,
            a_instancePosSpeed: 2, 
            a_instanceDir: 3 
        };

        this.renderState = cesiumInternal.RenderState.fromCache({
            cull: { enabled: false },
            depthTest: { enabled: true },
            depthMask: true,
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
            primitiveType: PrimitiveType.TRIANGLES,
            pass: cesiumInternal.Pass.TRANSLUCENT,
            shaderProgram: this.shaderProgram,
            renderState: this.renderState,
            vertexArray: this.vertexArray,
            count: arrowTemplate.indices.length,
            instanceCount: instanceCount,
            show: true,
            owner: that,
            uniformMap: {
                u_ramp: () => that.rampTexture,
                u_minSpeed: () => that.minSpeed,
                u_maxSpeed: () => that.maxSpeed,
                u_arrowSize: () => that.arrowSize,
                u_opacity: () => that.opacity,
                u_fadeDistance: () => that.fadeDistance,
                u_time: () => that.animate ? (performance.now() / 1000 - that.startTime) : 0,
                u_animate: () => that.animate,
                u_speedMultiplier: () => that.speedMultiplier
            }
        }) as unknown as DrawCommandLike;
    }
}

function computeBoundingSphere(samples: WindArrowSample[]): BoundingSphere {
    if (samples.length === 0) return new BoundingSphere(Cartesian3.ZERO, 1000);
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;
    for (const s of samples) {
        minX = Math.min(minX, s.position.x);
        minY = Math.min(minY, s.position.y);
        minZ = Math.min(minZ, s.position.z);
        maxX = Math.max(maxX, s.position.x);
        maxY = Math.max(maxY, s.position.y);
        maxZ = Math.max(maxZ, s.position.z);
    }
    const center = new Cartesian3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    let radius = 0;
    for (const s of samples) radius = Math.max(radius, Cartesian3.distance(center, s.position));
    return new BoundingSphere(center, Math.max(1000, radius * 1.2));
}
