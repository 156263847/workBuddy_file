/**
 * BeidouGrid3DPrimitive — GPU 实例化 3D 北斗网格体。
 *
 * 参考《Cesium 百万级 3D 北斗网格渲染实践》实现：
 *  - GPU 实例化：所有网格共享一套单位立方体顶点数据，单次 Draw Call
 *    渲染全部实例（drawElements/Arrays 的 instanceCount + instanceDivisor）。
 *  - 实例属性：每个实例一个 4×4 局部变换矩阵（拆成 4 个 vec4 属性）
 *    与一个 RGBA 颜色。矩阵 = 平移 + 按体素自身中心的 ENU 定向 × 缩放——
 *    低级别大格时椭球曲率不可忽略，体素底面与当地椭球面平行，
 *    才能与 GroundGridLayer 贴地网格线重合。
 *  - RTE（Relative-To-Eye）：CPU 端双精度计算参考点相对相机的偏移与
 *    视图旋转，GPU 只处理小数值局部坐标，避免单精度抖动。
 *  - 屏幕空间线框：线宽以像素恒定，不随相机距离变化；超过可见距离的
 *    线框片段被 discard（距离 LOD）。
 *  - 共享边去重：相邻体素重合的棱由 CPU 端所有权规则（computeEdgeFlags）
 *    决定仅一个体素绘制，像素级重合、不重复叠加，避免加粗/双线。
 *  - 静态缓冲区（STATIC_DRAW）：实例数据初始化后不频繁变更。
 */
import {
    BlendingState,
    BoundingSphere,
    Cartesian2,
    Cartesian3,
    Cartographic,
    Color,
    ComponentDatatype,
    DepthFunction,
    Ellipsoid,
    Matrix3,
    Matrix4,
    Math as CesiumMath,
    PrimitiveType,
    Transforms
} from 'cesium';
import {
    cesiumInternal,
    type DrawCommandLike,
    type FrameStateLike,
    type RenderStateLike,
    type ShaderProgramLike,
    type VertexArrayLike,
    type VertexBufferLike
} from './cesium-internal';
import { BeidouGrid3DControls } from './primitive-controls';
import type { GeographicGridLevel } from '../grid/grid-code';
import type {
    BeidouGrid3DCell,
    BeidouGrid3DOptions,
    BeidouGrid3DWireframeOptions,
    SceneLike
} from './types';

// 单位立方体 8 个角点（边长 1，中心在原点），实例矩阵负责缩放与平移。
const BOX_CORNERS = new Float32Array([
    -0.5, -0.5, -0.5, // 0
    0.5, -0.5, -0.5, // 1
    0.5, 0.5, -0.5, // 2
    -0.5, 0.5, -0.5, // 3
    -0.5, -0.5, 0.5, // 4
    0.5, -0.5, 0.5, // 5
    0.5, 0.5, 0.5, // 6
    -0.5, 0.5, 0.5  // 7
]);

// 6 个面 × 2 三角形 = 36 顶点，逆时针绕序（CCW）保证朝外。
const BOX_TRIANGLE_INDICES = [
    4, 7, 6, 4, 6, 5, // +Z
    0, 1, 2, 0, 2, 3, // -Z
    1, 5, 6, 1, 6, 2, // +X
    0, 3, 7, 0, 7, 4, // -X
    2, 3, 7, 2, 7, 6, // +Y
    0, 1, 5, 0, 5, 4  // -Y
];

// 与 BOX_TRIANGLE_INDICES 逐面对应的朝外法线。
const BOX_FACE_NORMALS = [
    [0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]
];

// 12 条边：底部 4 条、顶部 4 条、竖直 4 条。边号即 edgeFlags 的位号
// （见 computeEdgeFlags），不可见位对应的边整四边形被顶点着色器裁剪。
const BOX_EDGES: ReadonlyArray<readonly [number, number]> = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7]
];

/**
 * 统一几何：36 个面三角形顶点 + 12 条边 × 6 顶点 = 72 个边四边形顶点，
 * 单次 drawArrays 全部绘制。每个顶点携带所属边编号 edgeIndex（0~11，
 * 面顶点为 -1）；实例属性 edgeFlags（12 位）按所有权规则（computeEdgeFlags）
 * 标记该边是否绘制——相邻体素的共享边恰好只画一次、像素级重合。
 *
 * 边端点不做世界空间外扩（就画在棱上）。半透明渲染不写深度，
 * 边与面共面不会产生 z-fight。
 */
const UNIFIED_ATTRIBUTES = buildUnifiedAttributes();

const METERS_PER_DEGREE = 111319.49079327358;

/** 面三角形顶点数（36）与边四边形顶点数（12 边 × 6 = 72）。 */
const FACE_VERTEX_COUNT = BOX_TRIANGLE_INDICES.length;
const EDGE_VERTEX_COUNT = BOX_EDGES.length * 6;

/**
 * GLSL 300 语法版本（WebGL2 上下文 + 现代 shader 管线，1.102+）。
 * 仅在运行时检测到 cesium 导出 demodernizeShader（官方 shader 已改 GLSL 300、
 * WebGL1 自动降级的管线）且 WebGL2 时使用：
 * - ShaderSource 自动注入 `layout(location=0) out vec4 out_FragColor;`；
 * - OIT 派生把 out_FragColor 全部替换为 czm_out_FragColor 并自带其声明，
 *   因此**源码不能显式声明输出变量**，否则与 OIT 派生声明重复
 *   （'czm_out_FragColor' : redefinition）。
 * 其余情况（WebGL1，或 1.95 旧管线）使用 GLSL 100 版本
 * （MAIN_VERTEX_SHADER_GLSL100）。
 */
const MAIN_VERTEX_SHADER_GLSL300 = `
in vec3 position;
in vec3 nextPosition;
in float expandDir;
in float isEdge;
in float edgeIndex;
in vec3 normal;
in vec4 instanceMatrixRow0;
in vec4 instanceMatrixRow1;
in vec4 instanceMatrixRow2;
in vec4 instanceMatrixRow3;
in vec4 instanceColor;
in vec4 instanceEdgeColor;
in float edgeFlags;
in float instanceVisible;
uniform mat3 u_referenceRotation;
uniform vec3 u_referenceRelativeToEye;
uniform mat4 u_projection;
uniform vec2 u_viewportSize;
uniform float u_lineWidth;
out vec4 v_color;
out vec4 v_edgeColor;
out float v_isEdge;
out vec2 v_segA;
out vec2 v_segB;
out vec2 v_ndc;
out vec3 v_normal;
out vec3 v_eyePos;

void main() {
    // 实例级可见性：隐藏的体素（面与边框全部）移出裁剪空间。
    if (instanceVisible < 0.5) {
        gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        return;
    }
    mat4 instanceMatrix = mat4(instanceMatrixRow0, instanceMatrixRow1, instanceMatrixRow2, instanceMatrixRow3);
    vec3 localA = (instanceMatrix * vec4(position, 1.0)).xyz;
    vec3 eyeA = u_referenceRelativeToEye + u_referenceRotation * localA;
    v_color = instanceColor;
    v_edgeColor = instanceEdgeColor;
    // 法线也要过实例矩阵的旋转部分（体素按自身中心 ENU 定向）。
    vec3 instanceNormal = mat3(instanceMatrixRow0.xyz, instanceMatrixRow1.xyz, instanceMatrixRow2.xyz) * normal;
    v_normal = u_referenceRotation * instanceNormal;
    v_eyePos = eyeA;
    if (isEdge > 0.5) {
        // 共享边去重：edgeFlags 为实例级 12 位可见性位图（CPU 端按
        // 所有权规则计算，见 computeEdgeFlags）。不可见的边整四边形
        // 裁出裁剪体，保证相邻体素共享边恰好只画一次、像素级重合，
        // 不出现双线/加粗/错位。
        int edgeIdx = int(edgeIndex + 0.5);
        int bits = int(edgeFlags + 0.5);
        if (((bits >> edgeIdx) & 1) == 0) {
            v_isEdge = 1.0;
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
        }
        v_isEdge = 1.0;
        vec3 localB = (instanceMatrix * vec4(nextPosition, 1.0)).xyz;
        vec3 eyeB = u_referenceRelativeToEye + u_referenceRotation * localB;
        vec4 clipA = u_projection * vec4(eyeA, 1.0);
        vec4 clipB = u_projection * vec4(eyeB, 1.0);
        vec2 ndcA = clipA.xy / clipA.w;
        vec2 ndcB = clipB.xy / clipB.w;
        vec2 dir = ndcB - ndcA;
        float dirLen = length(dir);
        if (dirLen < 1e-6) {
            // 退化（正对视线）的棱：退化为点，不扩展。
            gl_Position = vec4(clipA.xy, clipA.z - 1e-4 * clipA.w, clipA.w);
            v_segA = ndcA;
            v_segB = ndcB;
            v_ndc = ndcA;
            return;
        }
        vec2 perpUnit = vec2(-dir.y, dir.x) / dirLen;
        // 统一扩展方向：相邻体素的共享棱可能以相反方向存储（如南北相邻的
        // 顶/底边），符号统一后两条共享边向同一侧扩展、像素级重合，
        // 否则会各自向相反侧扩展 0.75px，视觉上变成两条错开的线。
        if (perpUnit.y < 0.0 || (abs(perpUnit.y) < 1e-6 && perpUnit.x < 0.0)) {
            perpUnit = -perpUnit;
        }
        // 屏幕空间扩展：多扩 1px 供片元 SDF 软边过渡。
        vec2 ndcOffset = perpUnit * expandDir * ((u_lineWidth + 2.0) / u_viewportSize);
        vec2 ndcPos = ndcA + ndcOffset;
        gl_Position = vec4(ndcPos * clipA.w, clipA.z - 1e-4 * clipA.w, clipA.w);
        v_segA = ndcA;
        v_segB = ndcB;
        v_ndc = ndcPos;
    } else {
        v_isEdge = 0.0;
        gl_Position = u_projection * vec4(eyeA, 1.0);
    }
}`;

/**
 * GLSL 100 语法版本（WebGL1 上下文）。
 * - cesium 1.95（默认 WebGL1）：直接编译 attribute/varying/gl_FragColor；
 *   半透明命令经 OIT 派生时，gl_FragColor 被替换为 czm_gl_FragColor。
 * - cesium 1.95 + requestWebgl2：ShaderSource.modernizeShader 自动把
 *   attribute/varying/gl_FragColor 升级为 300 语法。
 * - cesium 1.124 WebGL1 回退：demodernizeShader 只替换 300 语法关键字
 *   （in/out/out_FragColor/texture），对 100 语法幂等，直接编译。
 * 旧管线（1.95）即使开 requestWebgl2 也用它（modernizeShader 自动升级）；
 * 现代管线（1.102+）的 WebGL2 上下文使用 GLSL 300 版本
 * （MAIN_VERTEX_SHADER_GLSL300）。
 */
