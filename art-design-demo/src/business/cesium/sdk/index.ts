/**
 * @wmcs/cesium — 人工影响天气 Cesium SDK。
 *
 * 统一出口：各功能目录通过自身 index.ts 暴露公开 API，
 * 目录之间互不依赖内部实现。
 *
 *   viewer          — Viewer 生命周期与业务图层装配
 *   operation-point — 作业点、范围圈与右键菜单
 *   grid            — 九级经纬度网格编码与贴地网格
 *   radar           — 气象雷达图层
 *   earth-color     — 地球颜色着色器
 *   imagery         — 默认保障底图
 *   plot            — 军事标绘（多边形/箭头/曲线等，由 cesium-plot-js 移植）
 *
 * 注意：此处为公开 API 白名单，请显式维护；
 * 新增公开能力时在这里追加，避免 export * 静默吞掉同名导出。
 */

// ─── viewer：Viewer 生命周期与业务图层装配 ─────────────────────────────
// WmcsViewer：创建 Viewer、默认保障底图、地球着色器与图层工厂；
// WmcsViewerOptions：Cesium Viewer 原生构造选项 + earthColor/navigation 扩展。
// CameraInteraction：近地友好相机交互（左键平移 + 滚轮等比缩放 + 近地钳制），
// 接管 Cesium 默认相机控制器，destroy 自动恢复。
export {
    WmcsViewer,
    createImageryProviders,
    createImageryProviderViewModels,
    createTerrainProviderViewModels,
    DEFAULT_DEM_TERRAIN_URL,
    type WmcsImageryProviderOptions,
    type WmcsNavigationOptions,
    type WmcsTerrainProviderOptions,
    type WmcsViewerOptions
} from './viewer';
export { CameraInteraction, type CameraInteractionOptions } from './viewer';

// ─── model-layer：可复用 glTF/GLB 模型实例图层 ─────────────────────────
export { ModelLayer } from './model-layer';
export type {
    AddModelInput,
    ModelInstance,
    ModelInstanceOptions,
    ModelLayerEvent,
    ModelLayerEventListener,
    ModelLayerOptions,
    ModelMatrix,
    ModelOrientation,
    ModelPosition,
    ModelTransform,
    UpdateModelInput
} from './model-layer';

// ─── GroundWork：火箭/高炮轨迹与地面作业粒子动画（显式 opt-in） ────────
export {
    GroundWorkAlgorithm,
    GroundWorkAnimation,
    GroundWorkBatchAnimation,
    RocketWorkAnimation,
    ArtilleryWorkAnimation,
    OvenWork,
    PlaneParticleSystem,
    ExplosionWorkAlgorithm,
    TailEffectWorkAlgorithm,
    ArtilleryList,
    buildTraceSegments,
    projectTracePoint,
    coefficient,
    getTrajectoryCoefficient,
    getTrajectoryCoefficientValue,
    normalizeCoefficientType,
    GROUND_WORK_MODEL_URLS,
    GROUND_WORK_EFFECT_URLS
} from './GroundWork';

// ─── operation-point：作业点、范围圈与右键菜单 ──────────────────────────
// OperationPointLayer：点位 + 虚线范围圈 + 右键业务菜单的图层管理；
// OperationPoint：作业点数据模型；LayerOptions：图层配置；
// MenuItem/MenuAction：右键菜单项与动作回调参数。
export { OperationPointLayer } from './operation-point';
export type {
    OperationPoint,
    OperationPointLayerOptions,
    OperationPointMenuAction,
    OperationPointMenuItem
} from './operation-point';

// ─── flight-animation：相机曲线飞行、轨迹绘制与逐帧标点 ──────────────────
// FlightAnimation：按「作业点视角」（注视点 + heading/pitch/range）解算起止位姿，
// 沿可调曲线率的 Hermite 曲线等速飞行，并把轨迹与每一帧采样点画到地图上；
// resolveFlightCameraPosition/resolveFlightTarget/resolveFlightViewDirection
// 可直接用于视角定位与方向换算。
export {
    FlightAnimation,
    resolveFlightCameraPosition,
    resolveFlightTarget,
    resolveFlightViewDirection
} from './flight-animation';
export type { FlightAnimationOptions, FlightProgressEvent, FlightView } from './flight-animation';

