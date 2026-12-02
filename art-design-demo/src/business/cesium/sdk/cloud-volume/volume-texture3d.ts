import * as Cesium from 'cesium';

interface SamplerLike {
    minificationFilter: number;
    magnificationFilter: number;
    wrapS: number;
    wrapT: number;
}

/** Cesium 官方类型声明隐藏了内部静态工具，运行时构建产物中均存在。 */
const CesiumRuntime = Cesium as unknown as {
    PixelFormat: typeof Cesium.PixelFormat & {
        toInternalFormat(
            pixelFormat: number,
            pixelDatatype: number,
            context: unknown
        ): number;
        componentsLength(pixelFormat: number): number;
    };
    PixelDatatype: typeof Cesium.PixelDatatype & {
        toWebGLConstant(pixelDatatype: number, context: unknown): number;
        sizeInBytes(pixelDatatype: number): number;
    };
    Sampler: new () => SamplerLike;
};

export interface CloudVolumeTextureSource {
    width: number;
    height: number;
    depth: number;
    arrayBufferView: Uint8Array;
    /**
     * 上传前的数据平滑强度，0~4：
     *  0 = 不平滑；1 = 仅垂直平滑；2 = 垂直 + 轻量水平平滑（默认）；
     *  3 = 更强平滑；4 = 最细腻（更糊）。用于消除逐层数据不连续的颗粒/层片感。
     */
    smoothing?: number;
    /**
     * 是否做“垂直缝隙填充”：把高度方向上“只有个别层有云、上下有空档”的孤立
     * 云斑连成连续柱体（半径 2 的形态学膨胀 + 轻平滑）。
     * 开启后即使把体盒高度拉得很大，也不会出现“一层一层/一圈一圈”的横条纹。
     * 默认 false；代价是垂直方向会更“实”、细节略减。
     */
    fillGaps?: boolean;
}

/**
 * 沿指定轴对体数据做一维卷积（边缘按 clamp 处理），返回新数组。
 * src 布局：按层（depth）-> 行（height）-> 列（width）顺序拼接。
 */
function blurAlongAxis(
    src: Uint8Array,
    width: number,
    height: number,
    depth: number,
    axis: 0 | 1 | 2,
    kernel: readonly number[]
): Uint8Array {
    const total = width * height * depth;
    const out = new Uint8Array(total);
    const half = (kernel.length - 1) / 2;
    const span = width * height;
    for (let z = 0; z < depth; z++) {
        const zBase = z * span;
        for (let y = 0; y < height; y++) {
            const yBase = zBase + y * width;
            for (let x = 0; x < width; x++) {
                const index = yBase + x;
                let sum = 0;
                for (let k = 0; k < kernel.length; k++) {
                    const offset = k - half;
                    let nz = z;
                    let ny = y;
                    let nx = x;
                    if (axis === 0) {
                        nx = Math.max(0, Math.min(width - 1, x + offset));
                    } else if (axis === 1) {
                        ny = Math.max(0, Math.min(height - 1, y + offset));
                    } else {
                        nz = Math.max(0, Math.min(depth - 1, z + offset));
                    }
                    const weight = kernel[k] ?? 0;
                    const sampleIndex = nz * span + ny * width + nx;
                    sum += weight * (src[sampleIndex] ?? 0);
                }
                out[index] = sum < 0 ? 0 : sum > 255 ? 255 : Math.round(sum);
            }
        }
    }
    return out;
}

/** 按平滑档位对体数据做垂直/水平卷积，得到更柔和连贯的云体。 */
function smoothVolumeData(
    src: Uint8Array,
    width: number,
    height: number,
    depth: number,
    smoothing: number
): Uint8Array {
    let out = src;
    if (smoothing >= 1) {
        // 垂直 3 层高斯：把“逐层随机云斑”在高度方向连起来。
        out = blurAlongAxis(out, width, height, depth, 2, [0.25, 0.5, 0.25]);
    }
    if (smoothing >= 2) {
        // 轻量水平 3×3：柔化粗格点的块状颗粒感。
        out = blurAlongAxis(out, width, height, depth, 0, [0.25, 0.5, 0.25]);
        out = blurAlongAxis(out, width, height, depth, 1, [0.25, 0.5, 0.25]);
    }
    if (smoothing >= 3) {
        // 更强：垂直 5 层 + 水平 5×5，接近柔和“体积云”。
        out = blurAlongAxis(out, width, height, depth, 2, [0.1, 0.2, 0.4, 0.2, 0.1]);
        out = blurAlongAxis(out, width, height, depth, 0, [0.05, 0.25, 0.4, 0.25, 0.05]);
        out = blurAlongAxis(out, width, height, depth, 1, [0.05, 0.25, 0.4, 0.25, 0.05]);
    }
    if (smoothing >= 4) {
        // 最细腻档：在 3 档基础上再对水平做一轮 5×5、垂直做 7 层平滑，
        // 用于数据格点较粗时进一步抹平“颗粒/一圈圈”的层纹（会损失细节）。
        out = blurAlongAxis(out, width, height, depth, 2, [0.05, 0.1, 0.2, 0.3, 0.2, 0.1, 0.05]);
        out = blurAlongAxis(out, width, height, depth, 0, [0.05, 0.2, 0.5, 0.2, 0.05]);
        out = blurAlongAxis(out, width, height, depth, 1, [0.05, 0.2, 0.5, 0.2, 0.05]);
    }
    return out;
}

