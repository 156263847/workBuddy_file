/** beidou-grid3d — GPU 实例化 3D 北斗网格体（百万级）。 */
export { BeidouGrid3DPrimitive } from './BeidouGrid3DPrimitive';
export { DEFAULT_BEIDOU_GRID_LEVEL_RANGES } from './primitive-controls';
export {
    autoLayerHeightForLevel,
    autoRadiusKmForHeight,
    autoRadiusUpdateNeeded,
    autoTileDivisions,
    currentCameraHeightM,
    DEFAULT_TILE_MANAGER_AUTO_LEVEL,
    DEFAULT_TILE_MANAGER_BASE_ELEVATION,
    DEFAULT_TILE_MANAGER_CENTER,
    DEFAULT_TILE_MANAGER_CODE_COLOR,
    DEFAULT_TILE_MANAGER_INITIAL_VIEW,
    DEFAULT_TILE_MANAGER_LAYER_HEIGHT,
    DEFAULT_TILE_MANAGER_LAYER_HEIGHT_AUTO,
    DEFAULT_TILE_MANAGER_LAYER_HEIGHT_RATIO,
    DEFAULT_TILE_MANAGER_LAYERS,
    DEFAULT_TILE_MANAGER_LEVEL,
    DEFAULT_TILE_MANAGER_MAX_CODE_LABELS,
    DEFAULT_TILE_MANAGER_MERGED,
    DEFAULT_TILE_MANAGER_RADIUS_AUTO,
    DEFAULT_TILE_MANAGER_SELECTED_OPACITY,
    DEFAULT_TILE_MANAGER_TOTAL_LAYERS,
    DEFAULT_TILE_MANAGER_VIEW_RADIUS_KM,
    estimateGridCells,
    estimateMaxTiles,
    exactLevelForHeight,
    formatRadiusKm,
    groundDistanceM,
    heightToLevel,
    LOD_BLEND_FACTOR,
    MAX_TILE_CAP,
    MAX_TILES_ESTIMATE_FACTOR,
    METERS_PER_DEGREE,
    RADIUS_AUTO_UPDATE_THRESHOLD,
    RADIUS_HEIGHT_FACTOR,
    RADIUS_LOOK_FACTOR,
    RADIUS_MAX_KM,
    RADIUS_MAX_LOG,
    RADIUS_MIN_KM,
    RADIUS_MIN_LOG,
    radiusCapKmForLevel,
    radiusKmToLog,
    radiusLogToKm,
    TILE_LEVEL_RADIUS_CAP_KM,
    TILE_MANAGER_DEFAULT_STYLE,
    tileSizeDegreesForDivisions,
    viewTilesEstimate,
    visibleFootprint,
    type TileManagerDefaultStyle,
    type TileManagerInitialView,
    type TileManagerViewScene,
    type VisibleFootprint
} from './tile-manager-config';
export {
    buildCellsForTile,
    buildFilteredCellsForTile,
    createBeidouGridLevelCells,
    type BeidouGridLevelCell,
    type BeidouGridLevelCellOptions,
    type BeidouGridTileOptions
} from './geographic-cells';
export {
    buildSchemeTileCells,
    DEFAULT_TILE_COLUMN_COUNT,
    DEFAULT_TILE_ROW_COUNT,
    DEFAULT_TILE_SIZE_DEGREES,
    DEFAULT_TILE_SUBDIVISIONS,
    parseTileKey,
    tileBoundsOf,
    tileColumnRowOf,
    tileKeyAt,
    tileKeyOf,
    TILE_BASE_GRID_LEVEL,
    type ParsedTileKey,
    type TileBounds,
    type TileColumnRow
} from './tile-grid';
export {
    TileManager,
    type GridHighlightGroup,
    type GridPointFilter,
    type ManagedTile,
    type TileManagerOptions,
    type TileManagerScene,
    type TilePickResult,
    type TileRequest
} from './tile-manager';
export {
    gridGeometryToCells,
    gridGeometryToPoints,
    pointInPolygon,
    type GridCoordinate,
    type GridGeometry,
    type GridGeometryType,
    type GridQueryCell
} from './grid-query';
export {
    createGridWorker,
    createWorkerRequestCells,
    type GridWorkerResponse
} from './grid-worker-client';
export type {
    BeidouGrid3DCell,
    BeidouGrid3DCellsInfo,
    BeidouGrid3DLevelRange,
    BeidouGrid3DOptions,
    BeidouGrid3DPickInfo,
    BeidouGrid3DWireframeOptions,
    SceneLike
} from './types';
