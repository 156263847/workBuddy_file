import {
    BlendingState,
    BoundingSphere,
    BoxGeometry,
    Cartesian2,
    Cartesian3,
    Cartesian4,
    Cartographic,
    GeometryPipeline,
    Matrix4,
    Rectangle,
    Transforms,
    VertexFormat
} from 'cesium';
import type {
    CloudVolumeBounds,
    CloudVolumeColorStop,
    CloudVolumeGeoCut,
    CloudVolumePrimitiveOptions
} from './types';
import { CloudVolumeTexture3D } from './volume-texture3d';
import {
    cesiumInternal,
    type DrawCommandLike,
    type FrameStateLike,
    type RenderStateLike,
    type ShaderProgramLike,
    type VertexArrayLike
} from './cesium-internal';

/** 云体默认色带：纯白 + 随云量递增的不透明度（云心白亮、边缘渐隐）。 */
export const DEFAULT_CLOUD_COLOR_STOPS: readonly CloudVolumeColorStop[] = Object.freeze([
    { value: 0, color: [255, 255, 255, 0.0] as const },
    { value: 1, color: [255, 255, 255, 0.02] as const },
    { value: 2, color: [255, 255, 255, 0.05] as const },
    { value: 3, color: [255, 255, 255, 0.09] as const },
    { value: 4, color: [255, 255, 255, 0.13] as const },
    { value: 5, color: [255, 255, 255, 0.17] as const },
    { value: 6, color: [255, 255, 255, 0.21] as const },
    { value: 7, color: [255, 255, 255, 0.26] as const },
    { value: 8, color: [255, 255, 255, 0.32] as const },
    { value: 9, color: [255, 255, 255, 0.4] as const },
    { value: 10, color: [255, 255, 255, 0.5] as const }
]);

function buildVertexShader(glsl300: boolean): string {
    const prefix = glsl300
        ? `in vec3 position;
in vec2 st;
out vec3 vOrigin;
out vec3 vDirection;
`
        : `attribute vec3 position;
attribute vec2 st;
varying vec3 vOrigin;
varying vec3 vDirection;
`;
    return `${prefix}
void main() {
    vOrigin = czm_encodedCameraPositionMCHigh + czm_encodedCameraPositionMCLow;
    vDirection = position - vOrigin;
    gl_Position = czm_modelViewProjection * vec4(position, 1.0);
}
`;
}