/**
 * 垂直缝隙填充：对每个竖直柱状单元，取以当前层为中心、半径 RADIUS 范围内
 * 的最大值（形态学膨胀），把“个别层有云、上下层为空”的孤立云斑连成连续柱体。
 * 随后对填充结果做一次轻垂直平滑，避免填充边界太硬。
 */
function fillVerticalGaps(
    src: Uint8Array,
    width: number,
    height: number,
    depth: number
): Uint8Array {
    const RADIUS = 2;
    const span = width * height;
    const out = new Uint8Array(src.length);
    for (let z = 0; z < depth; z++) {
        const zBase = z * span;
        for (let y = 0; y < height; y++) {
            const yBase = zBase + y * width;
            for (let x = 0; x < width; x++) {
                const index = yBase + x;
                let max = 0;
                for (let k = -RADIUS; k <= RADIUS; k++) {
                    const nz = Math.max(0, Math.min(depth - 1, z + k));
                    const v = src[nz * span + y * width + x] ?? 0;
                    if (v > max) max = v;
                }
                out[index] = max;
            }
        }
    }
    return blurAlongAxis(out, width, height, depth, 2, [0.25, 0.5, 0.25]);
}

/**
 * 云量体纹理。
 *
 * 说明：Cesium 1.124 的 ShaderProgram 不识别 WebGL2 的 sampler3D uniform，
 * 因此这里不建 WebGL2 3D 纹理，而是把 depth 层按行切进一张二维 ALPHA 图集
 * （每行放 maxTextureWidth / width 层），shader 采样时按 p.z 反算所在层并
 * 做相邻层线性插值。这样同时兼容 Cesium 1.95/1.124 与 WebGL1/WebGL2。
 */
export class CloudVolumeTexture3D {
    private _id = Cesium.createGuid();
    private _context: unknown;
    private _texture: WebGLTexture;
    private _textureTarget: number;
    private _internalFormat: number;
    private _textureFilterAnisotropic: unknown;
    private _pixelFormat: number;
    private _pixelDatatype: number;
    private _width: number;
    private _height: number;
    private _depth: number;
    private _atlasWidth: number;
    private _atlasHeight: number;
    private _depthPerRow: number;
    private _sizeInBytes: number;
    private _hasMipmap = false;
    private _preMultiplyAlpha = false;
    private _flipY = false;
    private _initialized = true;
    private _dimensions: Cesium.Cartesian3;
    private _sampler?: SamplerLike;
    private _destroyed = false;

