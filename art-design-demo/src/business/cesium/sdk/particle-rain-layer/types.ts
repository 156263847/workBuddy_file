import type { Color } from 'cesium';

/** 圆形降雨区域：中心经纬度 + 半径（米）。 */
export interface ParticleRainCircle {
    type: 'circle';
    lon: number;
    lat: number;
    radius: number;
}

/** 矩形降雨区域：经纬度包围盒。 */
export interface ParticleRainBBox {
    type: 'bbox';
    minLon: number;
    minLat: number;
    maxLon: number;
    maxLat: number;
}

/** 降雨区域：圆形或经纬度矩形二选一。 */
export type ParticleRainRegion = ParticleRainCircle | ParticleRainBBox;

/**
 * GPGPU 粒子降雨的配置项。
 *
 * 所有雨滴的位置、生命周期都在 GPU 顶点着色器里按粒子索引 + 时间
 * 程序化计算，CPU 每帧只推一个 DrawCommand，可支撑数万~十万级粒子。
 */
export interface ParticleRainLayerOptions {
    /** 是否显示，默认 true。 */
    visible?: boolean;
    /** 降雨区域；不传时默认以当前相机经纬度为中心、边长约 6000 米的矩形区域。 */
    region?: ParticleRainRegion | null;
    /** 发射高度上限（米，相对椭球面），默认 2000。 */
    height?: number;
    /** 雨底高度（米，相对椭球面）：低于该高度雨滴渐隐并重置，默认 0。 */
    minHeight?: number;
    /** 粒子数量（雨滴数），默认 30000。 */
    particleCount?: number;
    /** 下落速度（米/秒），默认 1000。 */
    fallSpeed?: number;
    /** 雨滴拖尾长度（米，垂直方向的世界空间线段），默认 20。 */
    dropSize?: number;
    /** 整个降雨场的水平偏移（米，东、北方向），默认 0。 */
    wind?: { east?: number; north?: number };
    /** 雨丝颜色，默认蓝色 rgb(0, 98, 255)。 */
    color?: string | Color;
    /** 雨丝不透明度 0~1，默认 0.8。 */
    opacity?: number;
    /** 距离渐隐半径（米）：超过该距离雨丝逐渐透明，默认 50000。 */
    fadeDistance?: number;
}

/** GPGPU 粒子降雨的运行时状态快照。 */
export interface ParticleRainLayerState {
    visible: boolean;
    region: ParticleRainRegion;
    height: number;
    minHeight: number;
    particleCount: number;
    fallSpeed: number;
    dropSize: number;
    windEast: number;
    windNorth: number;
    color: Color;
    opacity: number;
    fadeDistance: number;
}