function buildFragmentShader(glsl300: boolean): string {
    const prefix = glsl300
        ? `precision highp float;
precision highp sampler2D;
in vec3 vOrigin;
in vec3 vDirection;
`
        : `precision highp float;
precision highp sampler2D;
varying vec3 vOrigin;
varying vec3 vDirection;
`;
    const sample = glsl300 ? 'texture' : 'texture2D';
    const output = glsl300 ? 'out_FragColor' : 'gl_FragColor';
    return `${prefix}
uniform sampler2D volumnTexture_lxs;
uniform vec2 u_atlasSize;
uniform vec3 u_volumeSize;
uniform float u_depthPerRow;
uniform float threshold;
uniform float detail;
uniform float range;
uniform float xCut;
uniform float yCut;
uniform float zCut;
uniform float u_cutUse;
uniform vec3 u_cutMin;
uniform vec3 u_cutMax;
uniform float u_lighting;
uniform vec3 u_sunDir;
uniform int colorLength;
uniform vec4 colors[11];
uniform float colorsKey[11];

vec2 hitBoxMars3D(vec3 orig, vec3 dir) {
    const vec3 box_min = vec3(-0.5);
    const vec3 box_max = vec3(0.5);
    vec3 inv_dir = 1.0 / dir;
    vec3 tmin_tmp = (box_min - orig) * inv_dir;
    vec3 tmax_tmp = (box_max - orig) * inv_dir;
    vec3 tmin = min(tmin_tmp, tmax_tmp);
    vec3 tmax = max(tmin_tmp, tmax_tmp);
    float t0 = max(tmin.x, max(tmin.y, tmin.z));
    float t1 = min(tmax.x, min(tmax.y, tmax.z));
    return vec2(t0, t1);
}

float sampleSliceMars3D(vec3 p, float slice) {
    float row = floor(slice / u_depthPerRow);
    float col = slice - row * u_depthPerRow;
    float xTexel = clamp(
        col * u_volumeSize.x + p.x * u_volumeSize.x - 0.5,
        0.0,
        u_volumeSize.x - 1.0
    );
    float yTexel = clamp(
        row * u_volumeSize.y + p.y * u_volumeSize.y - 0.5,
        0.0,
        u_volumeSize.y - 1.0
    );
    vec2 uv = (vec2(xTexel, yTexel) + 0.5) / u_atlasSize;
    return ${sample}(volumnTexture_lxs, uv).a;
}

float sampleMars3D(vec3 p) {
    float z = clamp(p.z * u_volumeSize.z, 0.0, u_volumeSize.z - 1.0);
    float z0 = floor(z);
    float frac = z - z0;
    float value0 = sampleSliceMars3D(p, z0);
    if (frac <= 0.001 || z0 >= u_volumeSize.z - 1.0) {
        return value0;
    }
    return mix(value0, sampleSliceMars3D(p, z0 + 1.0), frac);
}

vec4 getColorMars3D(float value) {
    float originalValue = value * 255.0 / 10.0;
    float mixValue = fract(originalValue);
    int index = int(originalValue);
    if (index >= 10) return colors[10];
    return mix(colors[index], colors[index + 1], mixValue);
}

vec4 alphaBlendingMars3D(vec4 color1, vec4 color2) {
    float a1 = color1.a;
    float a2 = color2.a;
    float a = 1.0 - (1.0 - a1) * (1.0 - a2);
    float R = (a1 * color1.r + (1.0 - a1) * a2 * color2.r) / a;
    float G = (a1 * color1.g + (1.0 - a1) * a2 * color2.g) / a;
    float B = (a1 * color1.b + (1.0 - a1) * a2 * color2.b) / a;
    return vec4(R, G, B, a);
}

// Interleaved Gradient Noise（蓝噪声廉价近似，Jimenez 2014）：能量在空间上
// 分布更均匀、不含明显高频颗粒，用于给 ray marching 起始点做亚步长抖动，
// 既能打散低步数下的规则分层/条纹，又不会像白噪声 hash 那样引入颗粒感。
float ditherNoise(vec2 uv) {
    vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
    return fract(magic.z * fract(uv.x * magic.x + uv.y * magic.y));
}

// 色带透明度 a0 表示“参考步长 refStep”下的透过率；按当前实际步长做光学厚度
// 归一化，使整体不透明度只由视线穿过云的厚度决定，不再随 detail/视距改变——
// 消除“越叠加越亮”的层状光晕壳。
float alphaAtStep(float a0, float delta, float refStep) {
    if (a0 <= 0.0 || delta <= 0.0 || refStep <= 0.0) return 0.0;
    return 1.0 - pow(1.0 - a0, delta / refStep);
}

// —— 光照（参照体积云教程：向光自阴影 + 前向散射 + 环境保底）——
// 光步进：从采样点沿太阳方向推进若干个“数据层厚度”，累加密度求透射率（越厚越暗）。
float lightTransmittanceMars3D(vec3 p) {
    float layer = 2.0 / u_volumeSize.z;   // 每步覆盖约 2 个数据层，保证自阴影够深
    float optical = 0.0;
    vec3 q = p;
    for (int i = 0; i < 5; i++) {
        q += u_sunDir * layer;
        if (q.x < -0.5 || q.x > 0.5 || q.y < -0.5 || q.y > 0.5 || q.z < -0.5 || q.z > 0.5) break;
        float v = sampleMars3D(q + 0.5);
        if (v > 15.0 / 255.0) optical += v * layer;
    }
    return exp(-optical * 5.0);
}

// 采样点的光照系数（>0），乘到云体颜色上实现顶亮底暗、受光侧亮的体积感。
float cloudLightingMars3D(vec3 p, vec3 rayDir) {
    float sunT = lightTransmittanceMars3D(p);
    float sunH = max(u_sunDir.z, 0.0);
    // 直接光照：受太阳高度与自阴影影响（太阳越高越亮）
    float direct = 1.6 * sunT * (0.2 + 0.8 * sunH);
    // 前向散射（HG 的廉价近似）：视线越接近逆光越亮，形成“银边”。
    float cosViewSun = max(dot(-rayDir, u_sunDir), 0.0);
    direct += 0.9 * sunT * pow(cosViewSun, 6.0);
    // 环境保底（提高基础亮度，避免受光不足时云体在暗背景上不可见）。
    return clamp(0.65 + direct, 0.0, 2.6);
}

void main() {
    vec4 color = vec4(0.0);
    vec3 rayDir = normalize(vDirection);
    vec2 bounds = hitBoxMars3D(vOrigin, rayDir);
    if (bounds.x > bounds.y) discard;
    bounds.x = max(bounds.x, 0.0);
    vec3 inc = 1.0 / abs(rayDir);
    // 采样密度：detail 表示“沿盒轴方向的采样步数”，但至少保证每个数据层
    // 采到 3 个点（39 层 -> 至少 117 步），否则层间会走样出网格/斜纹带。
    float detailEff = max(detail, u_volumeSize.z * 3.0);
    float delta = min(inc.x, min(inc.y, inc.z)) / detailEff;
    // 参考步长固定为“细节=80 的轴向步长”，作为密度标尺。这样无论实际步数
    // 被提多密，整体不透明度都不变（只更平滑），detail 滑块也不再改变亮度。
    float refStep = 1.0 / 80.0;
    // 起始采样点做“亚步长”低频抖动：幅度 0.3 个步长。
    float t0 = bounds.x + delta * (0.5 + 0.3 * (ditherNoise(gl_FragCoord.xy) - 0.5));
    if (t0 > bounds.y) t0 = bounds.y;
    vec3 p = vOrigin + t0 * rayDir;
    // —— 空区大步跳过 + 有云细步进 ——
    // 只有“真空区”才用大步跳过（粗步长 = 约一个数据层厚度，不会整层跳掉薄云）；
    // 一旦有云（值 > 云量下限）立即切回细步长，保证云不被漏采/变淡。
    // 不透明度按步长做光学厚度归一，空区大步不改变最终亮度。
    float coarseDelta = delta * 3.0;
    float cloudFloor = max(threshold, 15.0 / 255.0);
    float t = t0;
    float stepSeg = delta; // 上一段实际步长（用于密度积分，进云的首段按细步计）
    bool inCloud = false;
    while (t < bounds.y) {
        // 裁剪判定：启用经纬度/高度窗口(u_cutUse=1)时按地理窗口裁剪；
        // 否则按旧的体盒 XYZ 裁剪。
        bool insideCut = u_cutUse > 0.5
            ? (p.x >= u_cutMin.x && p.x <= u_cutMax.x &&
               p.y >= u_cutMin.y && p.y <= u_cutMax.y &&
               p.z >= u_cutMin.z && p.z <= u_cutMax.z)
            : (p.x > xCut && p.y > yCut && p.z < zCut);
        if (insideCut) {
            float value = sampleMars3D(p + 0.5);
            inCloud = value > cloudFloor;
            if (inCloud) {
                vec4 sampleColor = getColorMars3D(value);
                float densitySeg = min(stepSeg, delta);
                sampleColor.a = alphaAtStep(sampleColor.a, densitySeg, refStep);
                if (sampleColor.a > 0.0) {
                    if (u_lighting > 0.5) {
                        sampleColor.rgb *= cloudLightingMars3D(p, rayDir);
                    }
                    color = alphaBlendingMars3D(color, sampleColor);
                    if (color.a >= 0.98) break; // 已几乎不透明，提前终止
                }
            }
        } else {
            inCloud = false;
        }
        float remain = bounds.y - t;
        if (color.a >= 0.98 || remain <= 0.0) break;
        float advance = inCloud ? delta : coarseDelta;
        if (advance > remain) advance = remain;
        p += rayDir * advance;
        t += advance;
        stepSeg = advance;
    }
    if (color.a == 0.0) discard;
    ${output} = color;
}
`;
}

