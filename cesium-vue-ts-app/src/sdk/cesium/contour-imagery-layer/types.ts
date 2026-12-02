/**
 * 等值面影像瓦片图层类型定义
 *
 * 数据源是「标量场网格」（温度、气压、风速、降水量……任意单值要素），
 * 渲染成两种经典气象表达：
 * - 等值面填充（filled contour）：按等值区间铺色块；
 * - 等值线（isolines）：在每个等值处描线，可选沿线标注数值。
 */

import type { WindFieldBounds } from '../wind-field-layer/types';

/** 规则网格标量场（等值面/等值线的数据源） */
export interface ScalarFieldGrid {
    width: number;
    height: number;
    /** 网格地理范围（西/南/东/北，单位：度） */
    bounds: WindFieldBounds;
    /** 逐行（北→南）存储的标量值，长度 = width × height */
    values: ArrayLike<number>;
    /** 缺测值（等于该值的格点不参与绘制） */
    noDataValue?: number;
}

/** 等值面色标项：value 为标量值，color 为 CSS 颜色 */
export interface ContourColorStop {
    value: number;
    color: string;
}

/** 渲染模式：填充等值面 / 仅等值线 / 两者叠加 */
export type ContourRenderMode = 'filled' | 'lines' | 'both';

/** 等值面影像瓦片图层配置 */
export interface ContourImageryLayerOptions {
    /** 标量场数据（可后续 setData 更新） */
    data?: ScalarFieldGrid;
    /**
     * 显式等值列表（升序）。设置后忽略 interval / levelCount。
     * 例：[0, 4, 8, 12, 16, 20] 画 6 条等值线、5 个填充带。
     */
    levels?: number[];
    /** 等值间隔（标量单位）。不传时按 levelCount 自动取「好看」的整数步长 */
    interval?: number;
    /** 自动分级级数（interval 未指定时生效），默认 10 */
    levelCount?: number;
    /** 渲染模式，默认 'both' */
    mode?: ContourRenderMode;
    /**
     * 填充风格：
     * - false（默认）分级色带：每个等值区间一个纯色，经典等值面；
     * - true 连续渐变：按标量值连续取色（色斑更柔和，看不到硬边）。
     */
    smoothFill?: boolean;
    /** 填充不透明度 0~1，默认 0.85 */
    fillOpacity?: number;
    /** 等值线颜色，默认 '#ffffff'（浅色填充上更清晰） */
    lineColor?: string;
    /** 等值线宽（屏幕像素），默认 1 */
    lineWidth?: number;
    /** 是否沿等值线标注数值，默认 false */
    showLabels?: boolean;
    /** 标注数值的单位后缀（如 '°C'、'hPa'、'm/s'），默认空 */
    unit?: string;
    /** 自定义色带（value 递增），不传按数据范围铺内置蓝→红渐变 */
    colorStops?: ContourColorStop[];
    /** 图层不透明度 0~1，默认 1 */
    opacity?: number;
    /** 是否显示，默认 true */
    visible?: boolean;
    /** 瓦片 canvas 边长（纹理分辨率），默认 512（256 屏幕像素的 2 倍） */
    tileSize?: number;
    /** 最细瓦片层级上限（默认按数据网格分辨率推导） */
    maximumLevel?: number;
    /** 最粗瓦片层级（默认按数据范围推导，保证全球视角下数据不被过度切碎） */
    minimumLevel?: number;
    /** 每边采样格数（等值线精度），默认 64；越大线条越平滑、CPU 越贵 */
    cellDivisions?: number;
}

/** 供状态栏 / 图例展示的瓦片渲染参数 */
export interface ContourTileStats {
    maxLevel: number;
    minLevel: number;
    /** 等值条数 */
    levelCount: number;
    /** 等值间隔（自动分级时为推导值） */
    interval: number;
    minValue: number;
    maxValue: number;
    /** 数据范围内最细层级的瓦片总数 */
    tileCount: number;
}

/** 等值面影像瓦片图层元数据 */
export interface ContourImageryLayerMetadata extends ContourTileStats {
    /** 图层在 imageryLayers 中的位置 */
    layerIndex: number;
    /** 当前（最近一次请求的）瓦片层级 */
    lastLevel: number;
}
