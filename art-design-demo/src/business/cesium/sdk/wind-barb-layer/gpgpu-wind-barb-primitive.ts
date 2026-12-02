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
} from '../wind-field-layer/cesium-internal';

/** 单个风羽实例：世界坐标位置 + 风速 + 风向（弧度，气象惯例：风 coming FROM 的方向） */
export interface WindBarbSample {
    position: Cartesian3;
    speed: number;
    /** 来向方位角（弧度，正北为 0，顺时针） */
    direction: number;
}

/** 归一化色标：value 为绝对风速，color 为 rgb（0~1）。 */
export interface WindBarbColorStop {
    value: number;
    color: [number, number, number];
}

export interface GpgpuWindBarbPrimitiveOptions {
    samples: WindBarbSample[];
    minSpeed: number;
    maxSpeed: number;
    stops: WindBarbColorStop[];
    barbSize: number;
    opacity: number;
    fadeDistance: number;
    color?: string; // 单色模式
    /** 风速分解标准，默认 'cn'（中国填图规范：短 2 / 长 4 / 旗 20 m/s） */
    windBarbStandard?: WindBarbStandard;
}

const RAMP_WIDTH = 256;

interface SamplerLike {
    minificationFilter: number;
    magnificationFilter: number;
    wrapS: number;
    wrapT: number;
}

/** 色标纹理 */
class WindBarbRampTexture {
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
    set sampler(s: SamplerLike) { this.samplerValue = s; }

    isDestroyed(): boolean { return this.destroyed; }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.gl.deleteTexture(this.texture);
    }
}

/** 兼容 0~255 输入：任一分量 > 1 时按 0~255 归一化到 0~1。 */
function normalizeStops(stops: WindBarbColorStop[]): WindBarbColorStop[] {
    const needsScale = stops.some((stop) => stop.color.some((c) => c > 1));
    if (!needsScale) return stops;
    return stops.map((stop) => ({
        value: stop.value,
        color: [stop.color[0] / 255, stop.color[1] / 255, stop.color[2] / 255]
    }));
}

/** 解析 #rgb / #rrggbb，返回 0~1 的 rgb；解析失败返回 null。 */
function parseCssColor(input: string): [number, number, number] | null {
    const text = input.trim();
    const long = /^#?([0-9a-f]{6})$/i.exec(text);
    if (long) {
        const value = Number.parseInt(long[1]!, 16);
        return [((value >> 16) & 0xff) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255];
    }
    const short = /^#?([0-9a-f]{3})$/i.exec(text);
    if (short) {
        const chars = short[1]!;
        return [
            Number.parseInt(chars[0]! + chars[0]!, 16) / 255,
            Number.parseInt(chars[1]! + chars[1]!, 16) / 255,
            Number.parseInt(chars[2]! + chars[2]!, 16) / 255
        ];
    }
    return null;
}