/**
 * 云体体渲染 Primitive（ray marching + alpha 合成）。
 *
 * 用法与 Cesium Primitive 相同：加入 viewer.scene.primitives 后，
 * Cesium 每帧调用 update()，内部懒构建 DrawCommand 并推入半透明渲染通道。
 */
export class CloudVolumePrimitive {
    private readonly texture3D: CloudVolumeTexture3D;
    private readonly bounds: CloudVolumeBounds;
    private modelMatrix: Matrix4;
    private boundingSphere: BoundingSphere;
    private readonly volumeSize: Cartesian3;
    private readonly atlasSize: Cartesian2;
    private readonly depthPerRow: number;
    private readonly altitude: number;
    private displayHeight: number;

    threshold: number;
    detail: number;
    xCut: number;
    yCut: number;
    zCut: number;
    geoCut: CloudVolumeGeoCut | null;
    opacity: number;
    lighting: boolean;
    show: boolean;

    private _cutUse = 0;
    private readonly _cutMin = new Cartesian3(-0.5, -0.5, -0.5);
    private readonly _cutMax = new Cartesian3(0.5, 0.5, 0.5);

    private readonly baseColors: Cartesian4[];
    private readonly colors: Cartesian4[];
    private readonly colorsKey: number[];
    private readonly sunDirLocal = new Cartesian3(0.62, 0.36, 0.69);
    private readonly _invModelScratch = new Matrix4();
    private readonly _sunVecScratch = new Cartesian4();
    private drawCommand?: DrawCommandLike;
    private vertexArray?: VertexArrayLike;
    private shaderProgram?: ShaderProgramLike;
    private renderState?: RenderStateLike;
    private destroyed = false;