const MAIN_VERTEX_SHADER_GLSL100 = `
attribute vec3 position;
attribute vec3 nextPosition;
attribute float expandDir;
attribute float isEdge;
attribute float edgeIndex;
attribute vec3 normal;
attribute vec4 instanceMatrixRow0;
attribute vec4 instanceMatrixRow1;
attribute vec4 instanceMatrixRow2;
attribute vec4 instanceMatrixRow3;
attribute vec4 instanceColor;
attribute vec4 instanceEdgeColor;
attribute float edgeFlags;
attribute float instanceVisible;
uniform mat3 u_referenceRotation;
uniform vec3 u_referenceRelativeToEye;
uniform mat4 u_projection;
uniform vec2 u_viewportSize;
uniform float u_lineWidth;
varying vec4 v_color;
varying vec4 v_edgeColor;
varying float v_isEdge;
varying vec2 v_segA;
varying vec2 v_segB;
varying vec2 v_ndc;
varying vec3 v_normal;
varying vec3 v_eyePos;

void main() {
    // 实例级可见性：隐藏的体素（面与边框全部）移出裁剪空间。
    if (instanceVisible < 0.5) {
        gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        return;
    }
    mat4 instanceMatrix = mat4(instanceMatrixRow0, instanceMatrixRow1, instanceMatrixRow2, instanceMatrixRow3);
    vec3 localA = (instanceMatrix * vec4(position, 1.0)).xyz;
    vec3 eyeA = u_referenceRelativeToEye + u_referenceRotation * localA;
    v_color = instanceColor;
    v_edgeColor = instanceEdgeColor;
    // 法线也要过实例矩阵的旋转部分（体素按自身中心 ENU 定向）。
    vec3 instanceNormal = mat3(instanceMatrixRow0.xyz, instanceMatrixRow1.xyz, instanceMatrixRow2.xyz) * normal;
    v_normal = u_referenceRotation * instanceNormal;
    v_eyePos = eyeA;
    if (isEdge > 0.5) {
        // 共享边去重：edgeFlags 为实例级 12 位可见性位图（CPU 端按
        // 所有权规则计算，见 computeEdgeFlags）。不可见的边整四边形
        // 裁出裁剪体，保证相邻体素共享边恰好只画一次、像素级重合，
        // 不出现双线/加粗/错位。
        // 注意：GLSL ES 1.00 不支持位运算符（>>/&），改用浮点除模取位——
        // edgeFlags < 2^12，float32 精确，floor/pow/mod 结果精确。
        int edgeIdx = int(edgeIndex + 0.5);
        float bit = mod(floor(edgeFlags / pow(2.0, float(edgeIdx))), 2.0);
        if (bit < 0.5) {
            v_isEdge = 1.0;
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
        }
        v_isEdge = 1.0;
        vec3 localB = (instanceMatrix * vec4(nextPosition, 1.0)).xyz;
        vec3 eyeB = u_referenceRelativeToEye + u_referenceRotation * localB;
        vec4 clipA = u_projection * vec4(eyeA, 1.0);
        vec4 clipB = u_projection * vec4(eyeB, 1.0);
        vec2 ndcA = clipA.xy / clipA.w;
        vec2 ndcB = clipB.xy / clipB.w;
        vec2 dir = ndcB - ndcA;
        float dirLen = length(dir);
        if (dirLen < 1e-6) {
            // 退化（正对视线）的棱：退化为点，不扩展。
            gl_Position = vec4(clipA.xy, clipA.z - 1e-4 * clipA.w, clipA.w);
            v_segA = ndcA;
            v_segB = ndcB;
            v_ndc = ndcA;
            return;
        }
        vec2 perpUnit = vec2(-dir.y, dir.x) / dirLen;
        // 统一扩展方向：相邻体素的共享棱可能以相反方向存储（如南北相邻的
        // 顶/底边），符号统一后两条共享边向同一侧扩展、像素级重合，
        // 否则会各自向相反侧扩展 0.75px，视觉上变成两条错开的线。
        if (perpUnit.y < 0.0 || (abs(perpUnit.y) < 1e-6 && perpUnit.x < 0.0)) {
            perpUnit = -perpUnit;
        }
        // 屏幕空间扩展：多扩 1px 供片元 SDF 软边过渡。
        vec2 ndcOffset = perpUnit * expandDir * ((u_lineWidth + 2.0) / u_viewportSize);
        vec2 ndcPos = ndcA + ndcOffset;
        gl_Position = vec4(ndcPos * clipA.w, clipA.z - 1e-4 * clipA.w, clipA.w);
        v_segA = ndcA;
        v_segB = ndcB;
        v_ndc = ndcPos;
    } else {
        v_isEdge = 0.0;
        gl_Position = u_projection * vec4(eyeA, 1.0);
    }
}`;

const MAIN_FRAGMENT_SHADER_GLSL300 = `
in vec4 v_color;
in vec4 v_edgeColor;
in float v_isEdge;
in vec2 v_segA;
in vec2 v_segB;
in vec2 v_ndc;
in vec3 v_normal;
in vec3 v_eyePos;
uniform vec4 u_wireframeColor;
uniform vec2 u_viewportSize;
uniform float u_lineWidth;
void main() {
    if (v_isEdge > 0.5) {
        // 线段 SDF：像素到线段（v_segA→v_segB）的屏幕距离决定 alpha，
        // 线宽像素恒定且边缘柔和过渡，任意缩放、任意方向都是连续实线，
        // 避免“两个三角形拼接四边形”的对角线 alpha 断裂（虚线感）。
        vec2 ab = v_segB - v_segA;
        float abLen2 = dot(ab, ab);
        float t = abLen2 > 1e-10 ? clamp(dot(v_ndc - v_segA, ab) / abLen2, 0.0, 1.0) : 0.0;
        vec2 closest = v_segA + ab * t;
        // NDC 转像素：pixel = ndc * viewport / 2。
        vec2 distPx = (v_ndc - closest) * (u_viewportSize * 0.5);
        float dist = length(distPx);
        float halfWidth = u_lineWidth * 0.5;
        float alpha = 1.0 - smoothstep(max(halfWidth - 0.7, 0.05), halfWidth + 0.05, dist);
        if (alpha <= 0.003) {
            discard;
        }
        // 边框颜色：命中体素用逐实例高亮色（v_edgeColor.a>0），其余用统一线框色；
        // alpha = SDF × 颜色透明度 × 显隐（线框关闭时 uniform alpha=0 → 整体隐藏）。
        vec4 edgeColor = v_edgeColor.a > 0.001 ? v_edgeColor : u_wireframeColor;
        float wireframeVisible = u_wireframeColor.a > 0.0 ? 1.0 : 0.0;
        out_FragColor = vec4(edgeColor.rgb, alpha * edgeColor.a * wireframeVisible);
    } else {
        // 填充面：只画朝向相机的面，剔除体素内部的共享面，
        // 避免相邻体素共享面重复半透明叠加造成条纹（视觉上的“多边框”）。
        if (dot(v_normal, -v_eyePos) < 0.0) {
            discard;
        }
        out_FragColor = v_color;
    }
}`;

/**
 * GLSL 100 语法版本（WebGL1 上下文），说明见 MAIN_VERTEX_SHADER_GLSL100。
 */
const MAIN_FRAGMENT_SHADER_GLSL100 = `
varying vec4 v_color;
varying vec4 v_edgeColor;
varying float v_isEdge;
varying vec2 v_segA;
varying vec2 v_segB;
varying vec2 v_ndc;
varying vec3 v_normal;
varying vec3 v_eyePos;
uniform vec4 u_wireframeColor;
uniform vec2 u_viewportSize;
uniform float u_lineWidth;
void main() {
    if (v_isEdge > 0.5) {
        // 线段 SDF：像素到线段（v_segA→v_segB）的屏幕距离决定 alpha，
        // 线宽像素恒定且边缘柔和过渡，任意缩放、任意方向都是连续实线，
        // 避免“两个三角形拼接四边形”的对角线 alpha 断裂（虚线感）。
        vec2 ab = v_segB - v_segA;
        float abLen2 = dot(ab, ab);
        float t = abLen2 > 1e-10 ? clamp(dot(v_ndc - v_segA, ab) / abLen2, 0.0, 1.0) : 0.0;
        vec2 closest = v_segA + ab * t;
        // NDC 转像素：pixel = ndc * viewport / 2。
        vec2 distPx = (v_ndc - closest) * (u_viewportSize * 0.5);
        float dist = length(distPx);
        float halfWidth = u_lineWidth * 0.5;
        float alpha = 1.0 - smoothstep(max(halfWidth - 0.7, 0.05), halfWidth + 0.05, dist);
        if (alpha <= 0.003) {
            discard;
        }
        // 边框颜色：命中体素用逐实例高亮色（v_edgeColor.a>0），其余用统一线框色；
        // alpha = SDF × 颜色透明度 × 显隐（线框关闭时 uniform alpha=0 → 整体隐藏）。
        vec4 edgeColor = v_edgeColor.a > 0.001 ? v_edgeColor : u_wireframeColor;
        float wireframeVisible = u_wireframeColor.a > 0.0 ? 1.0 : 0.0;
        gl_FragColor = vec4(edgeColor.rgb, alpha * edgeColor.a * wireframeVisible);
    } else {
        // 填充面：只画朝向相机的面，剔除体素内部的共享面，
        // 避免相邻体素共享面重复半透明叠加造成条纹（视觉上的“多边框”）。
        if (dot(v_normal, -v_eyePos) < 0.0) {
            discard;
        }
        gl_FragColor = v_color;
    }
}`;

/** 运行时线框状态（颜色已解析为 Color）。 */
interface WireframeState {
    show: boolean;
    color: Color;
    opacity: number;
    width: number;
    visibleDistance: number;
}