// ─── safety-sector：作业点安全射界与方位/距离标尺 ───────────────────────
// SafetySectorLayer：接收归一化业务数据，统一管理标尺、扇形、标签和生命周期。
export {
    SafetySectorLayer,
    interpolateSafetySectorDistance,
    normalizeSafetySectorData,
    selectSafetySectorTrace
} from './safety-sector';
export type {
    SafetySector,
    SafetySectorCenter,
    SafetySectorCenterInput,
    SafetySectorData,
    SafetySectorDataInput,
    SafetySectorInput,
    SafetySectorLayerOptions,
    SafetySectorNumeric,
    SafetySectorStyle,
    SafetySectorTracePoint,
    SafetySectorTracePointInput
} from './safety-sector';

// ─── context-menu：Viewer 全局右键菜单 ──────────────────────────────────
// WmcsContextMenu：右键「复制属性/删除当前图层（动态）/ 查看位置（创建
// 点位标注经纬度高程）/ 态势标绘二级菜单 / 图上测量二级菜单（测距/测面/标点
// /标线/标面，绘制中右键结束）/ 一键清除」；customItems 支持外部自定义菜单项；
// onMenuAction 统一回调每次菜单功能点击（type 含 view-coordinate/select-shape/
// copy-coordinate/remove-current/draw-tool/clear-all/custom）；一键清除只清除
// 本菜单创建的标绘图形、图上测量与坐标点位并关闭标绘功能，不影响其他业务图层。
export { WmcsContextMenu, fetchHistoryPlots, saveSceneToServer } from './context-menu';
export { WmcsDraggablePointer } from './context-menu';
export type {
    ContextMenuCoordinate,
    WmcsContextMenuAction,
    WmcsContextMenuActionType,
    WmcsContextMenuAnnotationAction,
    WmcsContextMenuDrawAction,
    WmcsContextMenuItem,
    WmcsContextMenuOptions,
    WmcsHistoryRouteData,
    WmcsHistoryRouteLineFeature,
    WmcsHistoryRouteGroup,
    WmcsHistoryRouteItem,
    WmcsHistoryPlotItem,
    WmcsSceneData,
    DraggablePointerCoordinate,
    DraggablePointerOptions,
    DraggablePointerState
} from './context-menu';

// ─── div-indicator：地理锚点可拖拽 DIV 信息牌 ───────────────────────────
export { WmcsDivIndicator } from './div-indicator';
export type {
    DivIndicatorConnectorAnchor,
    DivIndicatorCoordinate,
    DivIndicatorEventHandler,
    DivIndicatorHorizontalAnchor,
    DivIndicatorOffset,
    DivIndicatorOptions,
    DivIndicatorState,
    DivIndicatorVerticalAnchor
} from './div-indicator';

// ─── basic-panel：地理锚点 HTML 面板 ────────────────────────────────────
// BasicPanel 保存单个面板状态；BasicPanelLayer 以一个 postRender 监听器
// 统一处理投影、锚点、视距显隐、近远缩放、事件和批量生命周期。
export { BasicPanel, BasicPanelLayer } from './basic-panel';
export type {
    BasicPanelCoordinate,
    BasicPanelAnchorPointOptions,
    BasicPanelConnectorAttach,
    BasicPanelConnectorLineStyle,
    BasicPanelConnectorOptions,
    BasicPanelDistanceRange,
    BasicPanelEvent,
    BasicPanelEventHandler,
    BasicPanelEventType,
    BasicPanelHighlightEvent,
    BasicPanelHighlightOptions,
    BasicPanelLayerOptions,
    BasicPanelOffset,
    BasicPanelOptions,
    BasicPanelPosition,
    BasicPanelScaleRange,
    BasicPanelState
} from './basic-panel';