function colorAt(stops: WindBarbColorStop[], value: number): [number, number, number] {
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

function buildRamp(
    stops: WindBarbColorStop[],
    minSpeed: number,
    maxSpeed: number,
    constantColor?: [number, number, number] | null
): Uint8Array {
    const data = new Uint8Array(RAMP_WIDTH * 4);
    const normalized = normalizeStops(stops);
    const span = Math.max(1e-9, maxSpeed - minSpeed);
    for (let x = 0; x < RAMP_WIDTH; x += 1) {
        const speed = minSpeed + (x / (RAMP_WIDTH - 1)) * span;
        const rgb = constantColor ?? colorAt(normalized, speed);
        const offset = x * 4;
        data[offset] = Math.round(rgb[0] * 255);
        data[offset + 1] = Math.round(rgb[1] * 255);
        data[offset + 2] = Math.round(rgb[2] * 255);
        data[offset + 3] = 255;
    }
    return data;
}

/* ------------------------------------------------------------------ *
 * 标准风羽几何（局部像素坐标，+X = 风的来向，+Y = 杆的左侧）
 *
 * 绘制标准（WMO / MICAPS）：
 *   杆：从站点指向风的来向，长度固定
 *   短羽 = 5 节（kn），长羽 = 10 节，三角旗 = 50 节
 *   风速取整到 5 节后分解：旗 > 长羽 > 短羽，羽片由杆梢向站点方向依次排列
 *   静风（< 2.5 节）绘制空心小圆圈，不画杆
 * ------------------------------------------------------------------ */

/** 米/秒 → 节 */
const KNOTS_PER_MS = 1.9438444924406048;

/**
 * 风羽风速分解标准：
 * - 'cn'：中国地面填图规范（MICAPS / 气象站填图）——风速 m/s 四舍五入取整后，
 *   按三角旗 20 / 长羽 4 / 短羽 2 分解（1 m/s 画 1 短羽）；
 * - 'wmo'：WMO 国际标准——换算成节（kn）后四舍五入到最近 5 节，
 *   按三角旗 50 / 长羽 10 / 短羽 5 分解。
 * 形状（杆指来向、羽片在杆左侧、向后掠倾斜、旗>长>短）两套标准相同。
 */
export type WindBarbStandard = 'cn' | 'wmo';

/** 单个风羽的风速分解结果 */
export interface WindBarbFeathers {
    /** 静风（画空心圆圈，无杆无羽） */
    calm: boolean;
    /** 三角旗数量 */
    pennants: number;
    /** 长羽数量 */
    longs: number;
    /** 短羽数量 */
    shorts: number;
}

/**
 * 按标准把风速分解为旗 / 长羽 / 短羽（图元绘制与示例图例共用此单一实现，避免两处漂移）。
 */
export function windBarbFeathers(speedMs: number, standard: WindBarbStandard): WindBarbFeathers {
    const empty = (calm: boolean): WindBarbFeathers => ({ calm, pennants: 0, longs: 0, shorts: 0 });

    if (standard === 'cn') {
        const v = Math.round(speedMs);
        if (v < 1) return empty(true); // 0 m/s 静风圈
        const pennants = Math.floor(v / 20);
        const rest = v - pennants * 20;
        const longs = Math.floor(rest / 4);
        // 余 1~3 m/s 按半短羽处理，填图时简化为 1 短羽
        const remainder = rest - longs * 4;
        const shorts = remainder >= 1 ? 1 : 0;
        return { calm: false, pennants, longs, shorts };
    }

    const knots = speedMs * KNOTS_PER_MS;
    if (knots < 2.5) return empty(true); // < 2.5 kn 静风圈
    const rounded = Math.min(195, Math.round(knots / 5) * 5);
    const pennants = Math.floor(rounded / 50);
    const rest = rounded - pennants * 50;
    const longs = Math.floor(rest / 10);
    const shorts = rest - longs * 10 >= 5 ? 1 : 0;
    return { calm: false, pennants, longs, shorts };
}
/** 杆长（局部像素单位，与 size=40 对齐） */
const SHAFT_LEN = 38;
const SHAFT_HALF_WIDTH = 1.0;
/** 羽片起始位置（距站点）与最小间隔 */
const FEATHER_TIP_X = SHAFT_LEN - 2;
const FEATHER_MIN_STEP = 3.6;
const FEATHER_MAX_STEP = 6;
/** 羽片长度 */
const LONG_FEATHER_LEN = 10.5;
const SHORT_FEATHER_LEN = 6.2;
const FEATHER_BACK_LEAN = 0.33; // 羽片相对杆的倾斜（向后偏移比例）
const FEATHER_HALF_WIDTH = 0.8;
/** 三角旗尺寸 */
const PENNANT_DEPTH = 8;
const PENNANT_LEN = 9;
/** 静风圆圈半径 */
const CALM_RADIUS = 2.6;

interface WindBarbGeometry {
    /** 每个顶点对应的站点世界坐标，high/low 双精度拆分（float 单存的 6.4e6 量级坐标只有 0.5 m 精度，相机移动时会抖） */
    baseHigh: Float32Array;
    baseLow: Float32Array;
    /** 每个顶点的模板坐标（+X 沿风的来向，+Y 垂直于杆向左），单位：屏幕像素 */
    locals: Float32Array;
    /** 每个顶点的旋转 (sinB, cosB)——模板坐标到 ENU 的旋转；静风圆圈为 (0,0) 表示直接用屏幕坐标 */
    rots: Float32Array;
    /** 每个顶点的风速归一化值（0~1，用于色标） */
    speeds: Float32Array;
    indices: Uint16Array | Uint32Array;
}

/** 把世界坐标分量拆成 float(high) + float(low) 两段，GPU 端相加恢复约 double 精度（Cesium RTC 标准做法） */
function encodeHighLow(v: number): [number, number] {
    const high = Math.fround(v);
    return [high, v - high];
}

/**
 * 按每个采样点的风速生成标准风羽几何体。
 * 顶点为「模板像素坐标 + 旋转参数」：顶点着色器把模板坐标旋转到 ENU，
 * 再映射到屏幕空间绘制（屏幕符号，不随视角透视变形）。
 */
function buildWindBarbs(
    samples: WindBarbSample[],
    minSpeed: number,
    maxSpeed: number,
    standard: WindBarbStandard
): WindBarbGeometry {
    const baseHigh: number[] = [];
    const baseLow: number[] = [];
    const locals: number[] = [];
    const rots: number[] = [];
    const speeds: number[] = [];
    const indices: number[] = [];
    const span = Math.max(1e-6, maxSpeed - minSpeed);

    let highX = 0;
    let highY = 0;
    let highZ = 0;
    let lowX = 0;
    let lowY = 0;
    let lowZ = 0;
    let sinB = 0;
    let cosB = 1;
    let speedT = 0;

    const emitVertex = (px: number, py: number): void => {
        baseHigh.push(highX, highY, highZ);
        baseLow.push(lowX, lowY, lowZ);
        locals.push(px, py);
        rots.push(sinB, cosB);
        speeds.push(speedT);
    };

    /** 以 a→b 为轴线、半宽 w 的矩形（两个三角形） */
    const emitSegment = (ax: number, ay: number, bx: number, by: number, w: number): void => {
        const dx = bx - ax;
        const dy = by - ay;
        const len = Math.hypot(dx, dy) || 1;
        const nx = (-dy / len) * w;
        const ny = (dx / len) * w;
        const base = baseHigh.length / 3; // 顶点序号（每顶点 3 个浮点）
        emitVertex(ax + nx, ay + ny);
        emitVertex(ax - nx, ay - ny);
        emitVertex(bx - nx, by - ny);
        emitVertex(bx + nx, by + ny);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const emitTriangle = (
        ax: number,
        ay: number,
        bx: number,
        by: number,
        cx: number,
        cy: number
    ): void => {
        const base = baseHigh.length / 3; // 顶点序号（每顶点 3 个浮点）
        emitVertex(ax, ay);
        emitVertex(bx, by);
        emitVertex(cx, cy);
        indices.push(base, base + 1, base + 2);
    };

    for (const sample of samples) {
        [highX, lowX] = encodeHighLow(sample.position.x);
        [highY, lowY] = encodeHighLow(sample.position.y);
        [highZ, lowZ] = encodeHighLow(sample.position.z);
        speedT = Math.min(1, Math.max(0, (sample.speed - minSpeed) / span));

        sinB = Math.sin(sample.direction);
        cosB = Math.cos(sample.direction);

        const feathers = windBarbFeathers(sample.speed, standard);

        // 静风：小圆圈（八边形片，正立于屏幕），无杆
        if (feathers.calm) {
            sinB = 0;
            cosB = 0; // (0,0) 哨兵：顶点着色器直接用屏幕坐标画圆
            const steps = 8;
            for (let i = 0; i < steps; i += 1) {
                const a0 = (i / steps) * Math.PI * 2;
                const a1 = ((i + 1) / steps) * Math.PI * 2;
                emitTriangle(
                    0,
                    0,
                    Math.cos(a0) * CALM_RADIUS,
                    Math.sin(a0) * CALM_RADIUS,
                    Math.cos(a1) * CALM_RADIUS,
                    Math.sin(a1) * CALM_RADIUS
                );
            }
            continue;
        }

        // 杆：站点 → 来向
        emitSegment(0, 0, SHAFT_LEN, 0, SHAFT_HALF_WIDTH);

        const { pennants, longs, shorts } = feathers;
        const slots = pennants + longs + shorts;
        if (slots === 0) continue;

        // 羽片间距自适应：羽片多时压缩，保证不越过站点
        const available = FEATHER_TIP_X - 5;
        const step = Math.max(
            FEATHER_MIN_STEP,
            Math.min(FEATHER_MAX_STEP, available / slots)
        );

        let cursor = FEATHER_TIP_X;
        for (let i = 0; i < pennants; i += 1) {
            const x = cursor;
            emitTriangle(x, 0, x - PENNANT_DEPTH, 0, x - PENNANT_DEPTH, PENNANT_LEN);
            cursor -= step;
        }
        for (let i = 0; i < longs; i += 1) {
            const x = cursor;
            emitSegment(
                x,
                0,
                x - LONG_FEATHER_LEN * FEATHER_BACK_LEAN,
                LONG_FEATHER_LEN,
                FEATHER_HALF_WIDTH
            );
            cursor -= step;
        }
        if (shorts > 0) {
            const x = cursor;
            emitSegment(
                x,
                0,
                x - SHORT_FEATHER_LEN * FEATHER_BACK_LEAN,
                SHORT_FEATHER_LEN,
                FEATHER_HALF_WIDTH
            );
        }
    }

    const vertexCount = baseHigh.length / 3;
    const indexArray =
        vertexCount > 65535
            ? new Uint32Array(indices)
            : new Uint16Array(indices);

    return {
        baseHigh: new Float32Array(baseHigh),
        baseLow: new Float32Array(baseLow),
        locals: new Float32Array(locals),
        rots: new Float32Array(rots),
        speeds: new Float32Array(speeds),
        indices: indexArray
    };
}

/**
 * 探测当前 Cesium 期望的着色器源码方言，不按版本号硬编码。
 *
 * - 老管线（如 1.95，modernizeShader）：源码要写 GLSL1
 *   （attribute / varying / texture2D / gl_FragColor），WebGL2 下由 Cesium 升级成 GLSL3。
 * - 新管线（如 1.124，@cesium/engine / demodernizeShader）：源码要写 GLSL3
 *   （in / out / texture / out_FragColor），WebGL1 下由 Cesium 降级成 GLSL1。
 * 这条差异与具体版本号无关，故不硬编码版本区间，只实测管线行为。
 *
 * 做法：拿一段最小的 GLSL3 探针走一遍 ShaderSource 的字符串生成——只有新版管线
 * 会为「裸 out_FragColor」补上 layout 声明。探测的是真实管线行为而非某个内部函数
 * 是否存在，因此 ESM（dev）与 UMD（生产注入的全局 Cesium）结论一致；结果按模块缓存。
 */
let wantsGLSL3Cache: boolean | undefined;
function cesiumWantsGLSL3Source(): boolean {
    if (wantsGLSL3Cache !== undefined) return wantsGLSL3Cache;
    try {
        const ShaderSourceCtor = cesiumInternal.ShaderSource as unknown as new (options: {
            sources: string[];
            includeBuiltIns?: boolean;
        }) => { createCombinedFragmentShader(context: { webgl2: boolean }): string };
        const probe = new ShaderSourceCtor({
            sources: ['void main() { out_FragColor = vec4(1.0); }'],
            includeBuiltIns: false
        });
        const combined = probe.createCombinedFragmentShader({ webgl2: true });
        wantsGLSL3Cache = /layout\s*\(location\s*=\s*0\)\s*out\s+vec4\s+out_FragColor\s*;/.test(combined);
    } catch {
        // 探测失败时退回老管线写法（GLSL1）
        wantsGLSL3Cache = false;
    }
    return wantsGLSL3Cache;
}

function buildVertexShader(glsl300: boolean): string {
    const prefix = glsl300
        ? `in vec3 a_baseHigh;   // 站点世界坐标（high 段）
in vec3 a_baseLow;      // 站点世界坐标（low 段，与 high 相加恢复约 double 精度）
in vec2 a_local;        // 模板像素坐标（+X 沿风的来向，+Y 垂直向左）
in vec2 a_rot;          // 模板→ENU 旋转 (sinB, cosB)；(0,0) 表示直接用屏幕坐标
in float a_speedT;      // 风速归一化（0~1）

out float v_speedT;
out float v_fade;
`
        : `attribute vec3 a_baseHigh;
attribute vec3 a_baseLow;
attribute vec2 a_local;
attribute vec2 a_rot;
attribute float a_speedT;

varying float v_speedT;
varying float v_fade;
`;

    return `${prefix}
uniform float u_barbSize;

void main() {
    // RTC：顶点存的是经纬度点的 high/low 编码，先转成「相对相机」的坐标再做矩阵变换。
    // 直接用单精度世界坐标减相机会引入米级舍入误差，相机移动时锚点抖动。
    // 注意：czm_translateRelativeToEye 返回 vec4（xyz + w=1），需取 .xyz
    vec3 baseRelEye = czm_translateRelativeToEye(a_baseHigh, a_baseLow).xyz;
    vec3 worldPos = a_baseHigh + a_baseLow; // float 精度足够算方向/剔除
    vec3 camPos = czm_encodedCameraPositionMCHigh + czm_encodedCameraPositionMCLow;

    // 地平线剔除：站点位于相机可见半球内才绘制。
    // 球面点 P 相对相机 C 可见 <=> dot(P, C) > |P|²（球心在原点）。
    // 渲染层关闭了深度测试（贴地叠加），背面风羽不会被地球遮挡，
    // 因此必须在着色器里显式剔除，否则地球对面的风羽会透出来。
    float horizonTest = dot(worldPos, camPos) - dot(worldPos, worldPos);
    if (horizonTest <= 0.0) {
        gl_Position = vec4(0.0, 0.0, 2.0, 1.0); // 裁剪空间外，整根风羽被丢弃
        v_fade = 0.0;
        v_speedT = 0.0;
        return;
    }

    // 站点的裁剪坐标（屏幕符号的锚点）
    vec4 clipBase = czm_projection * (czm_modelViewRelativeToEye * vec4(baseRelEye, 1.0));

    // ENU 轴在屏幕上的方向（单位：像素，归一化）——通过投影 east/north 方向的探针点求得
    vec3 up = normalize(worldPos);
    vec3 ref = abs(up.z) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
    vec3 east = normalize(cross(ref, up));
    vec3 north = normalize(cross(up, east));

    vec2 anchorNdc = clipBase.xy / clipBase.w;
    vec2 vp = czm_viewport.zw;
    // 探针距离自适应：保证探针点在屏幕上有数像素位移（fov 60° 近似），
    // 否则远距离 / 掠射角下探针位移小于浮点噪声，风向会出现逐帧乱转
    float distToCam = length(baseRelEye);
    float probe = max(5.0, (2.0 * distToCam * 0.5774 / vp.y) * 4.0);
    vec4 clipE = czm_projection * (czm_modelViewRelativeToEye * vec4(baseRelEye + east * probe, 1.0));
    vec4 clipN = czm_projection * (czm_modelViewRelativeToEye * vec4(baseRelEye + north * probe, 1.0));
    vec2 dE = (clipE.xy / clipE.w - anchorNdc) * vp;
    vec2 dN = (clipN.xy / clipN.w - anchorNdc) * vp;
    vec2 dirE = length(dE) > 1.0e-7 ? normalize(dE) : vec2(1.0, 0.0);
    vec2 dirN = length(dN) > 1.0e-7 ? normalize(dN) : vec2(0.0, 1.0);

    // 掠射角渐隐：站点靠近地平线（视线几乎与地面相切）时，
    // 屏幕空间符号会画进地球轮廓外的天空里（"飘"），且 ENU 屏幕方向趋于退化。
    // grazing = 视线相对地面切面的仰角正弦：1 = 正上方俯视，0 = 贴着地平线。
    float grazing = dot(up, normalize(camPos - worldPos));
    v_fade = smoothstep(0.02, 0.22, grazing);

    // 模板坐标 → ENU 分量（像素），再映射到屏幕像素偏移。
    // 屏幕空间绘制：符号不随视角透视变形，任何角度下都是完整的 2D 风羽。
    vec2 enuPx = vec2(a_rot.x * a_local.x - a_rot.y * a_local.y,
                      a_rot.y * a_local.x + a_rot.x * a_local.y);
    bool isCalmCircle = a_rot.x == 0.0 && a_rot.y == 0.0;
    vec2 pxOffset = isCalmCircle ? a_local : dirE * enuPx.x + dirN * enuPx.y;
    pxOffset *= (u_barbSize / 40.0) * czm_pixelRatio;

    // 像素偏移 → NDC（乘 w 保持像素尺寸与深度无关）
    vec2 ndcOffset = pxOffset * 2.0 / vp;
    gl_Position = vec4(clipBase.xy + ndcOffset * clipBase.w, clipBase.zw);

    v_speedT = a_speedT;
}
`;
}

function buildFragmentShader(glsl300: boolean): string {
    const sample = glsl300 ? 'texture' : 'texture2D';
    // 片元输出变量一律「不要」自己声明，交给 Cesium 注入：
    // - 1.124：ShaderSource 在 WebGL2 下补 `layout(location = 0) out vec4 out_FragColor;`
    //   （WebGL1 下 demodernizeShader 把 out_FragColor 换回 gl_FragColor）；
    // - 1.95：modernizeShader 把 gl_FragColor 改写为 czm_fragColor 并补声明。
    // 若自行写 `layout(...) out vec4 out_FragColor;`，1.124 的半透明 OIT 派生程序会先执行
    // replace(/out_FragColor/g, 'czm_out_FragColor') 把声明一起改名（其后的删除正则因改名而失效），
    // 再插入 `vec4 czm_out_FragColor;`，最终报 'czm_out_FragColor : redefinition' 并停渲染。
    const prefix = glsl300
        ? `precision highp float;
in float v_speedT;
in float v_fade;
`
        : `precision highp float;
varying float v_speedT;
varying float v_fade;
`;
    const output = glsl300 ? 'out_FragColor' : 'gl_FragColor';
    return `${prefix}
uniform sampler2D u_ramp;
uniform float u_opacity;

void main() {
    vec3 base = ${sample}(u_ramp, vec2(v_speedT, 0.5)).rgb;
    ${output} = vec4(base, u_opacity * v_fade);
}
`;
}

/**
 * 风羽图元：逐采样点生成标准风羽几何（杆 + 短羽 5kn / 长羽 10kn / 三角旗 50kn），
 * 合并为一个 DrawCommand 绘制；顶点单位为屏幕像素，缩放时符号大小恒定。
 */
export class GpgpuWindBarbPrimitive {
    private readonly options: GpgpuWindBarbPrimitiveOptions;
    private readonly boundingSphere: BoundingSphere;

    private vertexArray?: VertexArrayLike;
    private shaderProgram?: ShaderProgramLike;
    private renderState?: RenderStateLike;
    private drawCommand?: DrawCommandLike;
    private rampTexture?: WindBarbRampTexture;
    private destroyed = false;

    private minSpeed = 0;
    private maxSpeed = 20;
    private barbSize = 40;
    private opacity = 0.9;
    private standard: WindBarbStandard = 'cn';
    /** 单色模式颜色（0~1）；为 null 时按风速色标着色 */
    private rampColor: [number, number, number] | null = null;

    show = true;

    constructor(options: GpgpuWindBarbPrimitiveOptions) {
        this.options = options;
        this.minSpeed = options.minSpeed;
        this.maxSpeed = options.maxSpeed;
        this.barbSize = options.barbSize;
        this.opacity = options.opacity;
        this.standard = options.windBarbStandard ?? 'cn';
        this.rampColor = options.color ? parseCssColor(options.color) : null;
        this.boundingSphere = computeBoundingSphere(options.samples);
    }

    setBarbSize(v: number): void { this.barbSize = Math.max(4, v); }
    setOpacity(v: number): void { this.opacity = Math.max(0, Math.min(1, v)); }
    setBarbStandard(v: WindBarbStandard): void { this.standard = v === 'wmo' ? 'wmo' : 'cn'; }

    update(frameState: FrameStateLike): void {
        if (this.destroyed || !this.show) return;

        if (!this.drawCommand) {
            try {
                this.createDrawCommand(frameState);
            } catch (error) {
                // 只在创建失败时输出一次，避免每帧刷屏
                console.error('[GpgpuWindBarbPrimitive] 创建 DrawCommand 失败：', error);
                return;
            }
        }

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
        };

        // 源码方言由 Cesium 版本决定，与当前 WebGL 上下文版本无关：
        // 老版本写 GLSL1（modernizeShader 升级），新版本写 GLSL3（demodernizeShader 降级）。
        // 不能按 webgl2 判定——1.95 + WebGL2 若喂 GLSL3，穿过半透明 OIT 派生程序时
        // 既不会被改名成 czm_gl_FragColor（颜色送不出去），又会与 modernizeShader 注入的
        // czm_fragColor 抢 location 0。
        const useGLSL300 = cesiumWantsGLSL3Source();

        const geometry = buildWindBarbs(
            this.options.samples,
            this.minSpeed,
            this.maxSpeed,
            this.standard
        );

        if (geometry.indices.length === 0) {
            throw new Error('风羽几何为空');
        }

        const baseHighBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: geometry.baseHigh,
            usage: WebGLConstants.STATIC_DRAW
        });
        const baseLowBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: geometry.baseLow,
            usage: WebGLConstants.STATIC_DRAW
        });
        const localBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: geometry.locals,
            usage: WebGLConstants.STATIC_DRAW
        });
        const speedBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: geometry.speeds,
            usage: WebGLConstants.STATIC_DRAW
        });
        const rotBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: geometry.rots,
            usage: WebGLConstants.STATIC_DRAW
        });

        const isUint32 = geometry.indices instanceof Uint32Array;
        const indexBuffer = cesiumInternal.Buffer.createIndexBuffer({
            context,
            typedArray: geometry.indices,
            usage: WebGLConstants.STATIC_DRAW,
            indexDatatype: isUint32
                ? WebGLConstants.UNSIGNED_INT
                : WebGLConstants.UNSIGNED_SHORT
        });

        this.vertexArray = new cesiumInternal.VertexArray({
            context,
            attributes: [
                {
                    index: 0,
                    vertexBuffer: baseHighBuffer,
                    componentsPerAttribute: 3,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 0,
                    strideInBytes: 12,
                    instanceDivisor: 0
                },
                {
                    index: 1,
                    vertexBuffer: baseLowBuffer,
                    componentsPerAttribute: 3,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 0,
                    strideInBytes: 12,
                    instanceDivisor: 0
                },
                {
                    index: 2,
                    vertexBuffer: localBuffer,
                    componentsPerAttribute: 2,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 0,
                    strideInBytes: 8,
                    instanceDivisor: 0
                },
                {
                    index: 3,
                    vertexBuffer: speedBuffer,
                    componentsPerAttribute: 1,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 0,
                    strideInBytes: 4,
                    instanceDivisor: 0
                },
                {
                    index: 4,
                    vertexBuffer: rotBuffer,
                    componentsPerAttribute: 2,
                    componentDatatype: ComponentDatatype.FLOAT,
                    normalize: false,
                    offsetInBytes: 0,
                    strideInBytes: 8,
                    instanceDivisor: 0
                }
            ],
            indexBuffer
        }) as unknown as VertexArrayLike;

        this.rampTexture = new WindBarbRampTexture(
            context,
            buildRamp(this.options.stops, this.minSpeed, this.maxSpeed, this.rampColor)
        );

        const attributeLocations = {
            a_baseHigh: 0,
            a_baseLow: 1,
            a_local: 2,
            a_speedT: 3,
            a_rot: 4
        };

        this.renderState = cesiumInternal.RenderState.fromCache({
            cull: { enabled: false },
            depthTest: { enabled: false },  // 贴地叠加，避免与地表深度冲突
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
            primitiveType: PrimitiveType.TRIANGLES,
            pass: cesiumInternal.Pass.TRANSLUCENT,
            shaderProgram: this.shaderProgram,
            renderState: this.renderState,
            vertexArray: this.vertexArray,
            count: geometry.indices.length,
            show: true,
            owner: that,
            uniformMap: {
                u_ramp: () => that.rampTexture,
                u_barbSize: () => that.barbSize,
                u_opacity: () => that.opacity
            }
        }) as unknown as DrawCommandLike;
    }
}

function computeBoundingSphere(samples: WindBarbSample[]): BoundingSphere {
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
    // 风羽符号在屏幕上恒定尺寸，高视角下世界尺寸可能较大，留 1.4 倍余量
    return new BoundingSphere(center, Math.max(1000, radius * 1.4));
}