function buildUnifiedAttributes(): {
    positions: Float32Array;
    nextPositions: Float32Array;
    expandDirs: Float32Array;
    isEdgeFlags: Float32Array;
    edgeIndices: Float32Array;
    normals: Float32Array;
    vertexCount: number;
} {
    // 面三角形 36 顶点 + 边四边形 12 边 × 6 顶点 = 72 顶点。
    const faceCount = BOX_TRIANGLE_INDICES.length;
    const edgeCount = BOX_EDGES.length * 6;
    const vertexCount = faceCount + edgeCount;
    const positions = new Float32Array(vertexCount * 3);
    const nextPositions = new Float32Array(vertexCount * 3);
    const expandDirs = new Float32Array(vertexCount);
    const isEdgeFlags = new Float32Array(vertexCount);
    const edgeIndices = new Float32Array(vertexCount).fill(-1);
    const normals = new Float32Array(vertexCount * 3);

    // 面三角形顶点（nextPosition/expandDir/isEdge 保持 0），附带面法线。
    for (let i = 0; i < faceCount; i += 1) {
        const cornerIndex = BOX_TRIANGLE_INDICES[i] ?? 0;
        positions[i * 3] = BOX_CORNERS[cornerIndex * 3] ?? 0;
        positions[i * 3 + 1] = BOX_CORNERS[cornerIndex * 3 + 1] ?? 0;
        positions[i * 3 + 2] = BOX_CORNERS[cornerIndex * 3 + 2] ?? 0;
        const faceNormal = BOX_FACE_NORMALS[Math.floor(i / 6)] ?? [0, 0, 0];
        normals[i * 3] = faceNormal[0] ?? 0;
        normals[i * 3 + 1] = faceNormal[1] ?? 0;
        normals[i * 3 + 2] = faceNormal[2] ?? 0;
    }

    // 边四边形顶点：端点即角点（不做世界外扩，共享边完全重合），
    // 屏幕空间扩展在顶点着色器完成。
    let offset = faceCount;
    for (let edgeIndex = 0; edgeIndex < BOX_EDGES.length; edgeIndex += 1) {
        const edge = BOX_EDGES[edgeIndex];
        if (!edge) continue;
        const [startIndex, endIndex] = edge;
        const startX = BOX_CORNERS[startIndex * 3] ?? 0;
        const startY = BOX_CORNERS[startIndex * 3 + 1] ?? 0;
        const startZ = BOX_CORNERS[startIndex * 3 + 2] ?? 0;
        const endX = BOX_CORNERS[endIndex * 3] ?? 0;
        const endY = BOX_CORNERS[endIndex * 3 + 1] ?? 0;
        const endZ = BOX_CORNERS[endIndex * 3 + 2] ?? 0;

        // 每个四边形 6 顶点：(A,+1),(A,-1),(B,+1),(A,-1),(B,-1),(B,+1)
        const sequence: ReadonlyArray<readonly [number, number, number, number]> = [
            [startX, startY, startZ, 1],
            [startX, startY, startZ, -1],
            [endX, endY, endZ, 1],
            [startX, startY, startZ, -1],
            [endX, endY, endZ, -1],
            [endX, endY, endZ, 1]
        ];
        for (const [px, py, pz, dir] of sequence) {
            positions[offset * 3] = px;
            positions[offset * 3 + 1] = py;
            positions[offset * 3 + 2] = pz;
            // nextPosition 指向该边的另一端：start 端顶点 → end，
            // end 端顶点 → start。这样顶点着色器里 dir = ndcB - ndcA
            // 对同一根边的全部顶点都非零，两端在屏幕空间都能按线宽
            // 外扩、整条边粗细一致；否则 end 端顶点 position==nextPosition
            // 使 dir=0 走退化分支不外扩，边会收成"一端全宽、一端为 0"
            // 的梯形（视觉粗细不一、细端像断线）。SDF 段 start/end 反向
            // 不影响结果（距离对称）。
            const isStart = px === startX && py === startY && pz === startZ;
            nextPositions[offset * 3] = isStart ? endX : startX;
            nextPositions[offset * 3 + 1] = isStart ? endY : startY;
            nextPositions[offset * 3 + 2] = isStart ? endZ : startZ;
            expandDirs[offset] = dir;
            isEdgeFlags[offset] = 1;
            edgeIndices[offset] = edgeIndex;
            offset += 1;
        }
    }

    return { positions, nextPositions, expandDirs, isEdgeFlags, edgeIndices, normals, vertexCount };
}

function resolveColor(value: string | Color, fallback: Color): Color {
    if (typeof value === 'string') {
        return Color.fromCssColorString(value) ?? Color.clone(fallback);
    }
    return Color.clone(value);
}

function validateOpacity(value: number): number {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
        throw new RangeError(`[BeidouGrid3DPrimitive] opacity must be between 0 and 1: ${value}.`);
    }
    return value;
}

function validatePositiveNumber(value: number, propertyName: string): number {
    if (!Number.isFinite(value) || value <= 0) {
        throw new RangeError(`[BeidouGrid3DPrimitive] ${propertyName} must be greater than 0: ${value}.`);
    }
    return value;
}

/**
 * GPU 实例化 3D 网格体（百万级）。
 *
 * 使用方法：
 * ```ts
 * const primitive = new BeidouGrid3DPrimitive(cells, { scene: viewer.scene });
 * viewer.scene.primitives.add(primitive);
 * ```
 *
 * 所有网格共享同一套单位立方体几何，实例属性（4×4 变换矩阵 + 颜色）
 * 经 STATIC_DRAW 缓冲一次上传；RTE 统一在 CPU 双精度计算参考点偏移，
 * 保证地球尺度下不抖动。
 */
export class BeidouGrid3DPrimitive {
    private readonly scene: SceneLike;
    private color: Color;
    private opacity: number;
    private _show: boolean;
    private readonly wireframe: WireframeState;

    private cellCount = 0;

    // 实例数据（构造后不频繁变更）。
    private matrixData?: Float32Array;
    private colorData?: Float32Array;
    private baseAlphaData?: Float32Array;
    private edgeColorData?: Float32Array;
    private visibleData?: Float32Array;
    private edgeFlagsData?: Uint16Array;
    private cellRecords?: BeidouGrid3DCell[];
    /** 当前线框高亮体素集合（决定 computeEdgeFlags 的 12 边全绘制与共享边让出）。 */
    private edgeHighlight?: ReadonlySet<number>;
    private matrixBuffer?: VertexBufferLike;
    private colorBuffer?: VertexBufferLike;
    private edgeColorBuffer?: VertexBufferLike;
    private visibleBuffer?: VertexBufferLike;
    private edgeFlagsBuffer?: VertexBufferLike;
    private mainVertexArray?: VertexArrayLike;

    // 命令与着色器（惰性创建）。
    private depthCommand?: DrawCommandLike;
    private edgeCommand?: DrawCommandLike;
    /** 仅填充时的半透明面命令（不含边四边形顶点，线框关闭时避免边顶点/SDF 开销）。 */
    private fillCommand?: DrawCommandLike;
    /** 仅线框时的边命令（不含面顶点，填充关闭时避免面顶点处理）。 */
    private edgeOnlyCommand?: DrawCommandLike;
    private mainProgram?: ShaderProgramLike;
    /** 当前是否存在可见填充（任一实例 alpha > 0），决定是否提交填充命令。 */
    private hasFill = true;
    /** 颜色数据变更后待重新扫描填充状态。 */
    private fillDirty = false;

    // RTE 相关状态。
    private referencePosition = new Cartesian3();
    private referenceRotation = new Matrix3();
    private boundingSphere?: BoundingSphere;

    // 每帧更新的 uniform 值（uniformMap 闭包引用）。
    private readonly uniformRotation = new Matrix3();
    private readonly uniformRelativeToEye = new Cartesian3();
    private readonly uniformProjection = new Matrix4();
    private readonly uniformViewportSize = new Cartesian2();
    private readonly uniformWireframeColor = new Color();

    // 每帧 RTE 计算的中间量（复用避免 GC）。
    private readonly scratchViewRotation = new Matrix3();
    private readonly scratchOffset = new Cartesian3();
    private readonly scratchWorld = new Cartesian3();
    private readonly scratchCenterMatrix = new Matrix4();
    private readonly scratchOrientation = new Matrix3();

    /** 集成控制（提供 level 选项时启用：九级规则、自动级别、跟随视域、标签与点选）。 */
    private controls?: BeidouGrid3DControls;

    private destroyed = false;

    constructor(cells: BeidouGrid3DCell[], options: BeidouGrid3DOptions & { scene: SceneLike }) {
        this.scene = options.scene;
        this.color = resolveColor(options.color ?? '#ffffff', Color.WHITE);
        this.opacity = validateOpacity(options.opacity ?? 0.6);
        this._show = options.show ?? true;
        const wireframe = options.wireframe ?? {};
        this.wireframe = {
            show: wireframe.show ?? false,
            color: resolveColor(wireframe.color ?? options.color ?? '#ffffff', Color.WHITE),
            opacity: validateOpacity(wireframe.opacity ?? 1),
            width: validatePositiveNumber(wireframe.width ?? 1.5, 'wireframe.width'),
            visibleDistance: validatePositiveNumber(wireframe.visibleDistance ?? 5000, 'wireframe.visibleDistance')
        };
        this.hasFill = this.opacity > 0;
        this.fillDirty = false;

        if (options.level !== undefined) {
            // 集成模式：忽略构造 cells，由内置九级规则按 options 生成。
            this.controls = new BeidouGrid3DControls(this, this.scene, options);
        }

        this.setCells(cells);

        if (this.controls) {
            this.controls.attach();
            this.controls.rebuild();
        }
    }

    /** 当前实例（网格单元）数量。 */
    get instanceCount(): number {
        return this.cellCount;
    }

    /** 全局填充颜色（克隆副本，供外部恢复体素颜色等场景使用）。 */
    get fillColor(): Color {
        return Color.clone(this.color);
    }

    /** 是否处于集成控制模式（提供 level 选项）。 */
    get integrated(): boolean {
        return this.controls !== undefined;
    }

    /** 整体显隐。 */
    get visible(): boolean {
        return this._show;
    }

    /** 当前显隐状态。 */
    get show(): boolean {
        return this._show;
    }

    /** 属性式显隐控制：primitive.show = false 即隐藏。 */
    set show(show: boolean) {
        this.setShow(show);
    }

