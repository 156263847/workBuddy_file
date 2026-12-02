import type { Color } from 'cesium';

/** 风场网格地理范围（经纬度）。 */
export interface WindFieldBounds { west: number; south: number; east: number; north: number; }

/** 规则网格风场数据：u/v 为水平风分量（米/秒，东、北方向）。 */
export interface WindFieldGrid {
    width: number;
    height: number;
    bounds: WindFieldBounds;
    u: ArrayLike<number>;
    v: ArrayLike<number>;
    noDataValue?: number;
}

/** 抽稀后的单个风场采样点。 */
export interface WindFieldSample {
    longitude: number;
    latitude: number;
    u: number;
    v: number;
    /** 风速（米/秒）。 */
    speed: number;
    /** 风向来向（弧度），与 WeatherLayer 风羽方向约定一致。 */
    direction: number;
}

/** 风速色标：value 为风速（米/秒），color 为该风速对应的颜色。 */
export interface WindColorStop {
    value: number;
    color: string | Color | readonly [number, number, number, number?];
}

export type WindFieldRenderMode = '2d' | '3d';

export interface WindFieldLayerOptions {
    /** 箭头高度（米，相对椭球面），默认 1000。 */
    height?: number;
    visible?: boolean;
    /** 最大采样点数（实例化箭头数），网格过大时按步长抽稀，默认 900。 */
    maxSamples?: number;
    /** 色标下限风速（米/秒），默认 0。 */
    minSpeed?: number;
    /** 色标上限风速（米/秒），默认 20。 */
    maxSpeed?: number;
    /** 风速色标（value → color），默认与气象图层组一致的蓝-青-绿-黄-红渐变。 */
    colorStops?: WindColorStop[];
    /** 箭头基础屏幕尺寸（像素），默认 28。 */
    arrowSize?: number;
    /** 箭头不透明度 0~1，默认 0.9。 */
    opacity?: number;
    /** 距离渐隐半径（米），默认 50000。 */
    fadeDistance?: number;
    /** 插值因子（1~4），每个网格单元内生成 interpFactor² 个粒子，默认 1。 */
    interpFactor?: number;
    /** 渲染模式：'2d' 二维风场（平面箭头贴地），'3d' 三维立体箭头，默认 '2d'。 */
    mode?: WindFieldRenderMode;
    id?: string;
}

export interface WindFieldLayerMetadata {
    width: number;
    height: number;
    bounds: WindFieldBounds;
    /** 有效风矢量格点数（u/v 均有限且非 noDataValue）。 */
    valid: number;
    minSpeed: number | null;
    maxSpeed: number | null;
    samples: number;
}

/** 图例色标（供 UI 绘制速度色带），颜色已归一化为 CSS 字符串。 */
export interface WindFieldLegendStop {
    value: number;
    color: string;
}