    constructor(context: unknown, source: CloudVolumeTextureSource) {
        const gl = (context as { _gl: WebGLRenderingContext })._gl;
        if (!gl || typeof gl.texImage2D !== 'function') {
            throw new Error('[CloudVolumeTexture3D] 当前环境不支持 WebGL 纹理');
        }

        const { width, height, depth, arrayBufferView } = source;
        if (width <= 0 || height <= 0 || depth <= 0) {
            throw new Error('[CloudVolumeTexture3D] width/height/depth 必须为正数');
        }
        if (arrayBufferView.length !== width * height * depth) {
            throw new Error(
                `[CloudVolumeTexture3D] 数据长度 ${arrayBufferView.length} 与 ${width}×${height}×${depth} 不一致`
            );
        }

        const maxTextureSize = Math.max(
            1,
            Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096
        );
        const depthPerRow = Math.max(1, Math.floor(maxTextureSize / width));
        const rows = Math.ceil(depth / depthPerRow);
        const atlasWidth = width * depthPerRow;
        const atlasHeight = height * rows;
        if (atlasHeight > maxTextureSize) {
            throw new Error(
                `[CloudVolumeTexture3D] 图集高度 ${atlasHeight} 超过 GPU 上限 ${maxTextureSize}`
            );
        }

        // 可选数据预处理：平滑 + 垂直缝隙填充，再排布图集。
        let data = arrayBufferView;
        const smoothing = source.smoothing ?? 2;
        if (smoothing > 0) {
            data = smoothVolumeData(arrayBufferView, width, height, depth, smoothing);
        }
        if (source.fillGaps) {
            // 把“个别层有云、上下空档”的孤立云斑连成连续柱体，
            // 消除高盒拉伸下的“一层层/一圈圈”横条纹。
            data = fillVerticalGaps(data, width, height, depth);
        }

        // 原始体数据顺序：逐层、逐行。重新排布为二维图集。
        const atlas = new Uint8Array(atlasWidth * atlasHeight);
        for (let slice = 0; slice < depth; slice++) {
            const row = Math.floor(slice / depthPerRow);
            const col = slice % depthPerRow;
            const srcOffset = slice * width * height;
            const rowBlockOffset = row * height * atlasWidth;
            const colOffset = col * width;
            for (let y = 0; y < height; y++) {
                const srcRowStart = srcOffset + y * width;
                const dstRowStart = rowBlockOffset + y * atlasWidth + colOffset;
                atlas.set(data.subarray(srcRowStart, srcRowStart + width), dstRowStart);
            }
        }

        this._context = context;
        this._width = atlasWidth;
        this._height = atlasHeight;
        this._depth = depth;
        this._atlasWidth = atlasWidth;
        this._atlasHeight = atlasHeight;
        this._depthPerRow = depthPerRow;
        this._pixelFormat = CesiumRuntime.PixelFormat.ALPHA;
        this._pixelDatatype = CesiumRuntime.PixelDatatype.UNSIGNED_BYTE;
        this._textureFilterAnisotropic = (
            context as { _textureFilterAnisotropic?: unknown }
        )._textureFilterAnisotropic;
        this._dimensions = new Cesium.Cartesian3(width, height, depth);
        this._internalFormat = CesiumRuntime.PixelFormat.toInternalFormat(
            this._pixelFormat,
            this._pixelDatatype,
            context
        );
        this._sizeInBytes = atlas.length;

        this._textureTarget = gl.TEXTURE_2D;
        this._texture = gl.createTexture() as WebGLTexture;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(this._textureTarget, this._texture);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        gl.texImage2D(
            this._textureTarget,
            0,
            this._internalFormat,
            atlasWidth,
            atlasHeight,
            0,
            this._pixelFormat,
            CesiumRuntime.PixelDatatype.toWebGLConstant(this._pixelDatatype, context),
            atlas
        );
        gl.texParameteri(this._textureTarget, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(this._textureTarget, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(this._textureTarget, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(this._textureTarget, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindTexture(this._textureTarget, null);
        this.sampler = new CesiumRuntime.Sampler();
    }

    get id(): string {
        return this._id;
    }

    /** 单层网格列数。 */
    get width(): number {
        return this._atlasWidth / this._depthPerRow;
    }

    /** 单层网格行数。 */
    get height(): number {
        return this._atlasHeight / Math.ceil(this._depth / this._depthPerRow);
    }

    /** 垂直层数。 */
    get depth(): number {
        return this._depth;
    }

    get atlasWidth(): number {
        return this._atlasWidth;
    }

    get atlasHeight(): number {
        return this._atlasHeight;
    }

    /** Cesium UniformSampler 绑定时读取的内部目标类型。 */
    get _target(): number {
        return this._textureTarget;
    }

    /** 图集每一行容纳的层数。 */
    get depthPerRow(): number {
        return this._depthPerRow;
    }

    get dimensions(): Cesium.Cartesian3 {
        return this._dimensions;
    }

    get sizeInBytes(): number {
        return this._sizeInBytes;
    }

    get sampler(): SamplerLike | undefined {
        return this._sampler;
    }

    set sampler(sampler: SamplerLike) {
        this._sampler = sampler;
        const gl = (this._context as { _gl: WebGLRenderingContext })._gl;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(this._textureTarget, this._texture);
        gl.texParameteri(
            this._textureTarget,
            gl.TEXTURE_MIN_FILTER,
            sampler.minificationFilter
        );
        gl.texParameteri(
            this._textureTarget,
            gl.TEXTURE_MAG_FILTER,
            sampler.magnificationFilter
        );
        gl.texParameteri(this._textureTarget, gl.TEXTURE_WRAP_S, sampler.wrapS);
        gl.texParameteri(this._textureTarget, gl.TEXTURE_WRAP_T, sampler.wrapT);
        gl.bindTexture(this._textureTarget, null);
    }

    isDestroyed(): boolean {
        return this._destroyed;
    }

    destroy(): void {
        if (this._destroyed) return;
        const gl = (this._context as { _gl: WebGLRenderingContext })._gl;
        gl.deleteTexture(this._texture);
        this._destroyed = true;
    }
}
