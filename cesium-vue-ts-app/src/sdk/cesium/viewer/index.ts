/**
 * viewer — Viewer 生命周期与业务图层装配。
 *
 * 仅依赖其他功能目录的公开出口（index.ts），不直接触碰内部实现。
 */
export {
    WmcsViewer,
    type WmcsImageryProviderOptions,
    type WmcsNavigationOptions,
    type WmcsTerrainProviderOptions,
    type WmcsViewerOptions
} from './WmcsViewer';
export { CameraInteraction, type CameraInteractionOptions } from './camera-interaction';
export {
    createImageryProviders,
    createImageryProviderViewModels
} from './imageryProviders';
export {
    createTerrainProviderViewModels,
    DEFAULT_DEM_TERRAIN_URL
} from './terrainProviderViewModels';
