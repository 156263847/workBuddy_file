/**
 * 风羽图层类型定义
 */

import type { WindFieldBounds, WindFieldGrid } from '../wind-field-layer/types';
import type { WindBarbStandard } from './gpgpu-wind-barb-primitive';

/** 风羽图层配置选项 */
export interface WindBarbLayerOptions {
    /** 风羽符号尺寸（屏幕像素，与相机高度无关，缩放时视觉大小恒定），默认 40 */
    size?: number;
    /** 最小显示风速（m/s），低于此值不显示，默认 0.5 */
    minSpeed?: number;
    /** 最大风速（m/s），用于色标映射，默认 20 */
    maxSpeed?: number;
    /**
     * 风羽风速分解标准，默认 'cn'
     * - 'cn'：中国地面填图规范——短羽 2 m/s、长羽 4 m/s、三角旗 20 m/s
     * - 'wmo'：WMO 国际标准——短羽 5 kn、长羽 10 kn、三角旗 50 kn
     */
    windBarbStandard?: WindBarbStandard;
    /** 最大风羽数量（性能保护，全网格采样时会按此值等步长抽稀），默认 20000 */
    maxBarbs?: number;
    /** 单色渲染颜色（#rgb / #rrggbb），默认 '#333333'（标准风羽单色）；传 undefined 则按风速色标着色 */
    color?: string;
    /** 是否贴地显示，默认 true */
    clampToGround?: boolean;
    /** 高度（米），clampToGround 为 false 时生效，默认 0 */
    height?: number;
    /** 相机移动后刷新延迟（毫秒），默认 300 */
    debounceMs?: number;
    /** 是否自动监听相机移动并刷新，默认 true */
    autoRefresh?: boolean;
    /**
     * 采样范围模式，默认 'auto'
     * - 'data'：始终整张数据网格采样（全覆盖，大网格时密度受 maxBarbs 限制）
     * - 'viewport'：只采样当前视口（近景更密，移出视野的部分不绘制）
     * - 'auto'：整网格点数在 maxBarbs 预算内则全覆盖，超预算自动退回视口采样
     */
    sampleMode?: 'auto' | 'data' | 'viewport';
    /**
     * 采样精度下限：地面相邻风羽的最小间距（米），默认 92.4
     *
     * 92.4 m 即「相机 1000 m 高度」那一档（屏幕间距 72 px）。相机更近也不再加密，
     * 屏幕上的风羽间距会相应变大（500 m 高度约 144 px、200 m 约 360 px、100 m 约 720 px）。
     * 传 0 表示不设下限，低空仍按屏幕间距加密。
     */
    minSpacing?: number;
    /**
     * 风羽密集程度（密度系数），默认 1
     *
     * 直接缩放屏幕上的相邻风羽间距（1 → 间距 = size × 1.8；2 → 间距减半，数量约 4 倍）。
     * 采样步长另有上限 2.158°（≈240 km），高空不会再变稀。
     */
    density?: number;
    /** 距离淡出半径（米）。预留配置，当前渲染按不淡出处理，默认 0 */
    fadeDistance?: number;
}

/** 风羽采样点数据 */
export interface WindBarbSample {
    /** 经度（度） */
    longitude: number;
    /** 纬度（度） */
    latitude: number;
    /** 风速（m/s） */
    speed: number;
    /** 风向（弧度），气象惯例：风 coming FROM 的方向，正北为 0，顺时针 */
    direction: number;
}

/** 风羽图层元数据 */
export interface WindBarbLayerMetadata {
    /** 实际渲染的风羽数量 */
    count: number;
    /** 数据源网格宽度 */
    gridWidth?: number;
    /** 数据源网格高度 */
    gridHeight?: number;
    /** 本次采样使用的纬度步长（度） */
    stepLat?: number;
    /** 本次采样使用的经度步长（度，已做 cos(lat) 补偿） */
    stepLon?: number;
    /** 本次采样实际生效的范围模式 */
    sampleModeUsed?: 'data' | 'viewport';
}
