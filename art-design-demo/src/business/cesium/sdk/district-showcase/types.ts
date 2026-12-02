import type { ImageryProvider, TerrainProvider } from 'cesium';

/** 行政区综合展示中可独立控制显隐的组成部分。 */
export type DistrictShowcasePart =
    | 'baseMap'
    | 'provinceWall'
    | 'cityBoundaries'
    | 'cityLabels'
    | 'centerMarker'
    | 'decorations';

/** 经纬度矩形范围。 */
export interface DistrictShowcaseBounds {
    west: number;
    south: number;
    east: number;
    north: number;
}

/** 中心城市及其业务标注。 */
export interface DistrictShowcaseCenter {
    longitude: number;
    latitude: number;
    height?: number;
    label?: string;
}

/** 示例所需的 GeoJSON 与纹理资源，可替换为业务系统自己的静态资源。 */
export interface DistrictShowcaseAssets {
    /** 映射到行政区多边形顶面的矩形影像；传空字符串时使用内置深色填充。 */
    provinceImage?: string;
    provinceGeoJson: string;
    cityGeoJson: string;
    wallTexture: string;
}

export type DistrictShowcaseLoadState = 'idle' | 'loading' | 'ready' | 'error' | 'destroyed';

export interface DistrictShowcaseLayerOptions {
    /** 省域主体抬升高度，单位米。默认 20 km。 */
    height?: number;
    /** 省域影像覆盖范围。 */
    provinceBounds?: Partial<DistrictShowcaseBounds>;
    /** 中心城市位置与名称。 */
    center?: Partial<DistrictShowcaseCenter>;
    /** 远程或本地资源地址。 */
    assets?: Partial<DistrictShowcaseAssets>;
    /** 抬升展示的真实影像瓦片 Provider；设置后不再使用 provinceImage 单图材质。 */
    imageryProvider?: ImageryProvider;
    /** 抬升影像使用的固定瓦片层级，默认 6。 */
    imageryLevel?: number;
    /** 单个影像瓦片网格的横纵细分数，默认 8，为后续 DEM 形变保留顶点。 */
    imageryTileSubdivisions?: number;
    /** 可选 DEM Provider；设置后将采样高程叠加到影像瓦片网格。 */
    elevatedTerrainProvider?: TerrainProvider;
    /** DEM 采样层级，默认 11。 */
    elevatedTerrainLevel?: number;
    /** 图层初始显隐。 */
    show?: boolean;
    /** 是否播放扩散波和旋转半圆动画。 */
    animationEnabled?: boolean;
}