    constructor(options: CloudVolumePrimitiveOptions) {
        this.texture3D = options.texture3D;
        this.bounds = options.bounds;
        this.volumeSize = new Cartesian3(
            this.texture3D.width,
            this.texture3D.height,
            this.texture3D.depth
        );
        this.atlasSize = new Cartesian2(
            this.texture3D.atlasWidth,
            this.texture3D.atlasHeight
        );
        this.depthPerRow = this.texture3D.depthPerRow;
        this.threshold = options.threshold ?? 0.15;
        this.detail = options.detail ?? 80;
        this.xCut = options.xCut ?? -0.5;
        this.yCut = options.yCut ?? -0.5;
        this.zCut = options.zCut ?? 0.5;
        this.geoCut = options.geoCut ?? null;
        this.opacity = options.opacity ?? 1;
        this.lighting = options.lighting ?? false;
        this.show = true;
        this.altitude = options.altitude ?? 0;
        this.displayHeight = options.height ?? 20000;

        const stops = options.colorStops ?? DEFAULT_CLOUD_COLOR_STOPS;
        const normalized = normalizeColorStops(stops);
        this.baseColors = normalized.map(
            (stop) =>
                new Cartesian4(
                    stop[0] / 255,
                    stop[1] / 255,
                    stop[2] / 255,
                    stop[3]
                )
        );
        this.colors = this.baseColors.map((color) => Cartesian4.clone(color));
        this.applyOpacity();
        this.colorsKey = stops.map((stop) => stop.value);
        if (this.colors.length > 11) {
            throw new Error('[CloudVolumePrimitive] colorStops 最多支持 11 个断点');
        }

        const { altitude, displayHeight: height } = this;
        const { west, south, east, north } = options.bounds;

        const rectangle = Rectangle.fromDegrees(west, south, east, north);
        const rectangleCenter = Rectangle.center(rectangle);
        const northeast = Cartographic.toCartesian(Rectangle.northeast(rectangle));
        const northwest = Cartographic.toCartesian(Rectangle.northwest(rectangle));
        const southeast = Cartographic.toCartesian(Rectangle.southeast(rectangle));

        const eastWestLength = Cartesian3.distance(northeast, northwest);
        const northSouthLength = Cartesian3.distance(northeast, southeast);
        const centerHeight = altitude + height / 2;
        const center = Cartesian3.fromRadians(
            rectangleCenter.longitude,
            rectangleCenter.latitude,
            centerHeight
        );

        const radius = Math.max(eastWestLength, northSouthLength, height);
        this.boundingSphere = new BoundingSphere(center, radius);

        const enu = Transforms.eastNorthUpToFixedFrame(center);
        const scale = Matrix4.fromScale(
            new Cartesian3(eastWestLength, northSouthLength, height)
        );
        this.modelMatrix = Matrix4.multiply(enu, scale, enu);
    }

    /** 动态调整云体盒子的垂直总高度（米），不会重建纹理或 shader。 */
    setDisplayHeight(height: number): void {
        if (height <= 0) return;
        this.displayHeight = height;
        const { west, south, east, north } = this.bounds;
        const rectangle = Rectangle.fromDegrees(west, south, east, north);
        const rectangleCenter = Rectangle.center(rectangle);
        const northeast = Cartographic.toCartesian(Rectangle.northeast(rectangle));
        const northwest = Cartographic.toCartesian(Rectangle.northwest(rectangle));
        const southeast = Cartographic.toCartesian(Rectangle.southeast(rectangle));
        const eastWestLength = Cartesian3.distance(northeast, northwest);
        const northSouthLength = Cartesian3.distance(northeast, southeast);
        const centerHeight = this.altitude + height / 2;
        const center = Cartesian3.fromRadians(
            rectangleCenter.longitude,
            rectangleCenter.latitude,
            centerHeight
        );
        this.boundingSphere = new BoundingSphere(
            center,
            Math.max(eastWestLength, northSouthLength, height)
        );
        const enu = Transforms.eastNorthUpToFixedFrame(center);
        const scale = Matrix4.fromScale(
            new Cartesian3(eastWestLength, northSouthLength, height)
        );
        this.modelMatrix = Matrix4.multiply(enu, scale, enu);
    }

