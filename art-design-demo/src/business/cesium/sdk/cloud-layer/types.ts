import type { Color } from 'cesium';

/**
 * 天气云层的配置项。
 *
 * 使用 Cesium PostProcessStage：对渲染完的整帧画面做全屏片元着色器加工，
 * 在屏幕空间沿视线对「地球同心球壳云层」做 ray marching（体积云思路），
 * 只在天空区域合成云体，几何（地面/建筑）保持原样。
 */
export interface CloudLayerOptions {
    /** 是否显示，默认 true。 */
    visible?: boolean;
    /** 云底高度（米，相对椭球面），默认 1500。 */
    cloudBottom?: number;
    /** 云顶高度（米，相对椭球面），默认 6000。 */
    cloudTop?: number;
    /** 云覆盖率 0~1，默认 0.5。 */
    coverage?: number;
    /** 云密度（消光系数倍率），默认 1。 */
    density?: number;
    /** 光线步进采样数（8~64），默认 40，越大云体越细腻、越耗性能。 */
    detail?: number;
    /** 云层水平飘移（米/秒，东、北方向），默认 0。 */
    wind?: { east?: number; north?: number };
    /** 噪声种子，用于可复现的云形，默认 1。 */
    seed?: number;
    /** 云整体不透明度 0~1，默认 1。 */
    opacity?: number;
    /** 云颜色，默认白色。 */
    color?: string | Color;
}

/** 天气云层的运行时状态快照。 */
export interface CloudLayerState {
    visible: boolean;
    cloudBottom: number;
    cloudTop: number;
    coverage: number;
    density: number;
    detail: number;
    windEast: number;
    windNorth: number;
    seed: number;
    opacity: number;
    color: Color;
}
