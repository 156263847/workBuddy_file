/** contour-imagery-layer — 等值面图（自定义 ImageryProvider + Canvas 烘焙，等值线 / 填充） */
export { ContourImageryLayer } from './contour-imagery-layer';
export {
    ContourImageryProvider,
    type ContourImageryProviderOptions
} from './contour-imagery-provider';
export { scalarFieldFromWindSpeed, scalarFieldFromFunction } from './scalar-field';
export {
    DEFAULT_CONTOUR_RAMP,
    defaultColorStops,
    colorAt,
    parseCssColor
} from './contour-ramp';
export type {
    ContourColorStop,
    ContourImageryLayerMetadata,
    ContourImageryLayerOptions,
    ContourRenderMode,
    ContourTileStats,
    ScalarFieldGrid
} from './types';