// ─── hemisphere-radar：半球雷达范围与动态扫描面 ────────────────────────
// 原生 EllipsoidGraphics 实现半球、空心罩和方位扇区；窄扇区实体负责
// heading/pitch 扫描动画，并提供拾取、标绘和 GeoJSON 数据维护。
export { HemisphereRadarLayer } from './hemisphere-radar';
export type {
    HemisphereRadarData,
    HemisphereRadarDrawOptions,
    HemisphereRadarGeoJSONFeatureCollection,
    HemisphereRadarLayerOptions,
    HemisphereRadarMaterialType,
    HemisphereRadarPosition,
    HemisphereRadarRadii,
    HemisphereRadarScanPlaneOptions,
    HemisphereRadarSelectEvent,
    HemisphereRadarStyle,
    HemisphereRadarUpdate
} from './hemisphere-radar';

// ─── echarts-pie：锚定经纬度的 ECharts 环形饼图与屏幕距离聚合 ──────────
export { EchartsPieLayer } from './echarts-pie';
export type {
    EchartsPieDatum,
    EchartsPieLayerOptions,
    EchartsPieSegment,
    EchartsPieSelectEvent
} from './echarts-pie';

// ─── echarts-lines：Cesium 地理流线与 ECharts 动效 ─────────────────────
// 以经纬度路线为输入，投影到 Cesium 画布后使用 ECharts lines/scatter
// 绘制方向粒子、目的地散点、tooltip 和点击回调。
export { EchartsLinesLayer } from './echarts-lines';
export type {
    EchartsLinePoint,
    EchartsLineRoute,
    EchartsLinesLayerOptions,
    EchartsLinesSelectEvent
} from './echarts-lines';

// ─── draw-tool：图上测量工具（点位/线/面绘制与测距/测面） ────────────────
// DrawTool：CustomDataSource 管理实体，绘制期间右击结束；isDrawing 供
// 全局右键菜单避让；stop/clearAll/destroy 生命周期管理。
export { DrawTool } from './draw-tool';
export type {
    DrawToolCallback,
    DrawToolEventType,
    DrawToolOptions,
    DrawToolStyles,
    DrawToolType
} from './draw-tool';

// ─── grid：九级经纬度网格编码与贴地/3D 网格 ─────────────────────────────
// grid-code：GEOGRAPHIC_GRID_DEFINITIONS 级别定义、
//           getGeographicGridCode/Cell/Definition 编码查询；
// ground-grid：GroundGridLayer 贴地网格图层与样式/级别相关类型；
// grid3d：Grid3DLayer 3D 网格（水平九级剖分 + 垂直按级别边长分层，
//        支持 solid 半透明体素体与 wireframe 多层网格线框两种渲染模式）。
export {
    GEOGRAPHIC_GRID_DEFINITIONS,
    GEOGRAPHIC_LEVEL0,
    getGeographicGridCell,
    getGeographicGridCode,
    getGeographicGridDefinition,
    type GeographicGridCell,
    type GeographicGridDefinition,
    type GeographicGridDisplayLevel,
    type GeographicGridLevel,
    type GeographicLevel0Definition,
    GroundGridLayer,
    type GeographicGridLevelMode,
    type GroundGridCellToggleResult,
    type GroundGridCornerName,
    type GroundGridCornerPoint,
    type GroundGridLayerOptions,
    type GroundGridRenderLimitEvent,
    type GroundGridSelectedCell,
    type GroundGridSelectedCellInput,
    type GroundGridSelectionMode,
    type GroundGridSelectionStyle,
    type GroundGridStyle,
    Grid3DLayer,
    type Grid3DCellInfo,
    type Grid3DLayerOptions,
    type Grid3DRenderMode,
    GeographicGridImageryProvider,
    type GeographicGridImageryProviderOptions,
    type GeographicGridLevelInfo
} from './grid';

