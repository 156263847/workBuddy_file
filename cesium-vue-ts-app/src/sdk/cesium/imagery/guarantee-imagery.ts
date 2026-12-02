/**
 * 默认保障底图（imagery）。
 *
 * 提供 `gis:WorldMapBase` WMTS 影像服务的 Provider 创建；
 * 服务地址为内网 GeoServer，外部环境需替换或通过 baseLayer 覆盖。
 */
import { GeographicTilingScheme, WebMapTileServiceImageryProvider } from 'cesium';

/**
 * 默认保障底图 WMTS 服务地址。
 *
 * 注意：该服务为内网 GeoServer 地址，外部环境需通过 `WmcsViewer` 的
 * `baseLayer` 选项替换默认底图，或复用 {@link getGuaranteeImageProvider}
 * 创建的 Provider。
 */
export const GUARANTEE_WMTS_URL = 'http://192.168.110.230:8085/geoserver/gwc/service/wmts';
// export const GUARANTEE_WMTS_URL = 'http://192.168.1.3:80/world';

// EPSG:4326 的 19 级瓦片矩阵标签（0~18），与 GeoServer 服务配置对齐。
const GUARANTEE_TILE_MATRIX_LABELS = Array.from(
    { length: 19 },
    (_, level) => `EPSG:4326:${level}`
);

/** 创建默认保障底图的 EPSG:4326 WMTS 影像服务。 */
export function getGuaranteeImageProvider(): WebMapTileServiceImageryProvider {
    return new WebMapTileServiceImageryProvider({
        url: GUARANTEE_WMTS_URL,
        layer: 'WorldMapBase_no_grid',
        style: '',
        format: 'image/png',
        tileMatrixSetID: 'EPSG:4326',
        tilingScheme: new GeographicTilingScheme(),
        tileMatrixLabels: GUARANTEE_TILE_MATRIX_LABELS
    });
}
