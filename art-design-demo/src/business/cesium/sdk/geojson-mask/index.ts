/** geojson-mask — GeoJSON 反选遮罩（区域外覆盖遮罩、区域内挖孔突出，支持贴地）。 */
export { GeoJsonMaskLayer, parseGeoJsonPolygons } from './geojson-mask-layer';
export type {
    GeoJsonMaskBounds,
    GeoJsonMaskClassification,
    GeoJsonMaskData,
    GeoJsonMaskFeature,
    GeoJsonMaskFeatureCollection,
    GeoJsonMaskGeometry,
    GeoJsonMaskLayerOptions,
    GeoJsonMaskPolygon,
    GeoJsonMaskPosition,
    GeoJsonMaskRing,
    GeoJsonMaskStyle
} from './types';
