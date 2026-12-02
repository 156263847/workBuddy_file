/** 局部 ENU 坐标（米）：用于在 CPU 侧生成闪电路径，再放到 GPU 上按视距绘制。 */
export interface BoltVec3 {
    x: number;
    y: number;
    z: number;
}

export interface BoltGenerationOptions {
    /** 起点（云底，局部 ENU，米）。 */
    start: BoltVec3;
    /** 终点（落点，局部 ENU，米）。 */
    end: BoltVec3;
    /** 主通道分段数。 */
    segments: number;
    /** 抖动强度 0~1。 */
    jitter: number;
    /** 分支递归深度。 */
    branchDepth: number;
    /** 每层的分支数量。 */
    branches: number;
    /** 随机源，便于测试时固定种子。 */
    random?: () => number;
}

/** 一条闪电路径的局部 ENU 顶点（x,y,z 连续存放，单位米）。 */
export type BoltPolyline = Float32Array;

/**
 * 顶点布局（每顶点 8 个 float）：
 * `a_start`(3) + `a_end`(3) + `a_t`(1) + `a_side`(1)。
 * 每条线段展开成 2 个三角形，顶点着色器按屏幕空间法线做恒定像素宽度的加宽。
 */
export const BOLT_VERTEX_FLOATS = 8;

const TWO_PI = Math.PI * 2;

function toVec(x: number, y: number, z: number): BoltVec3 {
    return { x, y, z };
}