    /** 更新网格单元数据（数量与颜色均可变化）。 */
    setCells(cells: BeidouGrid3DCell[]): void {
        this.assertAlive();
        this.cellCount = cells.length;
        this.releaseInstanceResources();

        if (cells.length === 0) return;

        this.computeReference(cells);
        const matrixData = new Float32Array(cells.length * 16);
        const colorData = new Float32Array(cells.length * 4);
        const baseAlphaData = new Float32Array(cells.length);
        let anyFillAlpha = false;

        const localCenter = new Cartesian3();
        const rotationTranspose = Matrix3.transpose(this.referenceRotation, new Matrix3());
        let minX = Number.POSITIVE_INFINITY;
        let maxX = Number.NEGATIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let maxY = Number.NEGATIVE_INFINITY;
        let minZ = Number.POSITIVE_INFINITY;
        let maxZ = Number.NEGATIVE_INFINITY;

        for (let i = 0; i < cells.length; i += 1) {
            const cell = cells[i];
            if (!cell) continue;
            const centerLongitude = (cell.west + cell.east) / 2;
            const centerLatitude = (cell.south + cell.north) / 2;
            const centerAltitude = (cell.bottom + cell.top) / 2;

            // ENU 局部坐标：先到世界笛卡尔，再转参考点 ENU 局部系。
            const cartographic = Cartographic.fromDegrees(centerLongitude, centerLatitude, centerAltitude);
            const world = Cartographic.toCartesian(cartographic, Ellipsoid.WGS84, this.scratchWorld);
            const offset = Cartesian3.subtract(world, this.referencePosition, this.scratchOffset);
            Matrix3.multiplyByVector(rotationTranspose, offset, localCenter);

            // 尺寸：东西方向按 cos(纬度) 修正，垂直方向取 top - bottom。
            const eastWidth = (cell.east - cell.west) * METERS_PER_DEGREE * Math.cos(CesiumMath.toRadians(centerLatitude));
            const northWidth = (cell.north - cell.south) * METERS_PER_DEGREE;
            const upHeight = cell.top - cell.bottom;

            // 每个体素按自身中心的 ENU 定向（orientation = R_ref^T × R_cell）：
            // 低级别大格（如 1 级 0.5° ≈ 55km）时椭球曲率不可忽略，体素底面
            // 与当地椭球面平行，网格线才能与 GroundGridLayer 贴地网格线重合。
            Transforms.eastNorthUpToFixedFrame(world, Ellipsoid.WGS84, this.scratchCenterMatrix);
            Matrix4.getRotation(this.scratchCenterMatrix, this.scratchOrientation);
            Matrix3.multiply(rotationTranspose, this.scratchOrientation, this.scratchOrientation);
            // 列主序：orientation = [ex, ey, ez]（各 3 个分量）。
            const o0 = this.scratchOrientation[0] as number;
            const o1 = this.scratchOrientation[1] as number;
            const o2 = this.scratchOrientation[2] as number;
            const o3 = this.scratchOrientation[3] as number;
            const o4 = this.scratchOrientation[4] as number;
            const o5 = this.scratchOrientation[5] as number;
            const o6 = this.scratchOrientation[6] as number;
            const o7 = this.scratchOrientation[7] as number;
            const o8 = this.scratchOrientation[8] as number;

            const offset16 = i * 16;
            // 列主序：第 i 列 = 定向矩阵第 i 列 × 对应尺寸；平移在 12/13/14。
            matrixData[offset16] = o0 * eastWidth;
            matrixData[offset16 + 1] = o1 * eastWidth;
            matrixData[offset16 + 2] = o2 * eastWidth;
            matrixData[offset16 + 4] = o3 * northWidth;
            matrixData[offset16 + 5] = o4 * northWidth;
            matrixData[offset16 + 6] = o5 * northWidth;
            matrixData[offset16 + 8] = o6 * upHeight;
            matrixData[offset16 + 9] = o7 * upHeight;
            matrixData[offset16 + 10] = o8 * upHeight;
            matrixData[offset16 + 12] = localCenter.x;
            matrixData[offset16 + 13] = localCenter.y;
            matrixData[offset16 + 14] = localCenter.z;
            matrixData[offset16 + 15] = 1;

            const color = cell.color
                ? resolveColor(cell.color, this.color)
                : Color.clone(this.color);
            const offset4 = i * 4;
            const fillAlpha = color.alpha * this.opacity;
            colorData[offset4] = color.red;
            colorData[offset4 + 1] = color.green;
            colorData[offset4 + 2] = color.blue;
            colorData[offset4 + 3] = fillAlpha;
            if (fillAlpha > 0) anyFillAlpha = true;
            baseAlphaData[i] = color.alpha;

            // 局部 AABB（用于整体包围球）：体素定向后不再与参考轴对齐，
            // 按三个轴在参考系上的投影宽度保守展开，避免包围盒低估误剔除。
            const halfEast = eastWidth / 2;
            const halfNorth = northWidth / 2;
            const halfUp = upHeight / 2;
            const extX = Math.abs(o0) * halfEast + Math.abs(o3) * halfNorth + Math.abs(o6) * halfUp;
            const extY = Math.abs(o1) * halfEast + Math.abs(o4) * halfNorth + Math.abs(o7) * halfUp;
            const extZ = Math.abs(o2) * halfEast + Math.abs(o5) * halfNorth + Math.abs(o8) * halfUp;
            minX = Math.min(minX, localCenter.x - extX);
            maxX = Math.max(maxX, localCenter.x + extX);
            minY = Math.min(minY, localCenter.y - extY);
            maxY = Math.max(maxY, localCenter.y + extY);
            minZ = Math.min(minZ, localCenter.z - extZ);
            maxZ = Math.max(maxZ, localCenter.z + extZ);
        }

        // 包围球：中心 = 局部 AABB 中心，半径 = 距中心最远的 AABB 角点（旋转保距）。
        const aabbCenter = new Cartesian3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
        let radiusSquared = 0;
        for (const corner of [
            new Cartesian3(minX, minY, minZ),
            new Cartesian3(minX, minY, maxZ),
            new Cartesian3(minX, maxY, minZ),
            new Cartesian3(minX, maxY, maxZ),
            new Cartesian3(maxX, minY, minZ),
            new Cartesian3(maxX, minY, maxZ),
            new Cartesian3(maxX, maxY, minZ),
            new Cartesian3(maxX, maxY, maxZ)
        ]) {
            radiusSquared = Math.max(radiusSquared, Cartesian3.distanceSquared(corner, aabbCenter));
        }
        const worldCenter = Matrix3.multiplyByVector(this.referenceRotation, aabbCenter, new Cartesian3());
        Cartesian3.add(this.referencePosition, worldCenter, worldCenter);
        this.boundingSphere = new BoundingSphere(worldCenter, Math.sqrt(radiusSquared));

        this.matrixData = matrixData;
        this.colorData = colorData;
        this.baseAlphaData = baseAlphaData;
        // 逐实例线框高亮色：全 0（alpha=0）表示用统一线框色，无需每格上传颜色。
        this.edgeColorData = new Float32Array(cells.length * 4);
        this.visibleData = new Float32Array(cells.length).fill(1);
        this.cellRecords = cells;
        this.edgeHighlight = undefined;
        this.edgeFlagsData = computeEdgeFlags(cells, this.visibleData);
        this.hasFill = anyFillAlpha;
        this.fillDirty = false;

        // 实例数据变更后需要重新创建缓冲与命令（下次渲染帧惰性创建）。
        this.depthCommand = undefined;
        this.edgeCommand = undefined;
        this.fillCommand = undefined;
        this.edgeOnlyCommand = undefined;
        this.scene.requestRender();
    }

    /** 运行时更新所有体素的填充颜色（保留每个实例的透明度）。 */
    setColor(color: string | Color): void {
        this.assertAlive();
        const resolved = resolveColor(color, this.color);
        this.color = Color.clone(resolved);
        const colorData = this.colorData;
        if (!colorData || this.cellCount === 0) return;

        for (let i = 0; i < this.cellCount; i += 1) {
            colorData[i * 4] = resolved.red;
            colorData[i * 4 + 1] = resolved.green;
            colorData[i * 4 + 2] = resolved.blue;
        }
        this.fillDirty = true;
        this.updateColorBuffer();
    }

    /** 更新整体透明度（乘到每个实例颜色上）。 */
    setOpacity(opacity: number): void {
        this.assertAlive();
        this.opacity = validateOpacity(opacity);
        const colorData = this.colorData;
        const baseAlphaData = this.baseAlphaData;
        if (!colorData || !baseAlphaData || this.cellCount === 0) return;

        for (let i = 0; i < this.cellCount; i += 1) {
            colorData[i * 4 + 3] = (baseAlphaData[i] ?? 0) * this.opacity;
        }
        this.fillDirty = true;
        this.updateColorBuffer();
    }

    /**
     * 更新单个实例（体素）的颜色，用于拾取高亮等场景。
     * 传入 alpha 时透明度固定为该值（如高亮固定 0.2，不受整体透明度影响）；
     * 不传 alpha 时恢复为原始 alpha × 整体透明度。
     */
    setCellColor(index: number, color: string | Color, alpha?: number): void {
        this.assertAlive();
        const colorData = this.colorData;
        const baseAlphaData = this.baseAlphaData;
        if (!colorData || !baseAlphaData || index < 0 || index >= this.cellCount) return;
        const resolved = resolveColor(color, this.color);
        const offset4 = index * 4;
        colorData[offset4] = resolved.red;
        colorData[offset4 + 1] = resolved.green;
        colorData[offset4 + 2] = resolved.blue;
        colorData[offset4 + 3] = alpha !== undefined
            ? Math.max(0, Math.min(1, alpha))
            : (baseAlphaData[index] ?? 1) * this.opacity;
        this.fillDirty = true;
        this.updateColorBuffer();
    }

    /**
     * 批量更新多个实例（体素）的颜色，用于几何高亮等场景：一次写入 + 一次 GPU 上传。
     * 传入 alpha 时透明度固定为该值（如高亮填充固定 0.5，不受整体透明度影响）；
     * 不传 alpha 时恢复为原始 alpha × 整体透明度。
     */
    setCellsColor(indices: readonly number[], color: string | Color, alpha?: number): void {
        this.assertAlive();
        const colorData = this.colorData;
        const baseAlphaData = this.baseAlphaData;
        if (!colorData || !baseAlphaData || this.cellCount === 0 || indices.length === 0) return;
        const resolved = resolveColor(color, this.color);
        const useAlpha = alpha !== undefined ? Math.max(0, Math.min(1, alpha)) : undefined;
        for (let i = 0; i < indices.length; i += 1) {
            const index = indices[i];
            if (index === undefined || index < 0 || index >= this.cellCount) continue;
            const offset4 = index * 4;
            colorData[offset4] = resolved.red;
            colorData[offset4 + 1] = resolved.green;
            colorData[offset4 + 2] = resolved.blue;
            colorData[offset4 + 3] = useAlpha ?? (baseAlphaData[index] ?? 1) * this.opacity;
        }
        this.fillDirty = true;
        this.updateColorBuffer();
    }

    /**
     * 批量给多组体素的填充分别上不同颜色与透明度（如多架飞机各自的轨迹网格填充），
     * 一次写入 + 一次 GPU 上传；alpha 为固定填充透明度（不受整体透明度影响）。
     * 调用方应在之前恢复基底填充（setColor/setOpacity），本方法只覆盖各组下标。
     */
    setCellsColorGroups(
        groups: ReadonlyArray<{
            indices: readonly number[];
            color: string | Color;
            alpha: number;
        }>
    ): void {
        this.assertAlive();
        const colorData = this.colorData;
        if (!colorData || this.cellCount === 0) return;
        for (const group of groups) {
            if (group.indices.length === 0) continue;
            const resolved = resolveColor(group.color, this.color);
            const useAlpha = Math.max(0, Math.min(1, group.alpha));
            for (const index of group.indices) {
                if (index === undefined || index < 0 || index >= this.cellCount) continue;
                const offset4 = index * 4;
                colorData[offset4] = resolved.red;
                colorData[offset4 + 1] = resolved.green;
                colorData[offset4 + 2] = resolved.blue;
                colorData[offset4 + 3] = useAlpha;
            }
        }
        this.fillDirty = true;
        this.updateColorBuffer();
    }