    /** 动态调整整体透明度系数（0~1）。 */
    setOpacity(opacity: number): void {
        this.opacity = Math.max(0, Math.min(1, opacity));
        this.applyOpacity();
    }

    update(frameState: FrameStateLike): void {
        if (this.destroyed || !this.show) return;
        if (!this.drawCommand) {
            this.createDrawCommand(frameState);
        }
        if (this.geoCut) {
            this.refreshGeoCut();
        }
        if (this.lighting) {
            this.refreshSunDirection(frameState);
        }
        frameState.commandList.push(this.drawCommand);
    }

    /** 设置经纬度/高度裁剪窗口；传 null 取消，回到体盒 XYZ 裁剪。 */
    setGeoCut(cut: CloudVolumeGeoCut | null): void {
        this.geoCut = cut;
        this.refreshGeoCut();
    }

    /** 把经纬度/高度窗口换算为体盒本地坐标下的裁剪区间（供 shader 使用）。 */
    private refreshGeoCut(): void {
        const cut = this.geoCut;
        if (!cut) {
            this._cutUse = 0;
            return;
        }
        const { west, south, east, north } = this.bounds;
        const rectangle = Rectangle.fromDegrees(west, south, east, north);
        const rectCenter = Rectangle.center(rectangle);
        const centerLonDeg = (rectCenter.longitude * 180) / Math.PI;
        const centerLatDeg = (rectCenter.latitude * 180) / Math.PI;
        const northeast = Cartographic.toCartesian(Rectangle.northeast(rectangle));
        const northwest = Cartographic.toCartesian(Rectangle.northwest(rectangle));
        const southeast = Cartographic.toCartesian(Rectangle.southeast(rectangle));
        const eastWestLength = Cartesian3.distance(northeast, northwest);
        const northSouthLength = Cartesian3.distance(northeast, southeast);
        const centerHeight = this.altitude + this.displayHeight / 2;
        const mLon = 111320 * Math.cos((centerLatDeg * Math.PI) / 180);
        const mLat = 111132;
        const clampFrac = (v: number) => Math.max(-0.5, Math.min(0.5, v));
        const xMin = clampFrac(((cut.west - centerLonDeg) * mLon) / eastWestLength);
        const xMax = clampFrac(((cut.east - centerLonDeg) * mLon) / eastWestLength);
        const yMin = clampFrac(((cut.south - centerLatDeg) * mLat) / northSouthLength);
        const yMax = clampFrac(((cut.north - centerLatDeg) * mLat) / northSouthLength);
        const hMin = cut.heightMin ?? this.altitude;
        const hMax = cut.heightMax ?? this.altitude + this.displayHeight;
        const zMin = clampFrac((hMin - centerHeight) / this.displayHeight);
        const zMax = clampFrac((hMax - centerHeight) / this.displayHeight);
        this._cutMin.x = Math.min(xMin, xMax);
        this._cutMax.x = Math.max(xMin, xMax);
        this._cutMin.y = Math.min(yMin, yMax);
        this._cutMax.y = Math.max(yMin, yMax);
        this._cutMin.z = Math.min(zMin, zMax);
        this._cutMax.z = Math.max(zMin, zMax);
        this._cutUse = 1;
    }

    /** 开启光照时，把世界空间太阳方向换算成本地(体盒 attribute)空间，供 shader 使用。 */
    private refreshSunDirection(frameState: FrameStateLike): void {
        try {
            const uniformState = (frameState.context as unknown as {
                uniformState?: { sunDirectionWC?: Cartesian3 };
            }).uniformState;
            const sunWC = uniformState?.sunDirectionWC;
            const sx = sunWC && isFinite(sunWC.x) ? sunWC.x : 0.62;
            const sy = sunWC && isFinite(sunWC.y) ? sunWC.y : 0.36;
            const sz = sunWC && isFinite(sunWC.z) ? sunWC.z : 0.69;
            const invModel = Matrix4.inverse(this.modelMatrix, this._invModelScratch);
            const local = Matrix4.multiplyByVector(
                invModel,
                new Cartesian4(sx, sy, sz, 0.0),
                this._sunVecScratch
            );
            Cartesian3.normalize(
                new Cartesian3(local.x, local.y, local.z),
                this.sunDirLocal
            );
        } catch {
            // 兜底：保持构造时的默认太阳方向，不阻断渲染。
            Cartesian3.normalize(
                new Cartesian3(0.62, 0.36, 0.69),
                this.sunDirLocal
            );
        }
    }

