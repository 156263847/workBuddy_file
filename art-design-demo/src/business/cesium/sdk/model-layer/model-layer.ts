import {
    Cartesian3,
    Color,
    ColorBlendMode,
    Ellipsoid,
    HeadingPitchRoll,
    Math as CesiumMath,
    Matrix4,
    Model,
    Resource,
    ShadowMode,
    Transforms
} from 'cesium';
import type { PrimitiveCollection, Scene } from 'cesium';
import type {
    AddModelInput,
    ModelInstance,
    ModelInstanceOptions,
    ModelLayerEvent,
    ModelLayerEventListener,
    ModelLayerOptions,
    ModelOrientation,
    ModelPosition,
    UpdateModelInput
} from './types';

type ModelLoadOptions = Parameters<typeof Model.fromGltfAsync>[0] & {
    /** Cesium 1.106+ runtime accepts binary glTF through this field. */
    gltf?: Uint8Array;
};

const DEFAULT_POSITION: ModelPosition = [0, 0, 0];
const DEFAULT_ORIENTATION: ModelOrientation = [0, 0, 0];
const DEFAULT_CONCURRENT_LOADS = 4;

/** 同一 URL 的并发请求共享一个 Promise，保证只下载一次。 */
const binaryResourceCache = new Map<string, Promise<Uint8Array>>();

function getColor(color: Color | string | undefined): Color | undefined {
    if (color === undefined) return undefined;
    return typeof color === 'string' ? Color.fromCssColorString(color) : Color.clone(color);
}

function normalizePosition(position: ModelPosition | undefined): ModelPosition {
    return position ?? DEFAULT_POSITION;
}

function normalizeOrientation(orientation: ModelOrientation | undefined): ModelOrientation {
    return orientation ?? DEFAULT_ORIENTATION;
}

function normalizeScale(scale: readonly [number, number, number] | undefined): readonly [number, number, number] {
    return scale ?? [1, 1, 1];
}

function buildModelMatrix(
    position: ModelPosition,
    orientation: ModelOrientation,
    scale: readonly [number, number, number]
): Matrix4 {
    const origin = Cartesian3.fromDegrees(position[0], position[1], position[2]);
    const hpr = new HeadingPitchRoll(
        CesiumMath.toRadians(orientation[0]),
        CesiumMath.toRadians(orientation[1]),
        CesiumMath.toRadians(orientation[2])
    );
    const matrix = Transforms.headingPitchRollToFixedFrame(origin, hpr, Ellipsoid.WGS84);
    return Matrix4.multiplyByScale(matrix, new Cartesian3(scale[0], scale[1], scale[2]), new Matrix4());
}