// ─── grid-instance：GPU 实例化九级网格图层（实验目录） ─────────────────
// GridInstanceLayer：视域内九级网格单元批量 GeometryInstance + per-instance
// 颜色，单个 GroundPrimitive 单次 Draw Call 绘制，不用 canvas/影像瓦片；
// 悬浮高亮、点击选中（右键清除）、选中编码标签；0~9 分级与编码规则复用
// grid-code（0 级 6°×4° 仅网格单元，1 级 30' 起逐级细分）。
export {
    GridInstanceLayer,
    type GridInstanceCell,
    type GridInstanceLayerOptions,
    type GridInstanceLevelMode
} from './grid-instance';

// ─── beidou-grid3d：GPU 实例化 3D 北斗网格体 ────────────────────────────
// BeidouGrid3DPrimitive：百万级网格体；共享单位立方体几何 + 实例化矩阵/
// 颜色属性，单次 Draw Call 渲染全部实例；RTE 相对相机坐标避免抖动；
// 屏幕空间线框恒定像素线宽 + 距离 LOD；BeidouGrid3DCell 为网格单元数据。
// createBeidouGridLevelCells：内置九级规则生成体素（对齐全球剖分线），
// 与 GroundGridLayer 经纬线像素级重合。
// buildCellsForTile：按瓦片生成体素的纯函数（仅依赖入参），供主线程或 Worker 调用。
// tile-grid：瓦片切分方案（一级格每边 16 等分 = 1/32° 瓦片），键 `${level}-${col}-${row}`。
// TileManager：瓦片调度器——按相机位置/视域半径增量加载卸载瓦片，级别切换清缓存；
// 拾取/标签/高亮统一管理，preload 空闲预加载相邻瓦片。
// createWorkerRequestCells：Worker 异步生成适配器（请求 ID 并发）；
// createGridWorker：SDK 内置瓦片生成 Worker（dist/grid-worker.js）。
export {
    autoLayerHeightForLevel,
    autoRadiusKmForHeight,
    autoRadiusUpdateNeeded,
    autoTileDivisions,
    BeidouGrid3DPrimitive,
    currentCameraHeightM,
    DEFAULT_BEIDOU_GRID_LEVEL_RANGES,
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
    gridGeometryToCells,
    gridGeometryToPoints,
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
    buildCellsForTile,
    buildFilteredCellsForTile,
    buildSchemeTileCells,
    createBeidouGridLevelCells,
    createGridWorker,
    createWorkerRequestCells,
    DEFAULT_TILE_COLUMN_COUNT,
    DEFAULT_TILE_ROW_COUNT,
    DEFAULT_TILE_SIZE_DEGREES,
    DEFAULT_TILE_SUBDIVISIONS,
    parseTileKey,
    pointInPolygon,
    tileBoundsOf,
    tileColumnRowOf,
    tileKeyAt,
    tileKeyOf,
    TILE_BASE_GRID_LEVEL,
    TileManager,
    type BeidouGrid3DCell,
    type BeidouGrid3DCellsInfo,
    type BeidouGrid3DOptions,
    type BeidouGrid3DWireframeOptions,
    type BeidouGrid3DLevelRange,
    type BeidouGrid3DPickInfo,
    type BeidouGridLevelCell,
    type BeidouGridLevelCellOptions,
    type BeidouGridTileOptions,
    type GridWorkerResponse,
    type GridCoordinate,
    type GridGeometry,
    type GridGeometryType,
    type GridHighlightGroup,
    type GridPointFilter,
    type GridQueryCell,
    type ManagedTile,
    type ParsedTileKey,
    type SceneLike,
    type TileBounds,
    type TileColumnRow,
    type TileManagerDefaultStyle,
    type TileManagerInitialView,
    type TileManagerOptions,
    type TileManagerScene,
    type TileManagerViewScene,
    type TilePickResult,
    type TileRequest,
    type VisibleFootprint
} from './beidou-grid3d';