    /**
     * 批量设置多个实例（体素）的线框高亮色：只改边框颜色、不影响填充。
     * 一次写入 + 一次 GPU 上传。alpha 为线框透明度（如高亮线 0.9）；
     * 高亮体素 12 条边全部绘制（computeEdgeFlags 让相邻非高亮体素让出共享边），
     * 传空数组或使用 resetCellEdgeColors() 恢复用统一线框色（u_wireframeColor）。
     */
    setCellsEdgeColor(indices: readonly number[], color: string | Color, alpha: number): void {
        this.setCellsEdgeColorGroups([{ indices, color, alpha }]);
    }

    /**
     * 批量给多组体素的线框分别上不同高亮色（如多架飞机各自的轨迹网格）：
     * 各组下标取并集作为 12 边全绘制集合（邻居让出共享边），一次写入 + 一次 GPU 上传。
     * 空组或全空调用等价 resetCellEdgeColors（恢复统一线框色）。
     */
    setCellsEdgeColorGroups(
        groups: ReadonlyArray<{
            indices: readonly number[];
            color: string | Color;
            alpha: number;
        }>
    ): void {
        this.assertAlive();
        const edgeColorData = this.edgeColorData;
        if (!edgeColorData || this.cellCount === 0) return;
        const union = new Set<number>();
        for (const group of groups) {
            for (const index of group.indices) {
                if (index !== undefined && index >= 0 && index < this.cellCount) union.add(index);
            }
        }
        this.edgeHighlight = union.size > 0 ? union : undefined;
        // 高亮体素 12 条边全部绘制、相邻非高亮体素让出共享边：重算边所有权位图。
        this.refreshEdgeFlags();
        edgeColorData.fill(0);
        for (const group of groups) {
            if (group.indices.length === 0) continue;
            const resolved = resolveColor(group.color, this.color);
            const useAlpha = Math.max(0, Math.min(1, group.alpha));
            for (const index of group.indices) {
                if (index === undefined || index < 0 || index >= this.cellCount) continue;
                const offset4 = index * 4;
                edgeColorData[offset4] = resolved.red;
                edgeColorData[offset4 + 1] = resolved.green;
                edgeColorData[offset4 + 2] = resolved.blue;
                edgeColorData[offset4 + 3] = useAlpha;
            }
        }
        this.updateEdgeColorBuffer();
    }

    /** 清除全部体素的线框高亮色（恢复用统一线框色 u_wireframeColor 与所有权规则）。 */
    resetCellEdgeColors(): void {
        this.assertAlive();
        const edgeColorData = this.edgeColorData;
        if (!edgeColorData || this.cellCount === 0) return;
        this.edgeHighlight = undefined;
        // 恢复标准共享边所有权位图。
        this.refreshEdgeFlags();
        edgeColorData.fill(0);
        this.updateEdgeColorBuffer();
    }

    /**
     * 设置单个实例（体素）的显隐：隐藏后该体素的填充面与 12 条边框全部不绘制。
     */
    setCellVisible(index: number, visible: boolean): void {
        this.assertAlive();
        const visibleData = this.visibleData;
        if (!visibleData || index < 0 || index >= this.cellCount) return;
        visibleData[index] = visible ? 1 : 0;
        this.updateVisibleBuffer();
        this.refreshEdgeFlags();
    }

    /** 设置全部实例的显隐（配合 setCellVisible 实现“只显示选中体素”）。 */
    setAllCellsVisible(visible: boolean): void {
        this.assertAlive();
        const visibleData = this.visibleData;
        if (!visibleData || this.cellCount === 0) return;
        visibleData.fill(visible ? 1 : 0);
        this.updateVisibleBuffer();
        this.refreshEdgeFlags();
    }

    /**
     * 批量设置实例（体素）的显隐：一次 GPU 上传 + 一次共享边重算，
     * 用于多层网格切换展示层、只显示选中体素等批量过滤场景。
     */
    setCellsVisible(indices: readonly number[], visible: boolean): void {
        this.assertAlive();
        const visibleData = this.visibleData;
        if (!visibleData || this.cellCount === 0 || indices.length === 0) return;
        const value = visible ? 1 : 0;
        for (let i = 0; i < indices.length; i += 1) {
            const index = indices[i];
            if (index !== undefined && index >= 0 && index < this.cellCount) {
                visibleData[index] = value;
            }
        }
        this.updateVisibleBuffer();
        this.refreshEdgeFlags();
    }

    /**
     * 视锥剔除批量显隐：除 indices 外的实例全部隐藏，indices 内的实例全部显示。
     * 一次数据写入 + 一次共享边重算 + 一次 GPU 上传。相机移动时逐帧调用，
     * 替代“先 setAllCellsVisible(false) 再 setCellsVisible”，避免两次全量
     * 共享边重算造成卡顿。
     */
    setCellsVisibility(indices: readonly number[]): void {
        this.assertAlive();
        const visibleData = this.visibleData;
        if (!visibleData || this.cellCount === 0) return;
        visibleData.fill(0);
        for (let i = 0; i < indices.length; i += 1) {
            const index = indices[i];
            if (index !== undefined && index >= 0 && index < this.cellCount) {
                visibleData[index] = 1;
            }
        }
        this.updateVisibleBuffer();
        this.refreshEdgeFlags();
    }

    setShow(show: boolean): void {
        this.assertAlive();
        this._show = show;
        this.scene.requestRender();
    }

    /**
     * 颜色数据变化后同步到 GPU：优先原地更新现有颜色缓冲
     * （copyFromArrayView 直接改写，无需重建顶点数组与全部实例缓冲），
     * 缓冲尚未创建时回退为惰性重建。
     */
    private updateColorBuffer(): void {
        const buffer = this.colorBuffer as
            | (VertexBufferLike & { copyFromArrayView?: (data: Float32Array) => void })
            | undefined;
        if (buffer && this.colorData && typeof buffer.copyFromArrayView === 'function') {
            buffer.copyFromArrayView(this.colorData);
            this.scene.requestRender();
            return;
        }
        this.releaseInstanceResources();
        this.scene.requestRender();
    }

    /** 线框高亮色数据变化后同步到 GPU（原地更新，避免重建全部缓冲）。 */
    private updateEdgeColorBuffer(): void {
        const buffer = this.edgeColorBuffer as
            | (VertexBufferLike & { copyFromArrayView?: (data: Float32Array) => void })
            | undefined;
        if (buffer && this.edgeColorData && typeof buffer.copyFromArrayView === 'function') {
            buffer.copyFromArrayView(this.edgeColorData);
            this.scene.requestRender();
            return;
        }
        this.releaseInstanceResources();
        this.scene.requestRender();
    }

    /** 可见性数据变化后同步到 GPU（原地更新，避免重建全部缓冲）。 */
    private updateVisibleBuffer(): void {
        const buffer = this.visibleBuffer as
            | (VertexBufferLike & { copyFromArrayView?: (data: Float32Array) => void })
            | undefined;
        if (buffer && this.visibleData && typeof buffer.copyFromArrayView === 'function') {
            buffer.copyFromArrayView(this.visibleData);
            this.scene.requestRender();
            return;
        }
        this.releaseInstanceResources();
        this.scene.requestRender();
    }

    /**
     * 显隐变化后重算共享边所有权：隐藏体素不参与邻域，其消失后
     * 相邻可见体素的共享边由可见侧重新拥有（否则只显示单个体素时
     * 南/西侧边框会缺失）。
     */
    private refreshEdgeFlags(): void {
        const cells = this.cellRecords;
        const visibleData = this.visibleData;
        if (!cells || !visibleData || this.cellCount === 0) return;
        this.edgeFlagsData = computeEdgeFlags(cells, visibleData, this.edgeHighlight);
        this.updateEdgeFlagsBuffer();
    }

    /** 边可见性位图变化后同步到 GPU（原地更新，避免重建全部缓冲）。 */
    private updateEdgeFlagsBuffer(): void {
        const buffer = this.edgeFlagsBuffer as
            | (VertexBufferLike & { copyFromArrayView?: (data: Uint16Array) => void })
            | undefined;
        if (buffer && this.edgeFlagsData && typeof buffer.copyFromArrayView === 'function') {
            buffer.copyFromArrayView(this.edgeFlagsData);
            this.scene.requestRender();
            return;
        }
        this.releaseInstanceResources();
        this.scene.requestRender();
    }

    /** 运行时控制线框样式。 */
    setWireframe(options: BeidouGrid3DWireframeOptions): void {
        this.assertAlive();
        if (options.show !== undefined) this.wireframe.show = options.show;
        if (options.color !== undefined) this.wireframe.color = resolveColor(options.color, this.color);
        if (options.opacity !== undefined) this.wireframe.opacity = validateOpacity(options.opacity);
        if (options.width !== undefined) {
            this.wireframe.width = validatePositiveNumber(options.width, 'wireframe.width');
        }
        if (options.visibleDistance !== undefined) {
            this.wireframe.visibleDistance = validatePositiveNumber(
                options.visibleDistance,
                'wireframe.visibleDistance'
            );
        }
        this.scene.requestRender();
    }

    // ── 集成控制（提供 level 选项时启用；否则为空操作）──────────────────────

    /** 设置对齐级别并重建网格。 */
    setLevel(level: GeographicGridLevel): void {
        this.controls?.setLevel(level);
    }

    /** 开启/关闭按相机高度自动切级（非跟随视域模式生效）。 */
    setAutoLevel(enabled: boolean): void {
        this.controls?.setAutoLevel(enabled);
    }

    /** 开启/关闭跟随相机视域。 */
    setFollowView(enabled: boolean): void {
        this.controls?.setFollowView(enabled);
    }

    /** 设置聚合格倍数并重建。 */
    setMultiplier(multiplier: number): void {
        this.controls?.setMultiplier(multiplier);
    }

    /** 设置手动模式中心并重建（跟随视域模式无效果）。 */
    setCenter(longitude: number, latitude: number): void {
        this.controls?.setCenter(longitude, latitude);
    }

    /** 设置手动模式列/行数并重建（跟随视域模式无效果）。 */
    setColumns(columns: number, rows: number): void {
        this.controls?.setColumns(columns, rows);
    }

    /** 设置底面抬升（米）并重建。 */
    setBaseElevation(meters: number): void {
        this.controls?.setBaseElevation(meters);
    }

    /** 设置每层层高（米）并重建。 */
    setLayerHeight(meters: number): void {
        this.controls?.setLayerHeight(meters);
    }