function isBinaryModelUrl(url: string): boolean {
    const pathname = (url.split(/[?#]/, 1)[0] ?? url).toLowerCase();
    return pathname.endsWith('.glb') || pathname.startsWith('data:model/gltf-binary');
}

async function loadBinaryResource(url: string): Promise<Uint8Array> {
    let cached = binaryResourceCache.get(url);
    if (!cached) {
        cached = Promise.resolve(Resource.fetchArrayBuffer({ url })).then((buffer) => {
            if (!buffer) throw new Error(`模型资源请求被 Cesium 限流：${url}`);
            return new Uint8Array(buffer);
        });
        binaryResourceCache.set(url, cached);
    }
    return cached;
}

class ModelInstanceImpl implements ModelInstance {
    private options: ModelInstanceOptions;
    private destroyed = false;

    constructor(
        private readonly layer: ModelLayer,
        readonly id: string,
        readonly url: string,
        readonly model: Model,
        options: ModelInstanceOptions
    ) {
        this.options = {
            ...options,
            position: [...options.position] as ModelPosition,
            orientation: [...normalizeOrientation(options.orientation)] as ModelOrientation,
            scale: [...normalizeScale(options.scale)] as [number, number, number]
        };
    }

    get userData(): unknown {
        return this.options.userData;
    }

    getOptions(): ModelInstanceOptions {
        return {
            ...this.options,
            position: [...this.options.position] as ModelPosition,
            orientation: [...normalizeOrientation(this.options.orientation)] as ModelOrientation,
            scale: [...normalizeScale(this.options.scale)] as [number, number, number]
        };
    }

    update(input: UpdateModelInput): void {
        if (this.destroyed) return;
        const next = { ...this.options, ...input };
        if (input.position || input.orientation || input.scale) {
            this.model.modelMatrix = buildModelMatrix(
                normalizePosition(next.position),
                normalizeOrientation(next.orientation),
                normalizeScale(next.scale)
            );
        }
        if (input.show !== undefined) this.model.show = input.show;
        if (input.color !== undefined) {
            const color = getColor(input.color);
            if (color) this.model.color = color;
        }
        if (input.colorBlendMode !== undefined) this.model.colorBlendMode = input.colorBlendMode;
        if (input.colorBlendAmount !== undefined) this.model.colorBlendAmount = input.colorBlendAmount;
        if (input.minimumPixelSize !== undefined) this.model.minimumPixelSize = input.minimumPixelSize;
        if (input.maximumScale !== undefined) this.model.maximumScale = input.maximumScale;
        if (input.shadows !== undefined) this.model.shadows = input.shadows;
        this.options = next;
        this.layer.requestRender();
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.layer.remove(this.id);
    }
}

/**
 * Cesium glTF/GLB 模型图层。二进制 URL 通过模块级缓存复用，
 * 批量加载默认限并发，避免同时创建过多 WebGL 资源。
 */
export class ModelLayer {
    private readonly primitiveCollection: PrimitiveCollection;
    private readonly instances = new Map<string, ModelInstanceImpl>();
    private readonly listeners = new Set<ModelLayerEventListener>();
    private readonly defaults: ModelLayerOptions['defaults'];
    private readonly maxConcurrentLoads: number;
    private readonly allowPicking: boolean;
    private readonly incrementallyLoadTextures: boolean;
    private readonly defaultUrl?: string;
    private nextId = 0;
    private destroyed = false;

    constructor(private readonly scene: Scene, options: ModelLayerOptions = {}) {
        this.primitiveCollection = scene.primitives;
        this.defaults = options.defaults;
        this.maxConcurrentLoads = Math.max(1, Math.floor(options.maxConcurrentLoads ?? DEFAULT_CONCURRENT_LOADS));
        this.allowPicking = options.allowPicking ?? true;
        this.incrementallyLoadTextures = options.incrementallyLoadTextures ?? true;
        this.defaultUrl = options.url;
    }

    static clearResourceCache(): void {
        binaryResourceCache.clear();
    }

    get size(): number {
        return this.instances.size;
    }

    get(id: string): ModelInstance | undefined {
        return this.instances.get(id);
    }

    values(): readonly ModelInstance[] {
        return Array.from(this.instances.values());
    }

    on(listener: ModelLayerEventListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    async add(input: AddModelInput): Promise<ModelInstance> {
        this.assertAlive();
        const url = input.url ?? this.defaultUrl;
        if (!url) throw new Error('ModelLayer.add 需要传入 url，或在图层 options.url 中设置默认地址。');
        const options = this.resolveOptions(input);
        const model = await this.createModel(url, options);
        if (this.destroyed) {
            model.destroy();
            throw new Error('ModelLayer 已销毁，无法继续添加模型。');
        }
        const id = input.id ?? `model-${++this.nextId}`;
        if (this.instances.has(id)) {
            model.destroy();
            throw new Error(`模型实例 id 已存在：${id}`);
        }
        const instance = new ModelInstanceImpl(this, id, url, model, options);
        this.instances.set(id, instance);
        this.primitiveCollection.add(model);
        this.emit({ type: 'ready', instance });
        this.requestRender();
        return instance;
    }

    async addBatch(inputs: readonly AddModelInput[]): Promise<ModelInstance[]> {
        const results = new Array<ModelInstance>(inputs.length);
        let cursor = 0;
        const worker = async (): Promise<void> => {
            while (cursor < inputs.length) {
                const index = cursor++;
                const input = inputs[index];
                if (!input) return;
                results[index] = await this.add(input);
            }
        };
        await Promise.all(Array.from({ length: Math.min(this.maxConcurrentLoads, inputs.length) }, worker));
        return results.filter((instance): instance is ModelInstance => instance !== undefined);
    }

    update(id: string, input: UpdateModelInput): void {
        this.instances.get(id)?.update(input);
    }

    remove(id: string): boolean {
        const instance = this.instances.get(id);
        if (!instance) return false;
        this.instances.delete(id);
        this.primitiveCollection.remove(instance.model);
        if (!instance.model.isDestroyed()) instance.model.destroy();
        this.emit({ type: 'removed', instance });
        this.requestRender();
        return true;
    }

    clear(): void {
        for (const id of Array.from(this.instances.keys())) this.remove(id);
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.clear();
        this.listeners.clear();
    }

    requestRender(): void {
        this.scene.requestRender();
    }

    private resolveOptions(input: AddModelInput): ModelInstanceOptions {
        const merged = { ...this.defaults, ...input };
        return {
            ...merged,
            position: normalizePosition(input.position),
            orientation: normalizeOrientation(input.orientation),
            scale: normalizeScale(input.scale),
            show: merged.show ?? true
        };
    }

    private async createModel(url: string, options: ModelInstanceOptions): Promise<Model> {
        const modelOptions = {
            url,
            modelMatrix: buildModelMatrix(options.position, normalizeOrientation(options.orientation), normalizeScale(options.scale)),
            show: options.show ?? true,
            id: options.userData,
            allowPicking: this.allowPicking,
            incrementallyLoadTextures: this.incrementallyLoadTextures,
            asynchronous: true,
            color: getColor(options.color),
            colorBlendMode: options.colorBlendMode ?? ColorBlendMode.HIGHLIGHT,
            colorBlendAmount: options.colorBlendAmount,
            minimumPixelSize: options.minimumPixelSize,
            maximumScale: options.maximumScale,
            shadows: options.shadows ?? ShadowMode.ENABLED
        } as ModelLoadOptions;
        if (isBinaryModelUrl(url)) {
            modelOptions.gltf = await loadBinaryResource(url);
            delete (modelOptions as { url?: string }).url;
            modelOptions.basePath = url.slice(0, url.lastIndexOf('/') + 1);
        }
        return Model.fromGltfAsync(modelOptions);
    }

    private emit(event: ModelLayerEvent): void {
        for (const listener of this.listeners) listener(event);
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('ModelLayer 已销毁。');
    }
}