// ─── radar：气象雷达图层 ────────────────────────────────────────────────
// RadarLayerFactory：创建/批量销毁雷达图层，提供独立二进制解析入口；
// RadarLayer：加载数据、三种渲染方式切换与 dBZ 筛选；
// RadarRenderMode：contour | gradient | raster；
// DEFAULT_RADAR_COLOR_STOPS：中国气象雷达标准反射率色阶。
export {
    createRadarLayer,
    createRadarThresholdGeoJSON,
    DEFAULT_RADAR_COLOR_STOPS,
    RadarLayer,
    RadarLayerFactory,
    RadarRenderMode
} from './radar';
export type {
    RadarGeoJSONPosition,
    RadarThresholdFeature,
    RadarThresholdFeatureCollection,
    RadarThresholdGeoJSONOptions,
    RadarThresholdProperties
} from './radar';

// ─── earth-color：地球颜色着色器 ────────────────────────────────────────
// EarthColorOptions：开关与目标颜色配置（color 的 alpha 与原始影像混合）。
export type { EarthColorOptions } from './earth-color';

// ─── quadtree：经纬度四叉树瓦片调度 ─────────────────────────────────────
// QuadtreePrimitive：参考 Cesium QuadtreePrimitive 的 LOD 调度（根瓦片
// 遍历、屏幕空间误差判据、三级加载队列、子级未就绪时先渲染祖先凑合）；
// QuadtreeTile：瓦片节点（层级/行列号/经纬度范围、子级懒加载）。
export {
    QuadtreePrimitive,
    QuadtreeTile,
    type QuadtreePrimitiveOptions,
    type QuadtreePrimitiveStats,
    type QuadtreeTileBounds,
    type QuadtreeTileState
} from './quadtree';

// ─── mask：蒙版图层 ────────────────────────────────────────────────────
// MaskLayer：整个地球的半透明蒙版，颜色与透明度实时可调；通过自定义
// Globe 材质与原始影像混合，显隐/销毁自动切换与恢复原始地球材质。
export { MaskLayer } from './mask';
export type { MaskLayerOptions } from './mask';

// ─── mask-layer-region：区域例外蒙版 ───────────────────────────────────
// MaskLayerRegion：全球显示半透明蒙版，传入的 GeoJSON 区域挖孔并保持
// 原始底图；支持 Polygon/MultiPolygon、动态更新区域、样式与生命周期。
export { MaskLayerRegion } from './mask-layer-region';
export type { MaskLayerRegionOptions } from './mask-layer-region';

// ─── geojson-mask：GeoJSON 反选遮罩图层 ────────────────────────────────
// GeoJsonMaskLayer：外框挖孔式遮罩——遮罩面覆盖地球（global）或自定义
// 外框（bounds），GeoJSON 区域（Polygon/MultiPolygon，含内环）作为孔洞
// 挖空，区域内保持原样、区域外半透明覆盖；setData / setPolygons / load
// （远程 GeoJSON）设置区域，setStyle / setColor / setOpacity /
// setOutlineColor / setOutlineOpacity / setOutlineWidth 实时改样式，
// setGlobal / setBounds / setClampToGround 重建外框与贴地方式。
export { GeoJsonMaskLayer } from './geojson-mask';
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
} from './geojson-mask';

// ─── region：区域多边形图层 ────────────────────────────────────────────
// RegionLayer：数据驱动的多边形绘制，面填充、边界线与中心名称独立渲染；
// 支持 GeoJSON、多环洞、贴地、全局样式与单区域样式覆盖。
export { RegionLayer } from './region';
export { geoJsonToRegions } from './region';
export { CHINA_CITY_BORDER_URL, CHINA_PROVINCE_BORDER_URL, loadRegionBorderGeoJSON } from './viewer-border';
export {
    DistrictShowcaseLayer
} from './district-showcase';
export type {
    DistrictShowcaseAssets,
    DistrictShowcaseBounds,
    DistrictShowcaseCenter,
    DistrictShowcaseLayerOptions,
    DistrictShowcaseLoadState,
    DistrictShowcasePart
} from './district-showcase';

// ─── statistical-cylinder：地图统计柱图 ────────────────────────────────
// 堆叠圆柱、数值标签、左键拾取，以及随地图锚点移动的时序统计浮窗。
export { StatisticalCylinderLayer } from './statistical-cylinder';
export type {
    StatisticalCylinderDatum,
    StatisticalCylinderHistoryItem,
    StatisticalCylinderLayerOptions,
    StatisticalCylinderSegment,
    StatisticalCylinderSelectEvent
} from './statistical-cylinder';

