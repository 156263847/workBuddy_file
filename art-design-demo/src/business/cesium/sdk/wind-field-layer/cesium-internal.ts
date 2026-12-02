/**
 * Cesium 内部渲染 API 的最小类型桥接（与 cloud-volume / particle-snow 同一套策略）。
 */
import * as Cesium from 'cesium';

export interface VertexArrayLike {
    destroy(): void;
}

export interface VertexBufferLike {
    destroy(): void;
}

export interface ShaderProgramLike {
    destroy(): void;
}

export type RenderStateLike = object;

export interface DrawCommandLike {
    vertexArray: VertexArrayLike;
    shaderProgram: ShaderProgramLike;
    uniformMap: Record<string, () => unknown>;
    renderState: RenderStateLike;
    pass: unknown;
    boundingVolume: Cesium.BoundingSphere;
    modelMatrix: Cesium.Matrix4;
    show: boolean;
    owner: unknown;
    count?: number;
    instanceCount?: number;
}

export interface FrameStateLike {
    context: {
        webgl2?: boolean;
        _gl: WebGL2RenderingContext;
    };
    commandList: unknown[];
}

interface VertexArrayAttribute {
    index: number;
    vertexBuffer: unknown;
    componentsPerAttribute: number;
    componentDatatype: unknown;
    normalize?: boolean;
    offsetInBytes?: number;
    strideInBytes?: number;
    instanceDivisor?: number;
}

interface CesiumInternal {
    DrawCommand: new (options: Record<string, unknown>) => unknown;
    VertexArray: {
        fromGeometry(options: Record<string, unknown>): unknown;
        new (options: { context: unknown; attributes: VertexArrayAttribute[]; indexBuffer?: unknown }): unknown;
    };
    Buffer: {
        createVertexBuffer(options: { context: unknown; typedArray: ArrayBufferView; usage: number }): unknown;
        createIndexBuffer(options: { context: unknown; typedArray: ArrayBufferView; usage: number; indexDatatype: number }): unknown;
    };
    ShaderSource: new (options: { sources: string[] }) => unknown;
    ShaderProgram: {
        fromCache(options: Record<string, unknown>): unknown;
    };
    RenderState: {
        fromCache(options: Record<string, unknown>): unknown;
    };
    Pass: {
        TRANSLUCENT: number;
    };
    demodernizeShader?: (...args: never[]) => unknown;
}

export const cesiumInternal = Cesium as unknown as CesiumInternal;
