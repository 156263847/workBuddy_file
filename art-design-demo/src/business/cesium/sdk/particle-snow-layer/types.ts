import type { Color } from 'cesium';

/** 圆形降雪区域：中心经纬度 + 半径（米）。 */
export interface ParticleSnowCircle {
    type: 'circle';
    lon: number;
    lat: number;
    radius: number;
}

/** 矩形降雪区域：经纬度包围盒。 */
export interface ParticleSnowBBox {
    type: 'bbox';
    minLon: number;
    minLat: number;
    maxLon: number;
    maxLat: number;
}

/** 降雪区域：圆形或经纬度矩形二选一。 */
export type ParticleSnowRegion = ParticleSnowCircle | ParticleSnowBBox;

/**
 * GPGPU 粒子降雪的配置项。
 *
 * 所有雪花的位置、生命周期都在 GPU 顶点着色器里按粒子索引 + 时间
 * 程序化计算，CPU 每帧只推一个 DrawCommand，可支撑数万~十万级雪花。
 */
export interface ParticleSnowLayerOptions {
    /** 是否显示，默认 true。 */
    visible?: boolean;
    /** 降雪区域；不传时默认以当前相机经纬度为中心、边长约 6000 米的矩形区域。 */
    region?: ParticleSnowRegion | null;
    /** 发射高度上限（米，相对椭球面），默认 2000。 */
    height?: number;
    /** 雪底高度（米，相对椭球面）：低于该高度雪花渐隐并重置，默认 0。 */
    minHeight?: number;
    /** 粒子数量（雪花数），默认 30000。 */
    particleCount?: number;
    /** 下落速度（米/秒），默认 80。 */
    fallSpeed?: number;
    /** 雪花直径（米）：近处渲染成六角雪花，默认 6。 */
    flakeSize?: number;
    /** 整个降雪场的水平偏移（米，东、北方向），默认 0。 */
    wind?: { east?: number; north?: number };
    /** 雪花横向摆动幅度（米，东方向正弦摆动），默认 8。 */
    swayAmplitude?: number;
    /** 雪花横向摆动频率（弧度/秒），默认 1.2。 */
    swayFrequency?: number;
    /** 雪花颜色，默认白色 rgb(255, 255, 255)。 */
    color?: string | Color;
    /** 雪花不透明度 0~1，默认 0.85。 */
    opacity?: number;
    /** 距离渐隐半径（米）：超过该距离雪花逐渐透明，默认 50000。 */
    fadeDistance?: number;
}

/** GPGPU 粒子降雪的运行时状态快照。 */
export interface ParticleSnowLayerState {
    visible: boolean;
    region: ParticleSnowRegion;
    height: number;
    minHeight: number;
    particleCount: number;
    fallSpeed: number;
    flakeSize: number;
    windEast: number;
    windNorth: number;
    swayAmplitude: number;
    swayFrequency: number;
    color: Color;
    opacity: number;
    fadeDistance: number;
}
