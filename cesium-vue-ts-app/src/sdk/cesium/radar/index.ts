/** radar — 气象雷达图层：解析、三种渲染方式与 dBZ 筛选（自包含，无内部依赖）。 */
export {
    createRadarLayer,
    createRadarThresholdGeoJSON,
    DEFAULT_RADAR_COLOR_STOPS,
    RadarLayer,
    RadarLayerFactory,
    RadarRenderMode
} from './radar-layer.js';

export type {
    RadarGeoJSONPosition,
    RadarThresholdFeature,
    RadarThresholdFeatureCollection,
    RadarThresholdGeoJSONOptions,
    RadarThresholdProperties
} from './radar-layer.js';