    isDestroyed(): boolean {
        return this.destroyed;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.vertexArray?.destroy();
        this.shaderProgram?.destroy();
        this.vertexArray = undefined;
        this.shaderProgram = undefined;
        this.drawCommand = undefined;
        this.renderState = undefined;
        if (!this.texture3D.isDestroyed()) {
            this.texture3D.destroy();
        }
    }

    private createDrawCommand(frameState: FrameStateLike): void {
        const context = frameState.context as unknown as {
            _gl: WebGL2RenderingContext;
            webgl2?: boolean;
        };
        const webgl2 =
            Boolean(context.webgl2) ||
            (typeof WebGL2RenderingContext !== 'undefined' &&
                context._gl instanceof WebGL2RenderingContext);
        const useGLSL300 =
            webgl2 && typeof cesiumInternal.demodernizeShader === 'function';

        const geometry = BoxGeometry.createGeometry(
            BoxGeometry.fromDimensions({
                vertexFormat: VertexFormat.POSITION_AND_ST,
                dimensions: new Cartesian3(1, 1, 1)
            })
        );
        if (!geometry) {
            throw new Error('[CloudVolumePrimitive] 创建立方体几何失败');
        }
        const attributeLocations = GeometryPipeline.createAttributeLocations(geometry);
        this.vertexArray = cesiumInternal.VertexArray.fromGeometry({
            context,
            geometry,
            attributeLocations
        }) as unknown as VertexArrayLike;

        this.renderState = cesiumInternal.RenderState.fromCache({
            cull: { enabled: false },
            depthTest: { enabled: true },
            depthMask: false,
            blending: BlendingState.ALPHA_BLEND
        }) as unknown as RenderStateLike;

        this.shaderProgram = cesiumInternal.ShaderProgram.fromCache({
            context,
            vertexShaderSource: new cesiumInternal.ShaderSource({
                sources: [buildVertexShader(useGLSL300)]
            }),
            fragmentShaderSource: new cesiumInternal.ShaderSource({
                sources: [buildFragmentShader(useGLSL300)]
            }),
            attributeLocations
        }) as unknown as ShaderProgramLike;

        const that = this;
        this.drawCommand = new cesiumInternal.DrawCommand({
            boundingVolume: this.boundingSphere,
            modelMatrix: this.modelMatrix,
            pass: cesiumInternal.Pass.TRANSLUCENT,
            shaderProgram: this.shaderProgram,
            renderState: this.renderState,
            vertexArray: this.vertexArray,
            uniformMap: {
                volumnTexture_lxs: () => that.texture3D,
                u_volumeSize: () => that.volumeSize,
                u_atlasSize: () => that.atlasSize,
                u_depthPerRow: () => that.depthPerRow,
                threshold: () => that.threshold,
                detail: () => that.detail,
                range: () => 1.0,
                xCut: () => that.xCut,
                yCut: () => that.yCut,
                zCut: () => that.zCut,
                u_cutUse: () => that._cutUse,
                u_cutMin: () => that._cutMin,
                u_cutMax: () => that._cutMax,
                u_lighting: () => (that.lighting ? 1.0 : 0.0),
                u_sunDir: () => that.sunDirLocal,
                colors: () => that.colors,
                colorsKey: () => that.colorsKey,
                colorLength: () => that.colors.length
            }
        }) as unknown as DrawCommandLike;
    }

    private applyOpacity(): void {
        for (let i = 0; i < this.colors.length; i++) {
            const base = this.baseColors[i];
            const color = this.colors[i];
            if (base && color) {
                color.x = base.x;
                color.y = base.y;
                color.z = base.z;
                color.w = base.w * this.opacity;
            }
        }
    }
}

function normalizeColorStops(
    stops: readonly CloudVolumeColorStop[]
): ReadonlyArray<readonly [number, number, number, number]> {
    const result: Array<readonly [number, number, number, number]> = [];
    for (const stop of stops) {
        const [r, g, b, a] = stop.color;
        result.push([r, g, b, a]);
    }
    return result;
}
