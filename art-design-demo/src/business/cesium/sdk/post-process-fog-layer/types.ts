import type { Color } from 'cesium';

/** 后处理高度雾模型：linear 线性过渡，exponential 指数衰减（低处更浓）。 */
export type PostProcessFogModel = 'linear' | 'exponential';

/**
 * 后处理高度雾（PostProcessStage 视线积分）的配置项。
 *
 * 本层在屏幕空间后处理阶段，把「高度雾」升级成「沿视线对雾浓度做解析积分」：
 * 从深度纹理反推片元世界坐标，估算相机与片元高程，求出视线在雾层内的路径，
 * 再对线性/指数浓度模型做解析积分，得到该像素的雾量。
 */
export interface PostProcessFogLayerOptions {
    /** 是否显示，默认 true。 */
    visible?: boolean;
    /** 雾颜色，默认 #dce9f5。 */
    color?: string | Color;
    /** 雾层强度 0~1，默认 0.8。 */
    opacity?: number;
    /** 雾底高度（米，相对椭球面，约海拔）：低于该高度为满雾，默认 0。 */
    fogBottom?: number;
    /** 雾顶高度（米，相对椭球面，约海拔）：高于该高度无雾、低处逐渐变浓，默认 800。 */
    fogTop?: number;
    /** 高度雾模型，默认 'linear'。 */
    fogModel?: PostProcessFogModel;
    /** 浓度系数（线性模型为雾底处每米浓度），默认 0.002。 */
    density?: number;
    /** 指数模型衰减系数（越大低处衰减越快），默认 3。 */
    falloff?: number;
    /** 起雾距离（米）：相机到该距离内不累积雾，默认 0。 */
    fogStartDistance?: number;
    /** 相机高于该高度（米）时关闭雾，默认 500000。 */
    maxCameraHeight?: number;
    /** 激活时是否关闭 Cesium 内置 scene.fog 以避免距离雾叠加，默认 true。 */
    disableSceneFog?: boolean;
}

/** 后处理高度雾的运行时状态快照。 */
export interface PostProcessFogLayerState {
    visible: boolean;
    color: Color;
    opacity: number;
    fogBottom: number;
    fogTop: number;
    fogModel: PostProcessFogModel;
    density: number;
    falloff: number;
    fogStartDistance: number;
    maxCameraHeight: number;
    disableSceneFog: boolean;
}