// ─── light-cone：GPU 批量光锥 ─────────────────────────────────────────
// CylinderGeometry + GeometryInstance 合批渲染，支持拾取、高亮、标绘、
// 视距显隐、数据维护与 JSON 导入导出。
export { LightConeLayer } from './light-cone';
export type {
    LightConeCollection,
    LightConeData,
    LightConeDistanceDisplayCondition,
    LightConeDrawOptions,
    LightConeEvent,
    LightConeHighlightStyle,
    LightConeLayerOptions,
    LightConePatch,
    LightConePosition,
    LightConeStyle
} from './light-cone';

// cloud-volume exports
export {
    CloudVolumeLayer,
    CloudVolumePrimitive,
    CloudVolumeTexture3D,
    DEFAULT_CLOUD_COLOR_STOPS
} from './cloud-volume';

// cloud-primitive exports
// CloudPrimitive：Mars3D CloudPrimitive 风格的单团积云图元，内部复用体积云渲染管线。
export { CloudPrimitive } from './cloud-primitive';
export type { CloudPrimitiveOptions, CloudPrimitivePosition } from './cloud-primitive';
export type {
    CloudVolumeBounds,
    CloudVolumeColorStop,
    CloudVolumeData,
    CloudVolumeDisplayOptions,
    CloudVolumeLayerOptions,
    CloudVolumePrimitiveOptions
} from './cloud-volume';

// ─── dig-box：四角点三维坐标网格 ───────────────────────────────────────
// DigBoxPrimitive：传入四个经纬度角点，按水平列/行与垂直层生成线框网格。
export {
    DigBoxPrimitive,
    createDigBoxPrimitive
} from './dig-box';
export type { DigBoxOptions, DigBoxPoint, DigBoxSceneLike } from './dig-box';
export type {
    RegionGeoJsonFeature,
    RegionGeoJsonFeatureCollection,
    RegionGeoJsonGeometry,
    RegionGeoJsonOptions,
    RegionLabelOffset,
    RegionLayerOptions,
    RegionPoint,
    RegionPolygon,
    RegionPolygonStyle
} from './region';

// ─── weather-layer：高性能气象场叠加 ────────────────────────────────────
// Worker 预处理规则网格，GPU 纹理完成填色，批量 Primitive 绘制等值线，
// BillboardCollection 绘制风羽，适合多变量同屏叠加。
export {
    WeatherLayer,
    createWeatherWorker,
    type WeatherBounds,
    type WeatherColorStop,
    type WeatherFrameOptions,
    type WeatherGrid,
    type WeatherLayerMetadata,
    type WeatherLayerOptions,
    type WeatherWindSample
} from './weather-layer';

// ─── wind-field-layer：风场图层（数据获取 + 抽稀统计） ──────────────────
// WindFieldLayer：接收规则网格 u/v 风分量数据并完成抽稀采样与风速统计，
// 当前阶段仅做数据获取（输出到控制台），可视化图元待后续接入。
export {
    WindFieldLayer,
    type WindColorStop,
    type WindFieldBounds,
    type WindFieldGrid,
    type WindFieldLayerMetadata,
    type WindFieldLayerOptions,
    type WindFieldLegendStop,
    type WindFieldSample
} from './wind-field-layer';

// ─── wind-barb-layer：风羽图层（气象风羽符号渲染） ─────────────────────
// WindBarbLayer：接收风场数据，相机自适应采样后以单 DrawCommand（GPGPU 屏幕空间符号）渲染标准气象风羽。
// 可配置风羽尺寸、密集程度、颜色/色标、采样模式、最小风速过滤等参数。
export {
    WindBarbLayer,
    type WindBarbLayerOptions,
    type WindBarbSample,
    type WindBarbLayerMetadata,
    windBarbFeathers,
    type WindBarbStandard,
    type WindBarbFeathers
} from './wind-barb-layer';

