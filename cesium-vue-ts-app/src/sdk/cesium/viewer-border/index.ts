import type { RegionGeoJsonFeatureCollection } from '../region';
import chinaCityBorderUrl from './china_city.json?url&no-inline';
import chinaProvinceBorderUrl from './province.json?url&no-inline';

/** 全国省级行政区划 GeoJSON 资源地址。 */
export const CHINA_PROVINCE_BORDER_URL = chinaProvinceBorderUrl;

/** 全国市级行政区划 GeoJSON 资源地址（直辖市包含区县边界）。 */
export const CHINA_CITY_BORDER_URL = chinaCityBorderUrl;

/** 加载 SDK 内置行政区划数据。 */
export async function loadRegionBorderGeoJSON(
    url: string,
    init?: RequestInit
): Promise<RegionGeoJsonFeatureCollection> {
    const response = await fetch(url, init);
    if (!response.ok) {
        throw new Error(`[RegionLayer] Failed to load border data: ${response.status} ${response.statusText}`);
    }
    return response.json() as Promise<RegionGeoJsonFeatureCollection>;
}
