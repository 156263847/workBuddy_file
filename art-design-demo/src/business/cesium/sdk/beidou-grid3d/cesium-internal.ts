/**
 * Cesium 内部渲染 API 的最小类型桥接。
 *
 * Cesium 1.124 主包类型声明（Source/Cesium.d.ts）没有导出内部渲染类
 * （DrawCommand、VertexArray、ShaderProgram、ShaderSource、Buffer、
 * RenderState、Pass 等），但官方构建产物（Build/Cesium/index.js）在
 * 运行时完整导出这些名字。本文件通过类型断言建立最小接口，不依赖
 * 任何非公开类型声明。
 */
import * as Cesium from 'cesium';
import type { BoundingSphere, Cartesian2, Cartesian3, Cartesian4, Color, Matrix3, Matrix4 } from 'cesium';

/** 顶点缓冲（内部 Buffer）。 */
export interface VertexBufferLike {
    destroy(): void;
}

/** 顶点数组（内部 VertexArray）。 */
export interface VertexArrayLike {
    destroy(): void;
}

/** 着色器程序（内部 ShaderProgram）。 */
export interface ShaderProgramLike {
    destroy(): void;
}

/** 渲染状态（内部 RenderState，创建后无需操作）。 */
export type RenderStateLike = object;

/** 绘制命令（内部 DrawCommand）。 */
export interface DrawCommandLike {
    vertexArray: VertexArrayLike;
    shaderProgram: ShaderProgramLike;
    uniformMap: Record<string, () => unknown>;
    renderState: RenderStateLike;
    pass: unknown;
    boundingVolume: BoundingSphere;
    cull: boolean;
    modelMatrix: Matrix4;
    primitiveType: number;
    count: number;
    offset: number;
    instanceCount: number;
    show: boolean;
    owner: unknown;
}

/** 自定义 Primitive.update 收到的帧状态（FrameState 的类型子集）。 */
export interface FrameStateLike {
    context: {
        uniformState: {
            projection: Matrix4;
        };
        drawingBufferWidth: number;
        drawingBufferHeight: number;
    };
    camera: {
        positionWC: Cartesian3;
        viewMatrix: Matrix4;
    };
    commandList: unknown[];
}

/** 内部构造器与静态工厂的最小签名。 */
interface CesiumInternal {
    DrawCommand: new (options: Record<string, unknown>) => unknown;
    VertexArray: new (options: Record<string, unknown>) => unknown;
    ShaderSource: new (options: { sources: string[] }) => unknown;
    ShaderProgram: {
        fromCache(options: Record<string, unknown>): unknown;
    };
    Buffer: {
        createVertexBuffer(options: {
            context: unknown;
            typedArray: ArrayBufferView;
            usage: number;
        }): unknown;
    };
    BufferUsage: {
        STATIC_DRAW: number;
    };
    RenderState: {
        fromCache(options: Record<string, unknown>): unknown;
    };
    Pass: {
        OPAQUE: number;
        TRANSLUCENT: number;
    };
    /** 现代 shader 管线（1.102+）标志：存在即官方 shader 已改用 GLSL 300。 */
    demodernizeShader?: (...args: never[]) => unknown;
}

/** 通过命名空间访问 Cesium 内部渲染 API。 */
export const cesiumInternal = Cesium as unknown as CesiumInternal;

/** uniform 值类型别名，统一描述 uniformMap 返回值。 */
export type UniformValue = number | boolean | Matrix3 | Matrix4 | Cartesian2 | Cartesian3 | Cartesian4 | Color;

export type { BoundingSphere, Cartesian2, Cartesian3, Cartesian4, Color, Matrix3, Matrix4 };