// ─── wind-barb-imagery-layer：风羽影像瓦片图层（ImageryProvider + Canvas 烘焙） ────
// WindBarbImageryLayer：把标准风羽烘焙进影像瓦片，复用 Cesium 影像金字塔的
// LOD / 瓦片缓存 / 调度，风羽真正贴地（含地形），导航期间零主线程重建。
export {
    WindBarbImageryLayer,
    WindBarbImageryProvider,
    type WindBarbImageryProviderOptions,
    type WindBarbImageryLayerOptions,
    type WindBarbImageryLayerMetadata,
    type WindBarbImageryTileStats,
    type WindBarbColorStopOption
} from './wind-barb-imagery-layer';

// ─── contour-imagery-layer：等值面图（ImageryProvider + Canvas 烘焙） ────
// ContourImageryLayer：把标量场（温度/气压/风速/降水…）画成等值面填充 + 等值线，
// 烘焙进影像瓦片，复用 Cesium 影像金字塔的 LOD / 缓存 / 调度，真正贴地（含地形）。
export {
    ContourImageryLayer,
    ContourImageryProvider,
    scalarFieldFromWindSpeed,
    scalarFieldFromFunction,
    DEFAULT_CONTOUR_RAMP,
    defaultColorStops,
    colorAt,
    parseCssColor,
    type ContourImageryProviderOptions,
    type ContourImageryLayerOptions,
    type ContourImageryLayerMetadata,
    type ContourTileStats,
    type ContourColorStop,
    type ContourRenderMode,
    type ScalarFieldGrid
} from './contour-imagery-layer';

// ─── auto-station-layer：自动站图层（远景圆角标签 / 近景点位标注） ──────
// AutoStationLayer：自动气象站点位多级细节标注，按要素图例着色，降雨（PRE_1h）
// 只是其中一个可配置要素；依据相机距离在「圆角标签 / 标签+站名 / 圆点+数值站名」
// 之间自动切换。
export {
    AutoStationLayer,
    parseAutoStationResponse,
    stationsFromRecords,
    type AutoStationApiResponse,
    type AutoStationLayerOptions,
    type AutoStationLayerStyleOptions,
    type AutoStationLegend,
    type AutoStationParseOptions,
    type AutoStationPoint,
    type AutoStationRecord,
    type AutoStationTextStyle
} from './auto-station-layer';

// ─── weather-effects：雨/雪粒子与雷电后处理天气场景 ─────────────────────
export {
    WeatherEffectsLayer,
    createWeatherEffectsDemo,
    type WeatherEffectMode,
    type WeatherEffectsOptions,
    type WeatherEffectsState,
    type WeatherEffectsViewer,
    type WeatherPrecipitationOptions,
    type WeatherThunderOptions
} from './weather-effects';

// ─── post-process-fog-layer：后处理高度雾（沿视线对雾浓度解析积分） ────────
// PostProcessStage 屏幕空间高度雾：深度反推世界坐标 → 估算高程 → 求雾层路径
// → 线性/指数浓度模型解析积分 → optical/(optical+1) 归一化混合。
export {
    PostProcessFogLayer,
    createPostProcessFogDemo,
    type PostProcessFogLayerOptions,
    type PostProcessFogLayerState,
    type PostProcessFogModel
} from './post-process-fog-layer';

// ─── rain-layer：全屏降雨（Canvas 覆盖层雨丝） ─────────────────────────
export {
    RainLayer,
    createRainDemo,
    type RainLayerOptions,
    type RainLayerState
} from './rain-layer';

// ─── particle-rain-layer：粒子系统降雨（局部区域雨滴） ────────────────
export {
    ParticleRainLayer,
    createParticleRainDemo,
    type ParticleRainBBox,
    type ParticleRainCircle,
    type ParticleRainLayerOptions,
    type ParticleRainLayerState,
    type ParticleRainRegion
} from './particle-rain-layer';

// ─── particle-snow-layer：粒子系统降雪（局部区域雪花） ────────────────
export {
    ParticleSnowLayer,
    createParticleSnowDemo,
    type ParticleSnowBBox,
    type ParticleSnowCircle,
    type ParticleSnowLayerOptions,
    type ParticleSnowLayerState,
    type ParticleSnowRegion
} from './particle-snow-layer';