    /** 设置总层数并重建（越界展示层自动裁剪）。 */
    setTotalLayers(total: number): void {
        this.controls?.setTotalLayers(total);
    }

    /** 设置展示高度层并重建。 */
    setDisplayLayers(layers: number[]): void {
        this.controls?.setDisplayLayers(layers);
    }

    /** 开启/关闭视锥剔除。 */
    setFrustumCulling(enabled: boolean): void {
        this.controls?.setFrustumCulling(enabled);
    }

    /** 开启/关闭点选高亮。 */
    setPickEnabled(enabled: boolean): void {
        this.controls?.setPickEnabled(enabled);
    }

    /** 显示/隐藏体素编码标签。 */
    setShowCodes(show: boolean): void {
        this.controls?.setShowCodes(show);
    }

    /** 设置编码标签颜色。 */
    setCodeColor(color: string | Color): void {
        this.controls?.setCodeColor(color);
    }

    /** 设置点选高亮颜色。 */
    setHighlightColor(color: string | Color): void {
        this.controls?.setHighlightColor(color);
    }

    /** 立即按当前集成配置重建网格体素。 */
    rebuild(): void {
        this.controls?.rebuild();
    }

    /** 清空点选高亮。 */
    clearSelection(): void {
        this.controls?.clearSelection();
    }

    /** 当前对齐级别（集成模式）。 */
    get level(): GeographicGridLevel | undefined {
        return this.controls?.level;
    }

    /** 当前展示高度层副本（集成模式）。 */
    get displayLayers(): number[] | undefined {
        return this.controls?.displayLayers;
    }

    /** 当前点选编码（未选中为空字符串）。 */
    get selectedCode(): string {
        return this.controls?.selectedCodeValue ?? '';
    }

    /** Cesium Primitive 接口：每帧更新 uniform 并提交绘制命令。 */
    update(frameState: unknown): void {
        if (this.destroyed || !this._show || this.cellCount === 0) return;
        const frame = frameState as FrameStateLike;

        this.ensureCommands(frame.context);
        if (this.fillDirty) {
            this.hasFill = this.hasActiveFill();
            this.fillDirty = false;
        }

        // RTE：CPU 端双精度计算参考点相对相机的偏移与视图旋转。
        Matrix4.getMatrix3(frame.camera.viewMatrix, this.scratchViewRotation);
        Matrix3.multiply(this.scratchViewRotation, this.referenceRotation, this.uniformRotation);
        Cartesian3.subtract(this.referencePosition, frame.camera.positionWC, this.scratchOffset);
        Matrix3.multiplyByVector(this.scratchViewRotation, this.scratchOffset, this.uniformRelativeToEye);
        Matrix4.clone(frame.context.uniformState.projection, this.uniformProjection);
        // 绘制缓冲尺寸（含 DPR），用于屏幕空间线宽换算。
        // 注意：uniformState.viewport 在 primitive.update 阶段尚未更新，不可用。
        this.uniformViewportSize.x = frame.context.drawingBufferWidth;
        this.uniformViewportSize.y = frame.context.drawingBufferHeight;
        this.uniformWireframeColor.red = this.wireframe.color.red;
        this.uniformWireframeColor.green = this.wireframe.color.green;
        this.uniformWireframeColor.blue = this.wireframe.color.blue;
        // 边框透明度：显示时取用户透明度，关闭时 alpha 置 0（片元乘以此值）。
        this.uniformWireframeColor.alpha = this.wireframe.show ? this.wireframe.opacity : 0.0;

        const edges = this.wireframe.show && this.wireframe.opacity > 0;
        if (this.hasFill && edges) {
            // 面 + 边：深度预写遮挡背棱，再同一命令内绘制面与边。
            if (this.depthCommand) frame.commandList.push(this.depthCommand);
            if (this.edgeCommand) frame.commandList.push(this.edgeCommand);
        } else if (this.hasFill) {
            // 仅填充：不再提交 72 个边四边形顶点（避免线框关闭时的边/SDF 开销）。
            if (this.depthCommand) frame.commandList.push(this.depthCommand);
            if (this.fillCommand) frame.commandList.push(this.fillCommand);
        } else if (edges) {
            // 仅线框：不再提交 36 个面顶点。
            if (this.depthCommand) frame.commandList.push(this.depthCommand);
            if (this.edgeOnlyCommand) frame.commandList.push(this.edgeOnlyCommand);
        }
    }

    isDestroyed(): boolean {
        return this.destroyed;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.controls?.detach();
        this.controls = undefined;
        this.releaseInstanceResources();
        this.cellRecords = undefined;
        this.mainProgram?.destroy();
        this.mainProgram = undefined;
        this.scene.requestRender();
    }

    // ── 内部实现 ────────────────────────────────────────────────────────────

    private computeReference(cells: BeidouGrid3DCell[]): void {
        let sumLongitude = 0;
        let sumLatitude = 0;
        let sumAltitude = 0;
        for (const cell of cells) {
            sumLongitude += (cell.west + cell.east) / 2;
            sumLatitude += (cell.south + cell.north) / 2;
            sumAltitude += (cell.bottom + cell.top) / 2;
        }
        const cartographic = Cartographic.fromDegrees(
            sumLongitude / cells.length,
            sumLatitude / cells.length,
            sumAltitude / cells.length
        );
        this.referencePosition = Cartographic.toCartesian(cartographic, Ellipsoid.WGS84, new Cartesian3());
        const referenceTransform = Transforms.eastNorthUpToFixedFrame(this.referencePosition, Ellipsoid.WGS84);
        this.referenceRotation = Matrix4.getRotation(referenceTransform, new Matrix3());
    }

    private ensureCommands(context: unknown): void {
        if (!this.mainVertexArray) {
            this.createSharedResources(context);
        }
        if (!this.depthCommand) {
            this.depthCommand = this.createDepthCommand(context);
        }
        if (!this.fillCommand) {
            this.fillCommand = this.createFillCommand(context);
        }
        if (!this.edgeCommand) {
            this.edgeCommand = this.createEdgeCommand(context);
        }
        if (!this.edgeOnlyCommand) {
            this.edgeOnlyCommand = this.createEdgeOnlyCommand(context);
        }
    }