function addVec(a: BoltVec3, b: BoltVec3): BoltVec3 {
    return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function subVec(a: BoltVec3, b: BoltVec3): BoltVec3 {
    return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function scaleVec(a: BoltVec3, scale: number): BoltVec3 {
    return { x: a.x * scale, y: a.y * scale, z: a.z * scale };
}

function dotVec(a: BoltVec3, b: BoltVec3): number {
    return a.x * b.x + a.y * b.y + a.z * b.z;
}

function crossVec(a: BoltVec3, b: BoltVec3): BoltVec3 {
    return {
        x: a.y * b.z - a.z * b.y,
        y: a.z * b.x - a.x * b.z,
        z: a.x * b.y - a.y * b.x
    };
}

function lengthVec(a: BoltVec3): number {
    return Math.hypot(a.x, a.y, a.z);
}

function normalizeVec(a: BoltVec3): BoltVec3 {
    const len = lengthVec(a);
    if (len < 1e-6) return toVec(0, 0, 1);
    return toVec(a.x / len, a.y / len, a.z / len);
}

function lerpVec(a: BoltVec3, b: BoltVec3, t: number): BoltVec3 {
    return toVec(
        a.x + (b.x - a.x) * t,
        a.y + (b.y - a.y) * t,
        a.z + (b.z - a.z) * t
    );
}

/** 与给定方向垂直的任意单位向量。 */
function anyPerpendicular(dir: BoltVec3): BoltVec3 {
    const reference = Math.abs(dir.z) < 0.9 ? toVec(0, 0, 1) : toVec(1, 0, 0);
    return normalizeVec(crossVec(dir, reference));
}

/** 绕单位轴旋转（Rodrigues 公式）。 */
function rotateAroundAxis(value: BoltVec3, axis: BoltVec3, angle: number): BoltVec3 {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const axisCrossValue = crossVec(axis, value);
    const axisDotValue = dotVec(axis, value);
    return toVec(
        value.x * cos + axisCrossValue.x * sin + axis.x * axisDotValue * (1 - cos),
        value.y * cos + axisCrossValue.y * sin + axis.y * axisDotValue * (1 - cos),
        value.z * cos + axisCrossValue.z * sin + axis.z * axisDotValue * (1 - cos)
    );
}

function hash1(value: number): number {
    const raw = Math.sin(value * 127.1 + 311.7) * 43758.5453;
    return raw - Math.floor(raw);
}

function valueNoise(value: number): number {
    const base = Math.floor(value);
    const frac = value - base;
    const smooth = frac * frac * (3 - 2 * frac);
    return hash1(base) * (1 - smooth) + hash1(base + 1) * smooth;
}

/** 多倍频值噪声，返回 [-1, 1]。 */
function fractalNoise(t: number, seed: number, octaves: number): number {
    let sum = 0;
    let amplitude = 1;
    let frequency = 1;
    let norm = 0;
    for (let octave = 0; octave < octaves; octave += 1) {
        const sample = valueNoise(t * frequency + seed * 13.7 + octave * 71.3) * 2 - 1;
        sum += sample * amplitude;
        norm += amplitude;
        amplitude *= 0.5;
        frequency *= 2.1;
    }
    return norm > 0 ? sum / norm : 0;
}

function readPoint(data: BoltPolyline, index: number): BoltVec3 {
    return toVec(data[index * 3] ?? 0, data[index * 3 + 1] ?? 0, data[index * 3 + 2] ?? 0);
}

/** 沿直线叠加分形噪声，生成带尖角的闪电路径；两端严格收敛到起止点。 */
function buildLine(
    start: BoltVec3,
    end: BoltVec3,
    segments: number,
    jitter: number,
    seed: number
): BoltPolyline {
    const direction = normalizeVec(subVec(end, start));
    const total = lengthVec(subVec(end, start));
    const axisU = anyPerpendicular(direction);
    const axisV = normalizeVec(crossVec(direction, axisU));
    const amplitude = Math.max(1.5, total * jitter * 0.18);
    const points = new Float32Array((segments + 1) * 3);

    for (let index = 0; index <= segments; index += 1) {
        const t = index / segments;
        const taper = Math.sin(Math.PI * t);
        const offsetU = fractalNoise(t * 4.5, seed, 4) * amplitude * taper;
        const offsetV = fractalNoise(t * 4.5, seed + 37.1, 3) * amplitude * 0.55 * taper;
        const base = lerpVec(start, end, t);
        points[index * 3] = base.x + axisU.x * offsetU + axisV.x * offsetV;
        points[index * 3 + 1] = base.y + axisU.y * offsetU + axisV.y * offsetV;
        points[index * 3 + 2] = base.z + axisU.z * offsetU + axisV.z * offsetV;
    }
    return points;
}

/** 从主通道上随机取点长出分支，并按 depth 递归生成次级分叉。 */
function growBranches(
    source: BoltPolyline,
    sourceLength: number,
    depth: number,
    jitter: number,
    branches: number,
    random: () => number,
    out: BoltPolyline[]
): void {
    if (depth <= 0 || branches <= 0 || sourceLength < 4) return;
    const count = source.length / 3;
    if (count < 3) return;

    for (let index = 0; index < branches; index += 1) {
        const t = 0.12 + random() * 0.68;
        const pointIndex = Math.min(count - 2, Math.max(1, Math.round(t * (count - 1))));
        const from = readPoint(source, pointIndex);
        const to = readPoint(source, pointIndex + 1);
        const tangent = normalizeVec(subVec(to, from));
        const side = rotateAroundAxis(anyPerpendicular(tangent), tangent, random() * TWO_PI);
        const direction = normalizeVec(addVec(tangent, scaleVec(side, 0.55 + random() * 0.75)));

        const remaining = 1 - pointIndex / (count - 1);
        const branchLength = sourceLength * remaining * (0.3 + random() * 0.35);
        if (branchLength < 4) continue;

        const branchEnd = addVec(from, scaleVec(direction, branchLength));
        const branchSegments = Math.max(6, Math.round((count - 1) * 0.45));
        const branch = buildLine(from, branchEnd, branchSegments, Math.min(1, jitter * 1.15), random() * 997);
        out.push(branch);
        growBranches(branch, branchLength, depth - 1, jitter, 1, random, out);
    }
}

/** 生成一次雷击的全部路径（主通道 + 分支），均为局部 ENU 坐标。 */
export function generateBoltPolylines(options: BoltGenerationOptions): BoltPolyline[] {
    const random = options.random ?? Math.random;
    const segments = Math.max(4, Math.floor(options.segments));
    const jitter = Math.max(0, options.jitter);
    const total = lengthVec(subVec(options.end, options.start));
    const seed = random() * 997;

    const main = buildLine(options.start, options.end, segments, jitter, seed);
    const polylines: BoltPolyline[] = [main];
    growBranches(
        main,
        total,
        Math.max(0, Math.floor(options.branchDepth)),
        jitter,
        Math.max(0, Math.floor(options.branches)),
        random,
        polylines
    );
    return polylines;
}

/** 把折线转成「线段 → 两个三角形」的顶点数据，供顶点着色器做屏幕空间加宽。 */
export function buildBoltVertexData(polylines: BoltPolyline[]): Float32Array {
    let segmentCount = 0;
    for (const polyline of polylines) {
        segmentCount += Math.max(0, polyline.length / 3 - 1);
    }
    if (segmentCount === 0) return new Float32Array(0);

    const data = new Float32Array(segmentCount * 6 * BOLT_VERTEX_FLOATS);
    let offset = 0;

    const push = (
        start: BoltVec3,
        end: BoltVec3,
        t: number,
        side: number
    ): void => {
        data[offset] = start.x;
        data[offset + 1] = start.y;
        data[offset + 2] = start.z;
        data[offset + 3] = end.x;
        data[offset + 4] = end.y;
        data[offset + 5] = end.z;
        data[offset + 6] = t;
        data[offset + 7] = side;
        offset += BOLT_VERTEX_FLOATS;
    };

    for (const polyline of polylines) {
        const count = polyline.length / 3;
        for (let index = 0; index < count - 1; index += 1) {
            const start = readPoint(polyline, index);
            const end = readPoint(polyline, index + 1);
            push(start, end, 0, -1);
            push(start, end, 1, -1);
            push(start, end, 1, 1);
            push(start, end, 0, -1);
            push(start, end, 1, 1);
            push(start, end, 0, 1);
        }
    }
    return data;
}
