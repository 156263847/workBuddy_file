/** geojson-mask 模块类型定义（自包含，不依赖其他模块）。 */
import type { Color } from 'cesium';

/** GeoJSON 坐标：[经度, 纬度] 或 [经度, 纬度, 高程]。 */
export type GeoJsonMaskPosition = [number, number] | [number, number, number];

/** GeoJSON 面环（首个点与末个点重合时自动去重，至少 3 个点）。 */
export type GeoJsonMaskRing = GeoJsonMaskPosition[];

/** GeoJSON 面：首个环为外环，其余为内环（洞）。 */
export type GeoJsonMaskPolygon = GeoJsonMaskRing[];

/** GeoJSON 面几何。 */
export type GeoJsonMaskGeometry =
    | { type: 'Polygon'; coordinates: GeoJsonMaskPolygon }
    | { type: 'MultiPolygon'; coordinates: GeoJsonMaskPolygon[] };

/** GeoJSON 面要素。 */
export interface GeoJsonMaskFeature {
    type: 'Feature';
    id?: string | number;
    geometry: GeoJsonMaskGeometry;
    properties?: Record<string, unknown> | null;
}

/** GeoJSON 面要素集合。 */
export interface GeoJsonMaskFeatureCollection {
    type: 'FeatureCollection';
    features: GeoJsonMaskFeature[];
}

/** 遮罩数据：Polygon/MultiPolygon 几何、要素或要素集合均可。 */
export type GeoJsonMaskData = GeoJsonMaskGeometry | GeoJsonMaskFeature | GeoJsonMaskFeatureCollection;

/** 遮罩外框（挖孔区域的外边界）：[west, south, east, north] 或对象形式。 */
export type GeoJsonMaskBounds =
    | [number, number, number, number]
    | { west: number; south: number; east: number; north: number };

/** 贴地分类目标（仅贴地时生效）。 */
export type GeoJsonMaskClassification = 'terrain' | 'tile3d' | 'both';

/** 遮罩填充与边界样式，可在运行期通过 setStyle 实时更新。 */
export interface GeoJsonMaskStyle {
    /** 遮罩填充颜色，支持 CSS 色值或 Cesium Color，默认 #021a4f。 */
    color?: string | Color;
    /** 遮罩填充不透明度，取值 0 到 1，默认 0.9。 */
    opacity?: number;
    /** 区域边界线颜色，支持 CSS 色值或 Cesium Color，默认 #39e09b。 */
    outlineColor?: string | Color;
    /** 区域边界线不透明度，取值 0 到 1，默认 0.8。 */
    outlineOpacity?: number;
    /** 区域边界线宽度，单位：像素，默认 2。 */
    outlineWidth?: number;
}

/** GeoJSON 反选遮罩图层配置。 */
export interface GeoJsonMaskLayerOptions extends GeoJsonMaskStyle {
    /** 初始 GeoJSON 数据（FeatureCollection / Feature / Polygon / MultiPolygon）。 */
    geoJSON?: GeoJsonMaskData;
    /** 初始遮罩区域坐标（可直接传入面环数组，等价于 geoJSON）。 */
    polygons?: GeoJsonMaskPolygon[];
    /** 是否全球遮罩，默认 true；false 时按 bounds（默认中国区域）取外框。 */
    global?: boolean;
    /** 自定义遮罩外框；设置后忽略 global。 */
    bounds?: GeoJsonMaskBounds;
    /** 遮罩是否贴地（贴合地形与 3D Tiles），默认 true。 */
    clampToGround?: boolean;
    /** 贴地分类目标，默认 both（同时作用于地形与 3D Tiles）。 */
    classification?: GeoJsonMaskClassification;
    /** 非贴地时的绘制高度，单位：米，默认 0（贴椭球面）。 */
    height?: number;
    /** 贴地几何的绘制顺序，值越大越靠前，默认 0。 */
    zIndex?: number;
    /** 初始整体显隐状态，默认 true。 */
    show?: boolean;
    /** 初始边界线显隐状态，默认 true。 */
    showOutline?: boolean;
}