    /** 创建共享顶点缓冲与顶点数组（面与边两个命令共用）。 */
    private createSharedResources(context: unknown): void {
        const positionBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: UNIFIED_ATTRIBUTES.positions,
            usage: cesiumInternal.BufferUsage.STATIC_DRAW
        });
        const nextPositionBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: UNIFIED_ATTRIBUTES.nextPositions,
            usage: cesiumInternal.BufferUsage.STATIC_DRAW
        });
        const expandDirBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: UNIFIED_ATTRIBUTES.expandDirs,
            usage: cesiumInternal.BufferUsage.STATIC_DRAW
        });
        const isEdgeBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: UNIFIED_ATTRIBUTES.isEdgeFlags,
            usage: cesiumInternal.BufferUsage.STATIC_DRAW
        });
        const edgeIndexBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: UNIFIED_ATTRIBUTES.edgeIndices,
            usage: cesiumInternal.BufferUsage.STATIC_DRAW
        });
        const normalBuffer = cesiumInternal.Buffer.createVertexBuffer({
            context,
            typedArray: UNIFIED_ATTRIBUTES.normals,
            usage: cesiumInternal.BufferUsage.STATIC_DRAW
        });
        const matrixBuffer = this.createMatrixBuffer(context);
        const colorBuffer = this.createColorBuffer(context);
        const edgeColorBuffer = this.createEdgeColorBuffer(context);
        const visibleBuffer = this.createVisibleBuffer(context);
        const edgeFlagsBuffer = this.createEdgeFlagsBuffer(context);

        const vertexArray = new cesiumInternal.VertexArray({
            context,
            attributes: [
                {
                    index: 0,
                    vertexBuffer: positionBuffer,
                    componentsPerAttribute: 3,
                    componentDatatype: ComponentDatatype.FLOAT
                },
                {
                    index: 1,
                    vertexBuffer: nextPositionBuffer,
                    componentsPerAttribute: 3,
                    componentDatatype: ComponentDatatype.FLOAT
                },
                {
                    index: 2,
                    vertexBuffer: expandDirBuffer,
                    componentsPerAttribute: 1,
                    componentDatatype: ComponentDatatype.FLOAT
                },
                {
                    index: 3,
                    vertexBuffer: isEdgeBuffer,
                    componentsPerAttribute: 1,
                    componentDatatype: ComponentDatatype.FLOAT
                },
                {
                    index: 4,
                    vertexBuffer: edgeIndexBuffer,
                    componentsPerAttribute: 1,
                    componentDatatype: ComponentDatatype.FLOAT
                },
                {
                    index: 11,
                    vertexBuffer: normalBuffer,
                    componentsPerAttribute: 3,
                    componentDatatype: ComponentDatatype.FLOAT
                },
                ...createMatrixAttributes(matrixBuffer, 5),
                {
                    index: 9,
                    vertexBuffer: colorBuffer,
                    componentsPerAttribute: 4,
                    componentDatatype: ComponentDatatype.FLOAT,
                    instanceDivisor: 1
                },
                {
                    index: 12,
                    vertexBuffer: edgeColorBuffer,
                    componentsPerAttribute: 4,
                    componentDatatype: ComponentDatatype.FLOAT,
                    instanceDivisor: 1
                },
                {
                    index: 10,
                    vertexBuffer: edgeFlagsBuffer,
                    componentsPerAttribute: 1,
                    componentDatatype: ComponentDatatype.UNSIGNED_SHORT,
                    instanceDivisor: 1
                },
                {
                    index: 13,
                    vertexBuffer: visibleBuffer,
                    componentsPerAttribute: 1,
                    componentDatatype: ComponentDatatype.FLOAT,
                    instanceDivisor: 1
                }
            ]
        }) as unknown as VertexArrayLike;
        this.mainVertexArray = vertexArray;
    }

    /** 面命令：只写深度不写颜色，用不透明 pass 遮挡背向相机的棱。 */
    private createDepthCommand(context: unknown): DrawCommandLike {
        return new cesiumInternal.DrawCommand({
            vertexArray: this.mainVertexArray,
            shaderProgram: this.getMainProgram(context),
            uniformMap: this.createUniformMap(),
            renderState: createDepthRenderState(),
            pass: cesiumInternal.Pass.OPAQUE,
            boundingVolume: this.boundingSphere,
            cull: true,
            modelMatrix: Matrix4.IDENTITY,
            primitiveType: PrimitiveType.TRIANGLES,
            count: FACE_VERTEX_COUNT,
            offset: 0,
            instanceCount: this.cellCount,
            show: true,
            owner: this
        }) as unknown as DrawCommandLike;
    }

    /** 边命令：线框线段，半透明 pass，不写深度。 */
    private createEdgeCommand(context: unknown): DrawCommandLike {
        return new cesiumInternal.DrawCommand({
            vertexArray: this.mainVertexArray,
            shaderProgram: this.getMainProgram(context),
            uniformMap: this.createUniformMap(),
            renderState: createEdgeRenderState(),
            pass: cesiumInternal.Pass.TRANSLUCENT,
            boundingVolume: this.boundingSphere,
            cull: true,
            modelMatrix: Matrix4.IDENTITY,
            primitiveType: PrimitiveType.TRIANGLES,
            // 面 + 边一起绘制（面顶点在前、边顶点在后），
            // 同一命令内顺序稳定，边框永远绘制在填充之上。
            count: UNIFIED_ATTRIBUTES.vertexCount,
            offset: 0,
            instanceCount: this.cellCount,
            show: true,
            owner: this
        }) as unknown as DrawCommandLike;
    }

    /** 仅填充面命令：半透明 pass，只绘制 36 个面顶点。 */
    private createFillCommand(context: unknown): DrawCommandLike {
        return new cesiumInternal.DrawCommand({
            vertexArray: this.mainVertexArray,
            shaderProgram: this.getMainProgram(context),
            uniformMap: this.createUniformMap(),
            renderState: createEdgeRenderState(),
            pass: cesiumInternal.Pass.TRANSLUCENT,
            boundingVolume: this.boundingSphere,
            cull: true,
            modelMatrix: Matrix4.IDENTITY,
            primitiveType: PrimitiveType.TRIANGLES,
            count: FACE_VERTEX_COUNT,
            offset: 0,
            instanceCount: this.cellCount,
            show: true,
            owner: this
        }) as unknown as DrawCommandLike;
    }

    /** 仅线框命令：半透明 pass，从面顶点之后开始只绘制 72 个边四边形顶点。 */
    private createEdgeOnlyCommand(context: unknown): DrawCommandLike {
        return new cesiumInternal.DrawCommand({
            vertexArray: this.mainVertexArray,
            shaderProgram: this.getMainProgram(context),
            uniformMap: this.createUniformMap(),
            renderState: createEdgeRenderState(),
            pass: cesiumInternal.Pass.TRANSLUCENT,
            boundingVolume: this.boundingSphere,
            cull: true,
            modelMatrix: Matrix4.IDENTITY,
            primitiveType: PrimitiveType.TRIANGLES,
            count: EDGE_VERTEX_COUNT,
            offset: FACE_VERTEX_COUNT,
            instanceCount: this.cellCount,
            show: true,
            owner: this
        }) as unknown as DrawCommandLike;
    }

    private getMainProgram(context: unknown): ShaderProgramLike {
        if (!this.mainProgram) {
            // cesium 版本兼容（1.95 ~ 1.124）——两代 shader 管线语法要求相反：
            // - 现代管线（1.102+，运行时导出 demodernizeShader）：官方 shader
            //   为 GLSL 300，WebGL2 下必须 300 语法，WebGL1 自动降级。
            // - 旧管线（1.95，只有 modernizeShader）：官方 shader 为 GLSL 100，
            //   无论 WebGL1 还是 WebGL2 都写 100 语法（WebGL2 自动升级）。
            const webgl2 = !!(context as { webgl2?: boolean }).webgl2;
            const useGLSL300 =
                webgl2 && typeof cesiumInternal.demodernizeShader === 'function';
            this.mainProgram = cesiumInternal.ShaderProgram.fromCache({
                context,
                vertexShaderSource: new cesiumInternal.ShaderSource({
                    sources: [useGLSL300 ? MAIN_VERTEX_SHADER_GLSL300 : MAIN_VERTEX_SHADER_GLSL100]
                }),
                fragmentShaderSource: new cesiumInternal.ShaderSource({
                    sources: [useGLSL300 ? MAIN_FRAGMENT_SHADER_GLSL300 : MAIN_FRAGMENT_SHADER_GLSL100]
                }),
                attributeLocations: {
                    position: 0,
                    nextPosition: 1,
                    expandDir: 2,
                    isEdge: 3,
                    edgeIndex: 4,
                    instanceMatrixRow0: 5,
                    instanceMatrixRow1: 6,
                    instanceMatrixRow2: 7,
                    instanceMatrixRow3: 8,
                    instanceColor: 9,
                    edgeFlags: 10,
                    normal: 11,
                    instanceEdgeColor: 12,
                    instanceVisible: 13
                }
            }) as unknown as ShaderProgramLike;
        }
        return this.mainProgram;
    }

    private createUniformMap(): Record<string, () => unknown> {
        return {
            u_referenceRotation: () => this.uniformRotation,
            u_referenceRelativeToEye: () => this.uniformRelativeToEye,
            u_projection: () => this.uniformProjection,
            u_viewportSize: () => this.uniformViewportSize,
            u_lineWidth: () => this.wireframe.width,
            u_wireframeColor: () => this.uniformWireframeColor,
            u_wireframeVisibleDistance: () => this.wireframe.visibleDistance
        };
    }

    private createMatrixBuffer(context: unknown): unknown {
        if (!this.matrixData) throw new Error('[BeidouGrid3DPrimitive] 实例矩阵数据尚未初始化。');
        if (!this.matrixBuffer) {
            this.matrixBuffer = cesiumInternal.Buffer.createVertexBuffer({
                context,
                typedArray: this.matrixData,
                usage: cesiumInternal.BufferUsage.STATIC_DRAW
            }) as unknown as VertexBufferLike;
        }
        return this.matrixBuffer;
    }

    private createColorBuffer(context: unknown): unknown {
        if (!this.colorData) throw new Error('[BeidouGrid3DPrimitive] 实例颜色数据尚未初始化。');
        if (!this.colorBuffer) {
            this.colorBuffer = cesiumInternal.Buffer.createVertexBuffer({
                context,
                typedArray: this.colorData,
                usage: cesiumInternal.BufferUsage.STATIC_DRAW
            }) as unknown as VertexBufferLike;
        }
        return this.colorBuffer;
    }

    private createEdgeColorBuffer(context: unknown): unknown {
        if (!this.edgeColorData) {
            throw new Error('[BeidouGrid3DPrimitive] 实例线框颜色数据尚未初始化。');
        }
        if (!this.edgeColorBuffer) {
            this.edgeColorBuffer = cesiumInternal.Buffer.createVertexBuffer({
                context,
                typedArray: this.edgeColorData,
                usage: cesiumInternal.BufferUsage.STATIC_DRAW
            }) as unknown as VertexBufferLike;
        }
        return this.edgeColorBuffer;
    }

    private createEdgeFlagsBuffer(context: unknown): unknown {
        if (!this.edgeFlagsData) {
            throw new Error('[BeidouGrid3DPrimitive] 边可见性数据尚未初始化。');
        }
        if (!this.edgeFlagsBuffer) {
            this.edgeFlagsBuffer = cesiumInternal.Buffer.createVertexBuffer({
                context,
                typedArray: this.edgeFlagsData,
                usage: cesiumInternal.BufferUsage.STATIC_DRAW
            }) as unknown as VertexBufferLike;
        }
        return this.edgeFlagsBuffer;
    }

    private createVisibleBuffer(context: unknown): unknown {
        if (!this.visibleData) {
            throw new Error('[BeidouGrid3DPrimitive] 实例可见性数据尚未初始化。');
        }
        if (!this.visibleBuffer) {
            this.visibleBuffer = cesiumInternal.Buffer.createVertexBuffer({
                context,
                typedArray: this.visibleData,
                usage: cesiumInternal.BufferUsage.STATIC_DRAW
            }) as unknown as VertexBufferLike;
        }
        return this.visibleBuffer;
    }

    private releaseInstanceResources(): void {
        this.matrixBuffer?.destroy();
        this.colorBuffer?.destroy();
        this.edgeColorBuffer?.destroy();
        this.visibleBuffer?.destroy();
        this.edgeFlagsBuffer?.destroy();
        this.mainVertexArray?.destroy();
        this.matrixBuffer = undefined;
        this.colorBuffer = undefined;
        this.edgeColorBuffer = undefined;
        this.visibleBuffer = undefined;
        this.edgeFlagsBuffer = undefined;
        this.mainVertexArray = undefined;
        this.depthCommand = undefined;
        this.edgeCommand = undefined;
        this.fillCommand = undefined;
        this.edgeOnlyCommand = undefined;
    }

    /** 扫描当前颜色缓冲是否仍存在可见填充（仅在颜色变更后调用一次）。 */
    private hasActiveFill(): boolean {
        const data = this.colorData;
        if (!data) return false;
        for (let i = 0; i < this.cellCount; i += 1) {
            if ((data[i * 4 + 3] ?? 0) > 0) return true;
        }
        return false;
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[BeidouGrid3DPrimitive] The primitive has been destroyed.');
    }
}

// ── 辅助函数 ────────────────────────────────────────────────────────────────

/** 构造 4 个实例矩阵行属性（共用同一缓冲，按 16 字节步长交错）。 */
function createMatrixAttributes(
    matrixBuffer: unknown,
    firstIndex: number
): Array<{
    index: number;
    vertexBuffer: unknown;
    componentsPerAttribute: number;
    componentDatatype: ComponentDatatype;
    strideInBytes: number;
    offsetInBytes: number;
    instanceDivisor: number;
}> {
    return [0, 1, 2, 3].map((row) => ({
        index: firstIndex + row,
        vertexBuffer: matrixBuffer,
        componentsPerAttribute: 4,
        componentDatatype: ComponentDatatype.FLOAT,
        strideInBytes: 16 * 4,
        offsetInBytes: row * 16,
        instanceDivisor: 1
    }));
}

function createDepthRenderState(): RenderStateLike {
    return cesiumInternal.RenderState.fromCache({
        // 体素为封闭盒，内部面被自身遮挡，不会造成明显错误。
        cull: { enabled: false },
        depthTest: { enabled: true },
        // 只写深度不写颜色：遮挡背向相机的棱与面，消除透视“双线”。
        depthMask: true,
        colorMask: { red: false, green: false, blue: false, alpha: false }
    }) as unknown as RenderStateLike;
}

function createEdgeRenderState(): RenderStateLike {
    return cesiumInternal.RenderState.fromCache({
        // 边缘四边形在屏幕空间扩展后绕序不可控，关闭背面剔除；
        // 面与边同一命令：面双面渲染（半透明叠加更实），
        // 不测深度，边框永远显示且绘制在填充之上。
        cull: { enabled: false },
        depthTest: { enabled: true, func: DepthFunction.ALWAYS },
        depthMask: false,
        blending: BlendingState.ALPHA_BLEND
    }) as unknown as RenderStateLike;
}