// ─── lightning-layer：闪电雷击（几何主通道 + 后处理环境补光） ──────────
export {
    LightningLayer,
    createLightningDemo,
    type LightningBBox,
    type LightningCircle,
    type LightningLayerOptions,
    type LightningLayerState,
    type LightningRegion,
    type LightningStrikeInfo
} from './lightning-layer';

// ─── cloud-layer：天气云层（PostProcessStage 体积云） ──────────────────
export {
    CloudLayer,
    createCloudLayerDemo,
    type CloudLayerOptions,
    type CloudLayerState
} from './cloud-layer';

// ─── warning-area：预警面 ───────────────────────────────────────────────
// WarningAreaLayer：批量/增量管理预警多边形，支持填充、边界和中心文字样式。
export { WarningAreaLayer, WarningPolygonLayer } from './warning-area';
export type {
    WarningArea,
    WarningAreaLayerOptions,
    WarningAreaPoint,
    WarningAreaStyle,
    WarningAreaBorderStyle,
    GeoJSONPosition,
    GeoJSONPolygonCoordinates,
    GeoJSONMultiPolygonCoordinates,
    WarningAreaGeometry,
    WarningAreaFeature,
    WarningAreaFeatureCollection,
    WarningAreaGeoJSON,
    WarningAreaModify,
    GeoJSONWarningAreaStyle,
    GeoJSONWarningAreaLayerOptions
} from './warning-area';

// ─── map-marker：地图标准标注 ────────────────────────────────────────────
// MapMarkerLayer：图标 + 文字背景标注，提供完整的数据与实例生命周期管理。
export { MapMarkerLayer, MarkerLayer } from './map-marker';
export type { MapMarker, MapMarkerLayerOptions, MapMarkerStyle } from './map-marker';

// ─── imagery：默认保障底图 ──────────────────────────────────────────────
// getGuaranteeImageProvider：创建默认 WMTS 保障底图 Provider；
// GUARANTEE_WMTS_URL：底图服务地址（内网 GeoServer，外部环境需替换）。
export { GUARANTEE_WMTS_URL, getGuaranteeImageProvider } from './imagery';

// ─── plot：军事标绘 ────────────────────────────────────────────────────
// 由 cesium-plot-js 移植。每个图形为独立类，统一构造函数：
//   new 类名(cesium, viewer, style?)，实例方法 hide/show/flash/
//   startGrowthAnimation/remove/on/off；事件 drawStart/drawUpdate/
//   drawEnd/editStart/editEnd。
export {
    AssaultDirection,
    AttackArrow,
    Circle,
    Curve,
    CurvedArrow,
    DoubleArrow,
    EightCharacter,
    EightShape,
    EightShapeFactory,
    Ellipse,
    FineArrow,
    FreehandLine,
    FreehandPolygon,
    GatheringPlace,
    Lune,
    Polygon,
    Reactangle,
    SquadCombat,
    StraightArrow,
    SwallowtailAttackArrow,
    SwallowtailSquadCombat,
    Triangle
} from './plot';
export type {
    EventType,
    EventListener,
    GeometryStyle,
    GrowthAnimationOpts,
    LineStyle,
    PolygonStyle,
    State,
    VisibleAnimationOpts
} from './plot';
export type {
    EightShapeCoordinate,
    EightShapeExport,
    EightShapePoints
} from './plot';

// ─── plot：军事标绘统一管理器（PlotDrawer） ────────────────────────────
// PlotDrawer：图形创建/切换/清除/绘制开关，内置可配置的分步悬浮提示；
// PLOT_SHAPE_NAMES / LABELS / HINTS：图形清单、中文名、分步操作提示。
export {
    PLOT_SHAPE_HINTS,
    PLOT_SHAPE_LABELS,
    PLOT_SHAPE_NAMES,
    PlotDrawer,
    type PlotDrawerOptions,
    type PlotShapeName
} from './plot';
