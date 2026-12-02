/**
 * 风羽影像瓦片图层类型定义
 */

import type { WindFieldBounds, WindFieldGrid } from '../wind-field-layer/types';
import type { WindBarbStandard } from '../wind-barb-layer/gpgpu-wind-barb-primitive';

/** 风速色标（value：风速 m/s；color：CSS 颜色） */
export interface WindBarbColorStopOption {
    value: number;
    color: string;
}

/** 风羽影像瓦片图层配置 */
export interface WindBarbImageryLayerOptions {
    /** 风场网格数据（可后续 setData 更新） */
    data?: WindFieldGrid;
    /**
     * 符号尺寸（屏幕像素 / CSS 像素），默认 32。
     * 指瓦片按 256px 屏幕映射时符号的视觉尺寸；瓦片 canvas 分辨率更高不影响视觉大小。
     */
    size?: number;
    /**
     * 相邻符号间距（屏幕像素），默认 64。
     * 决定每张 256px 瓦片内 4×4 个符号；间距减半 → 同瓦片内 8×8 个。
     */
    spacing?: number;
    /** 最小显示风速（m/s），默认 0.5 */
    minSpeed?: number;
    /** 色标上限风速（m/s），默认 20 */
    maxSpeed?: number;
    /** 单色（#rgb / #rrggbb / rgb()）；不传按风速色标着色 */
    color?: string;
    /** 自定义风速色标（value 递增），不传使用内置蓝→青→绿→黄→红 */
    colorStops?: WindBarbColorStopOption[];
    /**
     * 风速分解标准，默认 'cn'
     * - 'cn'：中国地面填图规范（短羽 2、长羽 4、三角旗 20 m/s）
     * - 'wmo'：WMO 国际标准（短羽 5、长羽 10、三角旗 50 kn）
     */
    windBarbStandard?: WindBarbStandard;
    /** 图层不透明度 0~1，默认 1 */
    opacity?: number;
    /** 是否显示，默认 true */
    visible?: boolean;
    /** 瓦片 canvas 边长（纹理分辨率），默认 512（256 屏幕像素的 2 倍，HiDPI 清晰） */
    tileSize?: number;
    /** 最细瓦片层级上限（覆盖按数据分辨率自动推导的值），默认自动 */
    maximumLevel?: number;
    /** 最粗瓦片层级（默认按最细层级回退 6 级，避免全球视角符号过稀） */
    minimumLevel?: number;
}

/** 风羽影像瓦片图层元数据 */
export interface WindBarbImageryLayerMetadata {
    /** 最细可用瓦片层级 */
    maxLevel: number;
    /** 最粗瓦片层级 */
    minLevel: number;
    /** 最细层级下相邻风羽的经纬间距（度） */
    spacingDegrees: number;
    /** 单张瓦片内符号数（每边） */
    barbsPerTile: number;
    /** 数据范围内最细层级的瓦片总数 */
    tileCount: number;
    /** 全范围风羽数量估算（tileCount × 每瓦片符号数） */
    estimatedBarbs: number;
    /** 图层在 imageryLayers 中的位置 */
    layerIndex: number;
}

/** 供示例/调试展示的瓦片渲染参数 */
export interface WindBarbImageryTileStats {
    maxLevel: number;
    minLevel: number;
    spacingDegrees: number;
    /** 每边符号数（如 4 表示 4×4） */
    barbsPerTile: number;
    tileCount: number;
    estimatedBarbs: number;
    bounds?: WindFieldBounds;
}
