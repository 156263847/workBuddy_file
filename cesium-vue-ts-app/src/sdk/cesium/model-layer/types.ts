import type { Color, ColorBlendMode, Model, ShadowMode, Matrix4 } from 'cesium';

/** 经纬度位置，单位为度、米。 */
export type ModelPosition = readonly [longitude: number, latitude: number, height: number];
/** 模型朝向，单位为度。 */
export type ModelOrientation = readonly [heading: number, pitch: number, roll: number];

export interface ModelTransform {
    position: ModelPosition;
    orientation?: ModelOrientation;
    /** XYZ 非均匀缩放；默认 [1, 1, 1]。 */
    scale?: readonly [x: number, y: number, z: number];
}

export interface ModelInstanceOptions extends ModelTransform {
    id?: string;
    /** 传给 Cesium pick 的业务数据。 */
    userData?: unknown;
    show?: boolean;
    color?: Color | string;
    colorBlendMode?: ColorBlendMode;
    colorBlendAmount?: number;
    minimumPixelSize?: number;
    maximumScale?: number;
    shadows?: ShadowMode;
}

export interface ModelLayerOptions {
    url?: string;
    defaults?: Omit<ModelInstanceOptions, 'id' | 'position'>;
    /** 批量加载时同时解析/上传的模型数量，默认 4。 */
    maxConcurrentLoads?: number;
    allowPicking?: boolean;
    incrementallyLoadTextures?: boolean;
}

export interface AddModelInput extends ModelInstanceOptions {
    url?: string;
}

export type UpdateModelInput = Partial<ModelTransform> &
    Pick<ModelInstanceOptions, 'show' | 'color' | 'colorBlendMode' | 'colorBlendAmount' | 'minimumPixelSize' | 'maximumScale' | 'shadows'>;

export interface ModelInstance {
    readonly id: string;
    readonly url: string;
    readonly model: Model;
    readonly userData: unknown;
    getOptions(): ModelInstanceOptions;
    update(input: UpdateModelInput): void;
    destroy(): void;
}

export interface ModelLayerEvent {
    type: 'ready' | 'error' | 'removed';
    instance?: ModelInstance;
    error?: unknown;
}

export type ModelLayerEventListener = (event: ModelLayerEvent) => void;
export type ModelMatrix = Matrix4;