// 边端点量化常量：共享棱/共享面的体素中心点量化后数值相同。
const EDGE_LONGITUDE_QUANTIZATION = 1e6; // 1e-6° ≈ 0.11 米
const EDGE_LATITUDE_QUANTIZATION = 5e5;  // 2e-6° ≈ 0.22 米
const EDGE_LATITUDE_OFFSET = 67108864;   // 2^26，偏移到非负域
const EDGE_ALTITUDE_OFFSET = 1048576;    // 2^20，偏移到非负域

/**
 * 计算每个实例 12 条边的可见性位图（bit i 对应 BOX_EDGES[i]，
 * 顶点着色器按 edgeIndex 逐边查询，不可见位整四边形裁剪）。
 *
 * 共享边所有权规则——保证相邻体素重合的边框恰好只画一次：
 * - 底面边：每个体素都绘制（多层堆叠时由上方体素的底面边绘制层间接缝
 *   横向分隔线，与下方体素顶面位置像素级重合、恰好一条线）；
 * - 顶面边：仅当上方无邻居时绘制（最顶层/悬空体素的顶面）；
 * - 水平共享边：由西侧/南侧体素绘制（+X/+Y 向边恒画，-X/-Y 向边仅在
 *   无西/南邻居时画）；
 * - 竖直棱：一条角棱最多被 4 个体素共享，按 (qLon, qLat) 字典序最小的
 *   体素拥有：[2,6]（东北角）恒画；[1,5]（东南角）仅在无南邻居时画；
 *   [3,7]（西北角）仅在无西、无西北邻居时画；[0,4]（西南角）仅在无西、
 *   无南、无西南邻居时画。
 */
function computeEdgeFlags(
    cells: BeidouGrid3DCell[],
    visibleData?: Float32Array,
    highlighted?: ReadonlySet<number>
): Uint16Array {
    // key: (qLon, qLat * 2097152 + altitude + offset)，qLon 为第一级键。
    // 中心点键用于水平邻域查询，底面中心键用于垂直邻域（上邻）查询。
    const centerCounts = new Map<number, Map<number, number>>();
    const bottomCenterCounts = new Map<number, Map<number, number>>();
    // 高亮体素中心键：非高亮体素据其让出与高亮体素共享的边，
    // 保证高亮体素的 12 条边全部以高亮色绘制（不双线、不混色）。
    const highlightedCenters = new Map<number, Set<number>>();

    const addKey = (
        counts: Map<number, Map<number, number>>,
        qLon: number,
        qLat: number,
        altitude: number
    ): void => {
        const combined = qLat * 2097152 + (altitude + EDGE_ALTITUDE_OFFSET);
        let inner = counts.get(qLon);
        if (!inner) {
            inner = new Map<number, number>();
            counts.set(qLon, inner);
        }
        inner.set(combined, (inner.get(combined) ?? 0) + 1);
    };

    const hasKey = (
        counts: Map<number, Map<number, number>>,
        qLon: number,
        qLat: number,
        altitude: number
    ): boolean => {
        const combined = qLat * 2097152 + (altitude + EDGE_ALTITUDE_OFFSET);
        return (counts.get(qLon)?.has(combined) ?? false);
    };

    const addHighlighted = (qLon: number, qLat: number, altitude: number): void => {
        const combined = qLat * 2097152 + (altitude + EDGE_ALTITUDE_OFFSET);
        let set = highlightedCenters.get(qLon);
        if (!set) {
            set = new Set<number>();
            highlightedCenters.set(qLon, set);
        }
        set.add(combined);
    };

    const isHighlightedAt = (longitude: number, latitude: number, altitude: number): boolean => {
        const qLon = Math.round(longitude * EDGE_LONGITUDE_QUANTIZATION);
        const qLat = Math.round(latitude * EDGE_LATITUDE_QUANTIZATION + EDGE_LATITUDE_OFFSET);
        const combined = qLat * 2097152 + (altitude + EDGE_ALTITUDE_OFFSET);
        return highlightedCenters.get(qLon)?.has(combined) ?? false;
    };

    interface CellKeys {
        qLon: number;
        qLat: number;
        qAlt: number;
    }
    const keys: CellKeys[] = new Array(cells.length);

    // 第一遍：登记所有体素中心点与底面中心（底面中心键用于上邻查询）。
    // 隐藏体素（visibleData[i] = 0）不参与邻域，其共享边所有权让给可见体素。
    for (let i = 0; i < cells.length; i += 1) {
        const cell = cells[i];
        if (!cell) continue;
        if (visibleData && (visibleData[i] ?? 1) < 0.5) continue;
        const centerLongitude = (cell.west + cell.east) / 2;
        const centerLatitude = (cell.south + cell.north) / 2;
        const qLon = Math.round(centerLongitude * EDGE_LONGITUDE_QUANTIZATION);
        const qLat = Math.round(centerLatitude * EDGE_LATITUDE_QUANTIZATION + EDGE_LATITUDE_OFFSET);
        const qAlt = Math.round((cell.bottom + cell.top) / 2);
        keys[i] = { qLon, qLat, qAlt };
        addKey(centerCounts, qLon, qLat, qAlt);
        addKey(bottomCenterCounts, qLon, qLat, Math.round(cell.bottom));
        if (highlighted?.has(i)) addHighlighted(qLon, qLat, qAlt);
    }

    // 第二遍：按所有权规则组装 12 位可见性位图。
    // 隐藏体素位图保持 0（其全部几何已被 instanceVisible 裁剪）。
    const flags = new Uint16Array(cells.length);
    for (let i = 0; i < cells.length; i += 1) {
        const cell = cells[i];
        const key = keys[i];
        if (!cell || !key) continue;
        if (visibleData && (visibleData[i] ?? 1) < 0.5) continue;
        // 高亮体素：12 条边全部绘制（线框色由逐实例 edgeColor 上高亮色）。
        if (highlighted?.has(i)) {
            flags[i] = 0b111111111111;
            continue;
        }
        const { qLon, qLat, qAlt } = key;
        const dLon = cell.east - cell.west;
        const dLat = cell.north - cell.south;
        const centerLon = (cell.west + cell.east) / 2;
        const centerLat = (cell.south + cell.north) / 2;

        const hasCenterAt = (lon: number, lat: number): boolean =>
            hasKey(
                centerCounts,
                Math.round(lon * EDGE_LONGITUDE_QUANTIZATION),
                Math.round(lat * EDGE_LATITUDE_QUANTIZATION + EDGE_LATITUDE_OFFSET),
                qAlt
            );

        const noTop = !hasKey(bottomCenterCounts, qLon, qLat, Math.round(cell.top));
        const noWest = !hasCenterAt(centerLon - dLon, centerLat);
        const noSouth = !hasCenterAt(centerLon, centerLat - dLat);
        const noSouthWest = !hasCenterAt(centerLon - dLon, centerLat - dLat);
        const noNorthWest = !hasCenterAt(centerLon - dLon, centerLat + dLat);

        let bits = 0;
        // 底面边恒画（层内共享边所有权：东/北恒画、南/西仅无层内邻居时画）。
        // 多层堆叠时层间接缝的横向分隔线即由上方体素的底面边绘制——
        // 下方体素顶面因 noTop=false 不画，两侧位置像素级重合、不双线；
        // 最底层底面边、顶层顶面边照旧各画一次。
        if (noSouth) bits |= 1 << 0;      // [0,1] 底·南
        bits |= 1 << 1;                   // [1,2] 底·东
        bits |= 1 << 2;                   // [2,3] 底·北
        if (noWest) bits |= 1 << 3;       // [3,0] 底·西
        if (noTop && noSouth) bits |= 1 << 4;         // [4,5] 顶·南
        if (noTop) bits |= 1 << 5;                    // [5,6] 顶·东
        if (noTop) bits |= 1 << 6;                    // [6,7] 顶·北
        if (noTop && noWest) bits |= 1 << 7;          // [7,4] 顶·西
        if (noWest && noSouth && noSouthWest) bits |= 1 << 8;   // [0,4] 竖·西南
        if (noSouth) bits |= 1 << 9;                  // [1,5] 竖·东南
        bits |= 1 << 10;                              // [2,6] 竖·东北（恒画）
        if (noWest && noNorthWest) bits |= 1 << 11;   // [3,7] 竖·西北

        // 让出与高亮体素共享的边：高亮体素绘制全部 12 条边（含共享边），
        // 非高亮体素清除与其共享的边，避免双线/混色（共享边只由高亮侧画）。
        const layerHeight = cell.top - cell.bottom;
        const hlBelow = isHighlightedAt(centerLon, centerLat, Math.round(cell.bottom - layerHeight / 2));
        const hlAbove = isHighlightedAt(centerLon, centerLat, Math.round(cell.top + layerHeight / 2));
        if (hlBelow) bits &= ~0b000000001111; // 底边 0~3 与下方高亮体素共享
        if (hlAbove) bits &= ~0b000011110000; // 顶边 4~7 与上方高亮体素共享
        const hlAt = (lon: number, lat: number): boolean => isHighlightedAt(lon, lat, qAlt);
        const hlEast = hlAt(centerLon + dLon, centerLat);
        const hlWest = hlAt(centerLon - dLon, centerLat);
        const hlNorth = hlAt(centerLon, centerLat + dLat);
        const hlSouth = hlAt(centerLon, centerLat - dLat);
        // 底边/顶边与同层水平邻居共享：东/北边本格恒画、西/南边按所有权——
        // 高亮邻居绘制全部 12 条边，本格须让出与之共享的底/顶边，否则共享边
        // 被非高亮侧以基底色画、高亮侧以高亮色画 → 双线/混色（颜色不一致）。
        if (hlEast) bits &= ~((1 << 1) | (1 << 5));  // 底·东、顶·东 让给东邻高亮
        if (hlWest) bits &= ~((1 << 3) | (1 << 7));  // 底·西、顶·西 让给西邻高亮
        if (hlSouth) bits &= ~((1 << 0) | (1 << 4)); // 底·南、顶·南 让给南邻高亮
        if (hlNorth) bits &= ~((1 << 2) | (1 << 6)); // 底·北、顶·北 让给北邻高亮
        // 竖直棱：与同层水平邻居共享，任一邻居高亮即让出该棱。
        if (hlWest || hlSouth || hlAt(centerLon - dLon, centerLat - dLat)) bits &= ~(1 << 8);   // 竖·西南
        if (hlEast || hlSouth || hlAt(centerLon + dLon, centerLat - dLat)) bits &= ~(1 << 9);   // 竖·东南
        if (hlEast || hlNorth || hlAt(centerLon + dLon, centerLat + dLat)) bits &= ~(1 << 10);  // 竖·东北
        if (hlWest || hlNorth || hlAt(centerLon - dLon, centerLat + dLat)) bits &= ~(1 << 11);  // 竖·西北
        flags[i] = bits;
    }
    return flags;
}
