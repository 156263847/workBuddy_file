/**
 * Cesium 内部渲染 API 的最小类型桥接（与 beidou-grid3d 同一套策略）。
 *
 * Cesium 1.124 的官方类型声明（Source/Cesium.d.ts）没有导出内部渲染类
 * （DrawCommand、VertexArray、ShaderProgram、ShaderSource、RenderState、Pass 等），
 * 但官方构建产物（Build/Cesium/index.js）在运行时完整导出这些名称。
 * 本文件只建立最小编译期契约，不依赖任何非公开类型声明。
 */
import * as Cesium from 'cesium';

export interface VertexArrayLike {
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
}

export interface FrameStateLike {
    context: {
        webgl2?: boolean;
        _gl: WebGL2RenderingContext;
    };
    commandList: unknown[];
}

interface CesiumInternal {
    DrawCommand: new (options: Record<string, unknown>) => unknown;
    VertexArray: {
        fromGeometry(options: Record<string, unknown>): unknown;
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
