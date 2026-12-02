<script setup lang="ts">
/**
 * GridQuery 集成测试：生成多条模拟飞行轨迹，按“轨迹 + 相机高度九级级别”只渲染轨迹经过的
 * 三维网格体素。
 *
 * - 九级级别随相机高度自动（heightToLevel），轨迹高度剖面（100~1500m）命中 H1~Hn；
 * - 默认只渲染轨迹经过的网格体素（每架飞机一种线框/填充样式）；可“叠加九级 3D 网格”
 *   并按层显示完整网格线框（叠加层 H 多选，默认仅 H1）；
 * - 左侧监控面板继续展示：瓦片 / Primitive / 生成体素 / 级别 / 相机高度 / FPS / 状态，
 *   并列出命中的网格单元信息（九级编码 / 经纬度范围 / 高程范围 / 所属航班）；
 * - 固定高亮：固定后清除 / 重建 / 级别变化都不移除；轨迹样式（边框 / 填充 颜色·透明度）实时可调。
 */
import {
    DEFAULT_TILE_MANAGER_BASE_ELEVATION,
    DEFAULT_TILE_MANAGER_CENTER,
    DEFAULT_TILE_MANAGER_LAYER_HEIGHT_RATIO,
    DEFAULT_TILE_MANAGER_LEVEL,
    DEFAULT_TILE_MANAGER_VIEW_RADIUS_KM,
    TILE_MANAGER_DEFAULT_STYLE,
    BeidouGrid3DPrimitive,
    TileManager,
    WmcsViewer,
    autoLayerHeightForLevel,
    autoRadiusKmForHeight,
    autoRadiusUpdateNeeded,
    autoTileDivisions,
    CameraInteraction,
    createGridWorker,
    createWorkerRequestCells,
    currentCameraHeightM as cameraHeightAboveGround,
    estimateMaxTiles,
    getGeographicGridCode,
    gridGeometryToCells,
    heightToLevel,
    radiusCapKmForLevel,
    tileSizeDegreesForDivisions,
    visibleFootprint as computeVisibleFootprint,
    type BeidouGrid3DCell,
    type GeographicGridLevel,
    type GridCoordinate,
    type GridGeometry,
    type GridQueryCell,
    type TilePickResult
} from '@wmcs/cesium';
import {
    Cartesian2,
    Cartesian3,
    Cartographic,
    Color,
    Math as CesiumMath,
    type Entity
} from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

// ─── 网格配置（仅第一层 H1，其余沿用 SDK 默认） ───────────────────────────
const centerLon = ref(DEFAULT_TILE_MANAGER_CENTER.longitude);
const centerLat = ref(DEFAULT_TILE_MANAGER_CENTER.latitude);
const cameraLatDeg = ref(DEFAULT_TILE_MANAGER_CENTER.latitude);
const gridLevel = ref<GeographicGridLevel>(DEFAULT_TILE_MANAGER_LEVEL);
const autoLevel = ref(true); // 自动级别（随视域）：按相机距地面高度切级
const viewRadiusKm = ref(DEFAULT_TILE_MANAGER_VIEW_RADIUS_KM); // 视域半径（km）
const radiusAuto = ref(true); // 视域半径随相机高度自动变化
const radiusCapKm = computed(() => radiusCapKmForLevel(gridLevel.value));
/** 本页线框透明度：默认网格须清晰可见（0.3 在暗色底图上几乎不可见，用户报“不显示第一层”）。 */
const GRID_WIREFRAME_OPACITY = 0.7;

/** 屏幕可见地面足迹（来自 SDK visibleFootprint）。 */
function getVisibleFootprint(): { longitude: number; latitude: number; radiusM: number } {
    if (!map) {
        return { longitude: centerLon.value, latitude: centerLat.value, radiusM: 0 };
    }
    return computeVisibleFootprint(map.viewer.scene, {
        longitude: centerLon.value,
        latitude: centerLat.value
    });
}

/** 随高度刷新自动半径（来自 SDK autoRadiusKmForHeight；相对变化 >8% 才更新）。 */
function updateAutoRadius(): void {
    if (!radiusAuto.value) return;
    const next = autoRadiusKmForHeight(
        cameraHeightM.value,
        getVisibleFootprint().radiusM,
        radiusCapKm.value
    );
    if (!autoRadiusUpdateNeeded(viewRadiusKm.value, next)) return;
    viewRadiusKm.value = next;
}

/** 相机距地面高度（米，来自 SDK）：椭球面高度减去地形高度。 */
function currentCameraHeightM(): number {
    if (!map) return 0;
    return cameraHeightAboveGround(map.viewer.scene);
}

/** 随视域自动切级：级别变化后由 watch(gridLevel) 触发瓦片重建（叠加网格随相机；高亮独立固定不受影响）。 */
function updateAutoLevel(): void {
    if (!autoLevel.value || !map) return;
    const level = heightToLevel(currentCameraHeightM(), gridLevel.value);
    if (level !== gridLevel.value) gridLevel.value = level;
}

const baseElevation = DEFAULT_TILE_MANAGER_BASE_ELEVATION; // 抬升（米，构造固定）
const layerHeightRatio = ref(DEFAULT_TILE_MANAGER_LAYER_HEIGHT_RATIO);
/** 生效层高（米，来自 SDK autoLayerHeightForLevel）：层高 = 本级格边长 × 比例。 */
const effectiveLayerHeight = computed(() =>
    autoLayerHeightForLevel(gridLevel.value, layerHeightRatio.value)
);

/** 瓦片尺寸（一级格每边等分份数，随九级级别变化）。 */
const tileSizeDegrees = computed(() =>
    tileSizeDegreesForDivisions(autoTileDivisions(gridLevel.value))
);
const viewMaxTiles = computed(() =>
    estimateMaxTiles(cameraLatDeg.value, viewRadiusKm.value, tileSizeDegrees.value)
);

// ─── 运行状态 ──────────────────────────────────────────────────────────────
const tileCount = ref(0);
const primitiveCount = ref(0);
/** 生成体素：优先取独立高亮 primitive 的体素数（轨迹命中格），否则取叠加网格管理器。 */
const cellCount = computed(() =>
    highlightCellCount.value > 0 ? highlightCellCount.value : (manager?.cellCount ?? 0)
);
const fps = ref(0);
const cameraHeightM = ref(0);
const workerActive = ref(false);
const status = ref('初始化…');

/** 模拟飞行轨迹：完整轨迹（含高程，画 3D 折线）+ 高亮几何（不含高程，整列覆盖 H1）+ 样式。 */
interface FlightTrajectory {
    id: string;
    name: string;
    color: string;
    geometry: GridGeometry;
    highlightGeometry: GridGeometry;
    /** 线框透明度（0~1）。 */
    edgeOpacity: number;
    /** 填充颜色（与轨迹边框色独立控制）。 */
    fillColor: string;
    /** 填充透明度（0~1）。 */
    fillOpacity: number;
}

/** 命中表格项：网格单元 + 可选所属飞机。 */
interface HitCellItem {
    cell: GridQueryCell;
    flight?: FlightTrajectory;
}

const mapElement = ref<HTMLElement>();

/** 命中的 H1 网格单元信息（应用几何查询/飞行高亮后填充）。 */
const hitCells = ref<HitCellItem[]>([]);

// ─── 模拟飞行轨迹 ──────────────────────────────────────────────────────────
/** 当前已生成的模拟飞行轨迹。 */
const simulatedFlights = ref<FlightTrajectory[]>([]);
/** 是否已应用飞行网格高亮（级别/层高变化时按组重算）。 */
const flightsApplied = ref(false);
/** 是否叠加完整九级 3D 网格（关 = 只渲染轨迹经过的网格体素；开 = 额外叠加完整网格线框）。 */
const overlayGrid = ref(false);
/** 叠加完整网格时显示的层（默认仅 H1；其余层只显命中体素）。 */
const showGridLayers = ref<number[]>([1]);
/** 可选的叠加显示层（H1~Hn，n = min(飞行最大层, 叠加显示上限)）。 */
const layerOptions = computed(() =>
    Array.from(
        { length: Math.min(flightMaxLayerState.value, MAX_OVERLAY_LAYERS) },
        (_, i) => i + 1
    )
);
/** 是否已固定高亮（固定后清除/重建/级别变化不移除）。 */
const highlightPinned = ref(false);
/** 手动高亮级别：0 = 自动随相机；1~9 = 固定该级别（切换后自动固定，等效点击固定高亮）。 */
const highlightLevelManual = ref<number>(0);
/** 独立高亮 primitive 的体素数（监控面板"生成体素"）。 */
const highlightCellCount = ref(0);
/** 地图上已绘制的轨迹折线实体。 */
const flightEntities: Entity[] = [];

let map: WmcsViewer | undefined;
let manager: TileManager | undefined;
let worker: Worker | undefined;
let interaction: CameraInteraction | undefined;
let removePostRenderListener: (() => void) | undefined;
let lastFrameStamp = 0;
let lastMonitorStamp = 0;
let fpsAccumulator = 0;
let fpsSamples = 0;
/** 独立高亮 primitive：轨迹命中格，固定级别（不随相机级别变化）。 */
let highlightPrimitive: BeidouGrid3DPrimitive | undefined;
/** 高亮 primitive 的每架飞机分组（样式重套用）。 */
let highlightFlightGroups: Array<{
    indices: number[];
    color: string;
    opacity: number;
    fillColor: string;
    fillOpacity: number;
}> = [];
/** 高亮 primitive 的体素（拾取反查用；索引与 primitive 实例一致）。 */
let highlightPrimitiveCells: BeidouGrid3DCell[] = [];
/** 高亮 primitive 每格所属航班列表（索引与 highlightPrimitiveCells 一致；同格可多航班）。 */
let highlightPrimitiveFlights: Array<FlightTrajectory[]> = [];

// ─── 鼠标拾取（悬浮/点击高亮 + 网格信息） ─────────────────────────────────
/** 悬浮/点击拾取到的网格信息（面板展示）。 */
interface PickedGridInfo {
    /** 命中来源：叠加 3D 网格 或 轨迹高亮网格。 */
    source: 'grid' | 'highlight';
    /** 九级编码（含层 H）。 */
    code: string;
    /** 经纬度范围。 */
    west: number;
    south: number;
    east: number;
    north: number;
    /** 高程范围（米）。 */
    bottom: number;
    top: number;
    /** 层号。 */
    layer: number;
    /** 所属航班列表（高亮网格才有；同格可多航班）。 */
    flights: FlightTrajectory[];
    /** 3D 网格格内的高亮网格内容（点击叠加网格时，可能多个）。 */
    highlightInside: PickedGridInfo[];
}
/** 拾取结果（含高亮 primitive 实例下标 / TileManager pick）。 */
interface PickHit {
    info: PickedGridInfo;
    /** 高亮 primitive 实例下标（source=highlight）。 */
    highlightIndex?: number;
    /** TileManager 拾取结果（source=grid）。 */
    gridPick?: TilePickResult;
}
/** 当前悬浮高亮（鼠标位置对应）。 */
let hoverHit: PickHit | undefined;
/** 当前点击选中的高亮（持久显示）。 */
let selectedHit: PickHit | undefined;
/** 独立悬浮高亮 primitive：仅包含悬浮格，白色边框（不依赖 setCellsEdgeColor 更新）。 */
let hoverPickPrimitive: BeidouGrid3DPrimitive | undefined;
/** 独立选中高亮 primitive：仅包含选中格，红色边框。 */
let selectedPickPrimitive: BeidouGrid3DPrimitive | undefined;
/** 悬浮高亮颜色（白色，区分于轨迹各色）。 */
const PICK_HOVER_COLOR = '#ffffff';
/** 悬浮高亮边框透明度。 */
const PICK_HOVER_ALPHA = 1;
/** 点击选中高亮颜色（红色）。 */
const PICK_SELECTED_COLOR = '#ff0000';
/** 点击选中高亮边框透明度。 */
const PICK_SELECTED_ALPHA = 1;
/** 悬浮拾取节流（ms）。 */
const PICK_THROTTLE_MS = 60;
let lastPickTime = 0;
let removeCanvasMove: (() => void) | undefined;
let removeCanvasClick: (() => void) | undefined;
/** 点击选中的网格信息（面板展示）。 */
const pickedInfo = ref<PickedGridInfo | undefined>();

const cameraHeightLabel = computed(() =>
    cameraHeightM.value >= 1000
        ? `${(cameraHeightM.value / 1000).toFixed(1)} km`
        : `${Math.round(cameraHeightM.value)} m`
);

/** 构造 TileManager（仅 H1，层数固定）。 */
function ensureManager(): void {
    if (!map) return;
    manager?.destroy();
    manager = undefined;
    worker?.terminate();
    worker = undefined;
    workerActive.value = false;
    try {
        worker = createGridWorker();
        manager = new TileManager({
            scene: map.viewer.scene,
            requestCells: createWorkerRequestCells(worker),
            viewRadiusMeters: viewRadiusKm.value * 1000,
            maxTiles: viewMaxTiles.value,
            tileSizeDegrees: tileSizeDegrees.value,
            merged: true,
            layers: [1], // 只显示第一层 H1
            baseElevation,
            layerHeight: effectiveLayerHeight.value,
            // 基底填充透明度默认 0（只显示线框）；线框显式开启（primitive 默认 show=false）；
            // 命中体素经 setPointHighlight 加高亮填充色。
            color: TILE_MANAGER_DEFAULT_STYLE.fillColor,
            highlightColor: TILE_MANAGER_DEFAULT_STYLE.highlightColor,
            primitiveOptions: {
                opacity: TILE_MANAGER_DEFAULT_STYLE.fillOpacity,
                wireframe: {
                    show: true,
                    color: TILE_MANAGER_DEFAULT_STYLE.wireframeColor,
                    width: TILE_MANAGER_DEFAULT_STYLE.wireframeWidth,
                    opacity: GRID_WIREFRAME_OPACITY
                }
            },
            onTileCountChange: (count) => {
                tileCount.value = count;
                primitiveCount.value = manager?.primitiveCount ?? 0;
            }
        });
        workerActive.value = true;
    } catch (error) {
        console.warn('[GridQuery] Worker 创建失败，回退同步生成：', error);
        workerActive.value = false;
        manager = new TileManager({
            scene: map.viewer.scene,
            viewRadiusMeters: viewRadiusKm.value * 1000,
            maxTiles: viewMaxTiles.value,
            tileSizeDegrees: tileSizeDegrees.value,
            merged: true,
            layers: [1],
            baseElevation,
            layerHeight: effectiveLayerHeight.value,
            color: TILE_MANAGER_DEFAULT_STYLE.fillColor,
            highlightColor: TILE_MANAGER_DEFAULT_STYLE.highlightColor,
            primitiveOptions: {
                opacity: TILE_MANAGER_DEFAULT_STYLE.fillOpacity,
                wireframe: {
                    show: true,
                    color: TILE_MANAGER_DEFAULT_STYLE.wireframeColor,
                    width: TILE_MANAGER_DEFAULT_STYLE.wireframeWidth,
                    opacity: GRID_WIREFRAME_OPACITY
                }
            },
            onTileCountChange: (count) => {
                tileCount.value = count;
                primitiveCount.value = manager?.primitiveCount ?? 0;
            }
        });
    }
    // 默认不显示 3D 网格（不管哪层），也暂停瓦片生成（不加载任何瓦片）；生成轨迹并渲染后才加载。
    manager.setPaused(true);
    manager.setShow(false);
    syncManager();
    manager.preload();
    // 重建后重新套用当前模式：独立高亮 primitive + 叠加网格。
    if (flightsApplied.value && simulatedFlights.value.length > 0) {
        buildHighlightPrimitive(effectiveHighlightLevel());
        refreshHitTable(effectiveHighlightLevel());
        applyOverlayGrid();
    }
}

/** 按当前“屏幕可见地面足迹”调度瓦片。 */
function syncManager(): void {
    if (!map || !manager) return;
    const footprint = getVisibleFootprint();
    manager.update(footprint.longitude, footprint.latitude, gridLevel.value);
}

function onCameraMoveEnd(): void {
    try {
        updateAutoLevel();
        syncManager();
        manager?.preload();
    } catch (error) {
        console.error('[GridQuery] 相机回调失败：', error);
    }
}

function flyToCenter(animated: boolean): void {
    if (!map) return;
    const view = {
        destination: Cartesian3.fromDegrees(centerLon.value, centerLat.value, 2200),
        orientation: {
            heading: 0,
            pitch: -CesiumMath.toRadians(60),
            roll: 0
        }
    };
    if (animated) {
        void map.viewer.camera.flyTo({ ...view, duration: 0.8 });
    } else {
        map.viewer.camera.setView(view);
    }
}

function onPostRender(): void {
    try {
        const now = performance.now();
        if (lastFrameStamp > 0) {
            fpsAccumulator += now - lastFrameStamp;
            fpsSamples += 1;
        }
        lastFrameStamp = now;
        if (now - lastMonitorStamp >= 500) {
            lastMonitorStamp = now;
            if (fpsSamples > 0) {
                fps.value = Math.round(1000 / (fpsAccumulator / fpsSamples));
                fpsAccumulator = 0;
                fpsSamples = 0;
            }
            cameraHeightM.value = currentCameraHeightM();
            if (map) {
                const carto = map.viewer.camera.positionCartographic;
                if (carto) cameraLatDeg.value = CesiumMath.toDegrees(carto.latitude);
            }
            primitiveCount.value = manager?.primitiveCount ?? 0;
            updateAutoLevel();
            updateAutoRadius();
        }
    } catch (error) {
        console.error('[GridQuery] postRender 失败：', error);
    }
}

onMounted(() => {
    if (!mapElement.value) return;
    map = new WmcsViewer(mapElement.value, { navigation: true });
    // OIT 半透明管线会干扰 scene.pickPosition 的深度采样（有 translucent 命令时
    // 拾取结果落回地形/错误深度）；本页半透明元素少、禁用后视觉无差异，故禁用。
    // 注：cesium 1.124 运行时存在 useOIT，但 @cesium/engine 的 Scene 类型未声明，此处断言。
    (map.viewer.scene as unknown as { useOIT: boolean }).useOIT = false;
    (window as any).__gqViewer = map.viewer;
    interaction = new CameraInteraction(map.viewer, mapElement.value);
    flyToCenter(false);
    updateAutoRadius();
    ensureManager();
    map.viewer.camera.moveEnd.addEventListener(onCameraMoveEnd);
    removePostRenderListener = map.viewer.scene.postRender.addEventListener(onPostRender);
    // 拾取交互：悬浮高亮 + 点击选中（挂在地图 canvas 上）。
    const canvas = map.viewer.canvas;
    canvas.addEventListener('mousemove', onCanvasMove);
    canvas.addEventListener('click', onCanvasClick);
    removeCanvasMove = () => canvas.removeEventListener('mousemove', onCanvasMove);
    removeCanvasClick = () => canvas.removeEventListener('click', onCanvasClick);
});

// ─── 运行状态 ──────────────────────────────────────────────────────────────
const parseError = ref('');
const filterActive = ref(false);
/** 网格整体显隐（关闭网格按钮）。 */
const gridVisible = ref(true);

/** 去重网格单元（按 编码 + 层）。 */
function dedupeCells(cells: GridQueryCell[]): GridQueryCell[] {
    const seen = new Set<string>();
    const result: GridQueryCell[] = [];
    for (const cell of cells) {
        const key = `${cell.code}:${cell.layer}`;
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(cell);
    }
    return result;
}

/** 清除高亮：恢复默认（不显示 3D 网格，同时清除飞行轨迹与折线）；若已固定高亮则不清除。 */
function clearFilter(): void {
    if (highlightPinned.value) {
        status.value = '高亮已固定（固定后清除/重建不移除），请先解锁';
        return;
    }
    destroyHighlightPrimitive();
    destroyPickPrimitives();
    manager?.setPaused(true); // 暂停生成：默认不加载任何瓦片
    manager?.setShow(false); // 恢复默认：不显示 3D 网格
    manager?.clearCellEdgeHighlight();
    hitCells.value = [];
    filterActive.value = false;
    flightsApplied.value = false;
    flightMaxLayerState.value = 1;
    showGridLayers.value = [1];
    clearFlightPolylines();
    simulatedFlights.value = [];
    parseError.value = '';
    selectedHit = undefined;
    hoverHit = undefined;
    pickedInfo.value = undefined;
    status.value = '已清除（恢复默认：不显示网格）';
}

/** 切换网格整体显隐（关闭网格按钮：叠加网格与独立高亮一起切换）。 */
function toggleGrid(): void {
    gridVisible.value = !gridVisible.value;
    manager?.setShow(gridVisible.value);
    highlightPrimitive?.setShow(gridVisible.value);
    status.value = gridVisible.value ? '网格已显示' : '网格已关闭';
}

// ─── 模拟飞行轨迹 ──────────────────────────────────────────────────────────
/**
 * 模拟一条飞行轨迹：折线分段（默认 10 段），高度剖面为爬升→巡航→下降（正弦），
 * 高亮几何去掉高程（整列覆盖 H1，展示飞机经过的网格列）。
 */
function simulateFlight(
    id: string,
    name: string,
    color: string,
    from: { lon: number; lat: number },
    to: { lon: number; lat: number },
    segments = 10
): FlightTrajectory {
    const coords: GridCoordinate[] = [];
    const highlightCoords: GridCoordinate[] = [];
    for (let i = 0; i <= segments; i += 1) {
        const t = i / segments;
        const lon = from.lon + (to.lon - from.lon) * t;
        const lat = from.lat + (to.lat - from.lat) * t;
        // 低空~中空模拟：100 ~ 1500 m（正弦剖面），覆盖 H1 及更高高度层。
        const h = Math.round(100 + 1400 * Math.sin(Math.PI * t));
        coords.push([lon, lat, h]);
        highlightCoords.push([lon, lat]);
    }
    return {
        id,
        name,
        color,
        geometry: { type: 'line', coordinates: coords },
        highlightGeometry: { type: 'line', coordinates: highlightCoords },
        edgeOpacity: 0.9,
        fillColor: color,
        fillOpacity: 0.4
    };
}

/** 默认模拟航线（围绕中心 116.4/39.9 的小区域，保证在当前视域内）。 */
const FLIGHT_ROUTES = [
    { id: 'f1', name: '航班 CZ8811', color: '#ff9500', from: { lon: 116.36, lat: 39.88 }, to: { lon: 116.44, lat: 39.92 } },
    { id: 'f2', name: '航班 MU5212', color: '#ff3b6b', from: { lon: 116.38, lat: 39.92 }, to: { lon: 116.44, lat: 39.86 } },
    { id: 'f3', name: '航班 CA1821', color: '#3bd6ff', from: { lon: 116.36, lat: 39.9 }, to: { lon: 116.44, lat: 39.9 } },
    { id: 'f4', name: '航班 HU7805', color: '#b18cff', from: { lon: 116.4, lat: 39.86 }, to: { lon: 116.4, lat: 39.94 } }
];

/** 生成多条模拟飞行轨迹并绘制折线。 */
function generateFlights(): void {
    simulatedFlights.value = FLIGHT_ROUTES.map((route) =>
        simulateFlight(route.id, route.name, route.color, route.from, route.to)
    );
    drawFlightPolylines();
    flightsApplied.value = false;
    status.value = `已生成 ${simulatedFlights.value.length} 条模拟飞行轨迹`;
}

/** 在地图上绘制飞行轨迹折线（含高程，3D 折线）。 */
function drawFlightPolylines(): void {
    clearFlightPolylines();
    if (!map) return;
    for (const flight of simulatedFlights.value) {
        const positions = flight.geometry.coordinates.map(([lon, lat, h]) =>
            Cartesian3.fromDegrees(lon, lat, h ?? 0)
        );
        const lineColor = Color.fromCssColorString(flight.color).withAlpha(0.9);
        const entity = map.viewer.entities.add({
            polyline: {
                positions,
                width: 3,
                material: lineColor,
                // 网格体素的深度命令（写深度）会遮挡穿过体素内部的折线，
                // 即使填充透明也会被"看不见的面"挡住——用同色 depthFailMaterial
                // 在深度测试失败处同样绘制，轨迹线完整可见、不被网格遮挡。
                depthFailMaterial: lineColor
            }
        });
        flightEntities.push(entity);
    }
}

/** 移除地图上的全部轨迹折线。 */
function clearFlightPolylines(): void {
    if (!map) return;
    for (const entity of flightEntities) {
        map.viewer.entities.remove(entity);
    }
    flightEntities.length = 0;
}

/** 飞行高亮的最大层数（覆盖轨迹最高高度：1500m ÷ 最细级层高；生成端过滤后体素量可控）。 */
const MAX_FLIGHT_LAYERS = 500;
/** 叠加面板显示的层数上限（细级别层数极多，叠加完整网格只对较粗级别有意义）。 */
const MAX_OVERLAY_LAYERS = 10;

/** 当前已应用飞行高亮的层数（用于面板显示）。 */
const flightMaxLayerState = ref(1);

/** 指定级别的层高（米）：层高 = 本级格边长 × 比例。 */
function layerHeightOf(level: GeographicGridLevel): number {
    return autoLayerHeightForLevel(level, layerHeightRatio.value);
}

/** 当前生效的高亮级别：手动选择（1~9）则固定该级别，否则随相机级别。 */
function effectiveHighlightLevel(): GeographicGridLevel {
    if (highlightLevelManual.value >= 1 && highlightLevelManual.value <= 9) {
        return highlightLevelManual.value as GeographicGridLevel;
    }
    return gridLevel.value;
}

/** 轨迹最高高度对应层数（按指定级别层高；封顶 MAX_FLIGHT_LAYERS）。 */
function flightMaxLayer(level: GeographicGridLevel): number {
    let maxH = 0;
    for (const flight of simulatedFlights.value) {
        for (const coord of flight.geometry.coordinates) {
            maxH = Math.max(maxH, coord[2] ?? 0);
        }
    }
    if (maxH <= baseElevation) return 1;
    return Math.max(
        1,
        Math.min(MAX_FLIGHT_LAYERS, Math.ceil((maxH - baseElevation) / layerHeightOf(level)))
    );
}

/** 重建独立高亮 primitive：指定级别（固定）的轨迹命中格，每架飞机独立线框/填充样式。 */
function buildHighlightPrimitive(level: GeographicGridLevel): void {
    destroyHighlightPrimitive();
    if (!map || simulatedFlights.value.length === 0) return;
    const maxLayer = flightMaxLayer(level);
    const layers = Array.from({ length: maxLayer }, (_, i) => i + 1);
    const cells: BeidouGrid3DCell[] = [];
    const groups: Array<{
        indices: number[];
        color: string;
        opacity: number;
        fillColor: string;
        fillOpacity: number;
    }> = [];
    // 每格所属航班列表（索引与 cells 一致；同格可被多航班经过）。
    const cellFlights: FlightTrajectory[][] = [];
    const cellKeyToIndex = new Map<string, number>();
    const seen = new Set<string>();
    for (const flight of simulatedFlights.value) {
        const flightCells = gridGeometryToCells(
            flight.geometry,
            level,
            layers,
            baseElevation,
            layerHeightOf(level)
        );
        const indices: number[] = [];
        for (const cell of dedupeCells(flightCells)) {
            const key = `${cell.west}:${cell.south}:${cell.layer}`;
            if (seen.has(key)) continue; // 跨飞机同格：后组覆盖前组（样式），航班列表追加
            seen.add(key);
            const idx = cells.length;
            cellKeyToIndex.set(key, idx);
            indices.push(idx);
            cells.push(cell as unknown as BeidouGrid3DCell);
            cellFlights.push([flight]);
        }
        groups.push({
            indices,
            color: flight.color,
            opacity: flight.edgeOpacity,
            fillColor: flight.fillColor,
            fillOpacity: flight.fillOpacity
        });
        // 本航班经过的格（含被先前航班占用、样式被覆盖的同格）也追加航班记录。
        for (const cell of dedupeCells(flightCells)) {
            const key = `${cell.west}:${cell.south}:${cell.layer}`;
            const idx = cellKeyToIndex.get(key);
            const cellFlight = idx !== undefined ? cellFlights[idx] : undefined;
            if (cellFlight && !cellFlight.includes(flight)) {
                cellFlight.push(flight);
            }
        }
    }
    highlightFlightGroups = groups;
    if (cells.length === 0) return;
    // 保存体素与所属航班（拾取反查/信息展示用；索引与 primitive 实例一致）。
    highlightPrimitiveCells = cells;
    highlightPrimitiveFlights = cellFlights;
    highlightPrimitive = new BeidouGrid3DPrimitive(cells, {
        scene: map.viewer.scene as never,
        opacity: 0, // 基底填充 0（只显示线框）
        wireframe: {
            show: true,
            color: TILE_MANAGER_DEFAULT_STYLE.wireframeColor,
            width: TILE_MANAGER_DEFAULT_STYLE.wireframeWidth,
            opacity: GRID_WIREFRAME_OPACITY
        }
    });
    map.viewer.scene.primitives.add(highlightPrimitive);
    highlightCellCount.value = cells.length;
    applyHighlightStyles();
}

/** 仅重套高亮 primitive 的样式（边框/填充颜色与透明度，不重建体素）。 */
function applyHighlightStyles(): void {
    if (!highlightPrimitive) return;
    const edgeGroups = highlightFlightGroups
        .filter((g) => g.indices.length > 0)
        .map((g) => ({ indices: g.indices, color: g.color, alpha: g.opacity }));
    highlightPrimitive.setCellsEdgeColorGroups(edgeGroups);
    const fillGroups = highlightFlightGroups
        .filter((g) => g.indices.length > 0 && g.fillOpacity > 0)
        .map((g) => ({ indices: g.indices, color: g.fillColor, alpha: g.fillOpacity }));
    if (fillGroups.length > 0) highlightPrimitive.setCellsColorGroups(fillGroups);
}

/** 销毁独立高亮 primitive。 */
function destroyHighlightPrimitive(): void {
    if (highlightPrimitive) {
        if (map) map.viewer.scene.primitives.remove(highlightPrimitive);
        highlightPrimitive.destroy();
        highlightPrimitive = undefined;
    }
    highlightFlightGroups = [];
    highlightPrimitiveCells = [];
    highlightPrimitiveFlights = [];
    highlightCellCount.value = 0;
}

/** 按指定级别重算命中表格（去重 + 每格带飞机标识）。 */
function refreshHitTable(level: GeographicGridLevel): void {
    const maxLayer = flightMaxLayer(level);
    const layers = Array.from({ length: maxLayer }, (_, i) => i + 1);
    const items: HitCellItem[] = [];
    for (const flight of simulatedFlights.value) {
        const cells = gridGeometryToCells(
            flight.geometry,
            level,
            layers,
            baseElevation,
            layerHeightOf(level)
        );
        for (const cell of dedupeCells(cells)) {
            items.push({ cell, flight });
        }
    }
    hitCells.value = items;
    flightMaxLayerState.value = maxLayer;
}

// ─── 鼠标拾取：悬浮/点击高亮 + 网格信息 ────────────────────────────────────
/** 通过相机射线反查鼠标下的体素（叠加网格 → 高亮网格两级）。 */
function pickHitAtScreen(windowPos: Cartesian2): PickHit | undefined {
    if (!map) return undefined;
    const scene = map.viewer.scene;
    // 1) 高亮 primitive 命中优先（更精确：逐格反查）。
    const picked = scene.pickPosition(windowPos);
    if (picked) {
        const carto = Cartographic.fromCartesian(picked);
        const lon = CesiumMath.toDegrees(carto.longitude);
        const lat = CesiumMath.toDegrees(carto.latitude);
        const height = carto.height;
        const hl = findHighlightCellAt(lon, lat, height);
        if (hl) return hl;
        // 2) 叠加网格命中（TileManager.pickAt 按经纬度+高度反查）。
        const gridPick = manager?.pickAt(lon, lat, height);
        if (gridPick) {
            const cell = gridPick.cell;
            const gridInfo: PickedGridInfo = {
                source: 'grid',
                code: gridPick.code,
                west: cell.west,
                south: cell.south,
                east: cell.east,
                north: cell.north,
                bottom: cell.bottom,
                top: cell.top,
                layer: cell.layer,
                flights: [],
                highlightInside: []
            };
            // 3D 网格格内若也是轨迹命中格（高亮级别 ≠ 叠加级别时按经纬度范围反查），
            // 收集格内全部高亮网格内容及其信息（可能多个）。
            gridInfo.highlightInside = findHighlightCellsInGrid(
                cell.west,
                cell.south,
                cell.east,
                cell.north
            );
            return { info: gridInfo, gridPick };
        }
    }
    return undefined;
}

/** 按经纬度范围反查高亮 primitive 中的格（用于"叠加格内高亮内容"；返回全部命中）。 */
function findHighlightCellsInGrid(
    west: number,
    south: number,
    east: number,
    north: number
): PickedGridInfo[] {
    const cells = highlightPrimitiveCells;
    const results: PickedGridInfo[] = [];
    for (let i = 0; i < cells.length; i += 1) {
        const cell = cells[i];
        if (!cell) continue;
        // 叠加格范围与高亮格范围有交叠即视为"格内高亮内容"（高亮格可小于叠加格）。
        const overlap =
            cell.west < east &&
            cell.east > west &&
            cell.south < north &&
            cell.north > south;
        if (!overlap) continue;
        const level = effectiveHighlightLevel();
        const layer = Math.max(
            1,
            Math.round((cell.bottom - baseElevation) / layerHeightOf(level)) + 1
        );
        const codeLon = (cell.west + cell.east) / 2;
        const codeLat = (cell.south + cell.north) / 2;
        results.push({
            source: 'highlight',
            code: `${getGeographicGridCode(codeLon, codeLat, level)}H${layer}`,
            west: cell.west,
            south: cell.south,
            east: cell.east,
            north: cell.north,
            bottom: cell.bottom,
            top: cell.top,
            layer,
            flights: [...(highlightPrimitiveFlights[i] ?? [])],
            highlightInside: []
        });
    }
    return results;
}

/** 高亮 primitive 逐格反查（经纬度 + 高度范围）。 */
function findHighlightCellAt(
    lon: number,
    lat: number,
    height: number
): PickHit | undefined {
    const cells = highlightPrimitiveCells;
    for (let i = 0; i < cells.length; i += 1) {
        const cell = cells[i];
        if (!cell) continue;
        if (
            lon >= cell.west &&
            lon < cell.east &&
            lat >= cell.south &&
            lat < cell.north &&
            height >= cell.bottom &&
            height < cell.top
        ) {
            const flights = [...(highlightPrimitiveFlights[i] ?? [])];
            const level = effectiveHighlightLevel();
            const layer = Math.max(
                1,
                Math.round((cell.bottom - baseElevation) / layerHeightOf(level)) + 1
            );
            const codeLon = (cell.west + cell.east) / 2;
            const codeLat = (cell.south + cell.north) / 2;
            return {
                info: {
                    source: 'highlight',
                    code: `${getGeographicGridCode(codeLon, codeLat, level)}H${layer}`,
                    west: cell.west,
                    south: cell.south,
                    east: cell.east,
                    north: cell.north,
                    bottom: cell.bottom,
                    top: cell.top,
                    layer,
                    flights,
                    highlightInside: []
                },
                highlightIndex: i
            };
        }
    }
    return undefined;
}

/** 应用悬浮/点击高亮：选中优先，其次悬浮（各自独立 primitive 显示边框）。 */
function applyPickHighlight(): void {
    // 叠加网格：恢复默认线框。
    manager?.clearCellEdgeHighlight();
    if (highlightPrimitive) applyHighlightStyles();
    // 独立悬浮/选中 primitive：按当前 hit 重建（创建时设置边框色，稳定生效）。
    renderPickPrimitive('hover');
    renderPickPrimitive('selected');
    // 叠加网格格：悬浮/选中用 manager 边框高亮（已验证生效）。
    if (hoverHit?.info.source === 'grid' && hoverHit.gridPick) {
        manager?.setCellEdgeHighlight(hoverHit.gridPick, PICK_HOVER_COLOR, PICK_HOVER_ALPHA);
    }
    if (selectedHit?.info.source === 'grid' && selectedHit.gridPick) {
        manager?.setCellEdgeHighlight(selectedHit.gridPick, PICK_SELECTED_COLOR, PICK_SELECTED_ALPHA);
    }
}

/** 渲染独立悬浮/选中高亮 primitive（仅包含对应格，边框色创建时设置）。 */
function renderPickPrimitive(kind: 'hover' | 'selected'): void {
    const isHover = kind === 'hover';
    const hit = isHover ? hoverHit : selectedHit;
    let primitive = isHover ? hoverPickPrimitive : selectedPickPrimitive;
    const color = isHover ? PICK_HOVER_COLOR : PICK_SELECTED_COLOR;
    const alpha = isHover ? PICK_HOVER_ALPHA : PICK_SELECTED_ALPHA;
    // eslint-disable-next-line no-console
    console.log('[GridQuery renderPick]', { kind, hitSource: hit?.info.source, hlIdx: hit?.highlightIndex });
    // 只对高亮 primitive 格做独立边框显示；叠加格走 manager.setCellEdgeHighlight。
    if (!hit || hit.info.source !== 'highlight' || hit.highlightIndex === undefined) {
        if (primitive) {
            if (map) map.viewer.scene.primitives.remove(primitive);
            primitive.destroy();
            primitive = undefined;
            if (isHover) hoverPickPrimitive = undefined;
            else selectedPickPrimitive = undefined;
        }
        return;
    }
    const cell = highlightPrimitiveCells[hit.highlightIndex];
    if (!cell) return;
    if (!primitive) {
        primitive = new BeidouGrid3DPrimitive([cell], {
            scene: map?.viewer.scene as never,
            opacity: 0,
            wireframe: {
                show: true,
                color,
                width: TILE_MANAGER_DEFAULT_STYLE.wireframeWidth + 1,
                opacity: alpha
            }
        });
        map?.viewer.scene.primitives.add(primitive);
        if (isHover) hoverPickPrimitive = primitive;
        else selectedPickPrimitive = primitive;
    } else {
        primitive.setCells([cell]);
    }
}

/** 销毁独立悬浮/选中高亮 primitive。 */
function destroyPickPrimitives(): void {
    for (const primitive of [hoverPickPrimitive, selectedPickPrimitive]) {
        if (primitive && map) map.viewer.scene.primitives.remove(primitive);
        primitive?.destroy();
    }
    hoverPickPrimitive = undefined;
    selectedPickPrimitive = undefined;
}

/** 两个拾取命中是否指向同一格。 */
function samePickHit(a: PickHit | undefined, b: PickHit | undefined): boolean {
    if (!a || !b) return false;
    if (a.info.source !== b.info.source) return false;
    if (a.info.source === 'highlight') {
        return a.highlightIndex === b.highlightIndex;
    }
    return a.gridPick?.key === b.gridPick?.key && a.gridPick?.index === b.gridPick?.index;
}

/** 清除悬浮高亮（保留点击选中）。 */
function clearHoverHit(): void {
    if (!hoverHit) return;
    hoverHit = undefined;
    applyPickHighlight();
}

/** 鼠标移动：节流拾取 + 悬浮高亮。 */
function onCanvasMove(event: MouseEvent): void {
    const now = performance.now();
    if (now - lastPickTime < PICK_THROTTLE_MS) return;
    lastPickTime = now;
    const pos = pickWindowPosition(event);
    if (!pos) return;
    const next = pickHitAtScreen(pos);
    if (!samePickHit(next, hoverHit)) {
        hoverHit = next;
        applyPickHighlight();
    }
}

/** 鼠标点击：选中高亮 + 更新信息面板。 */
function onCanvasClick(event: MouseEvent): void {
    const pos = pickWindowPosition(event);
    if (!pos) return;
    const next = pickHitAtScreen(pos);
    if (!next) {
        // 点击空白：不清除选中，仅移除悬浮。
        if (hoverHit) {
            hoverHit = undefined;
            applyPickHighlight();
        }
        return;
    }
    // 再次点击当前选中格：取消选中。
    if (selectedHit && samePickHit(next, selectedHit)) {
        selectedHit = undefined;
        pickedInfo.value = undefined;
        hoverHit = next;
        applyPickHighlight();
        return;
    }
    // 点击其他格：切换选中。
    selectedHit = next;
    pickedInfo.value = next.info;
    hoverHit = next;
    applyPickHighlight();
}

/** 事件坐标转 Cesium 窗口坐标（canvas 相对坐标）。 */
function pickWindowPosition(event: MouseEvent): Cartesian2 | undefined {
    if (!map) return undefined;
    const canvas = map.viewer.canvas;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return undefined;
    return new Cartesian2(x, y);
}

/** 清除点击选中与信息面板。 */
function clearPickedSelection(): void {
    selectedHit = undefined;
    pickedInfo.value = undefined;
    hoverHit = undefined;
    applyPickHighlight();
}

/** 叠加网格：TileManager 按相机级别生成完整所选层（不随高亮固定级别）。 */
function applyOverlayGrid(): void {
    if (!manager) return;
    if (overlayGrid.value) {
        manager.setPaused(false);
        manager.setShow(gridVisible.value);
        manager.setCellGenerationFilter(null); // 叠加 = 整层全量生成
        manager.setLayers(showGridLayers.value);
    } else {
        manager.setPaused(true);
        manager.setShow(false);
    }
}

/**
 * 渲染各飞机经过的网格：独立高亮 primitive（按高亮级别，可固定）+ 叠加网格（随相机级别）。
 * 默认只渲染轨迹命中体素；叠加开启时整层生成所选层。
 */
function applyFlights(): void {
    if (!map) {
        parseError.value = '地图尚未就绪';
        return;
    }
    if (simulatedFlights.value.length === 0) generateFlights();
    drawFlightPolylines();
    // 1) 独立高亮 primitive：按高亮级别生成轨迹命中格（固定级别后不随相机变化）。
    const hlLevel = effectiveHighlightLevel();
    buildHighlightPrimitive(hlLevel);
    refreshHitTable(hlLevel);
    // 2) 叠加网格：随相机级别（不随高亮固定级别）。
    applyOverlayGrid();
    filterActive.value = true;
    flightsApplied.value = true;
    status.value = overlayGrid.value
        ? `已高亮 ${simulatedFlights.value.length} 架飞机 · 命中 ${hitCells.value.length} 个 H1~H${flightMaxLayerState.value} 体素（叠加层 ${showGridLayers.value.map((l) => `H${l}`).join('、')}）`
        : `已渲染 ${simulatedFlights.value.length} 架飞机轨迹网格 · 命中 ${hitCells.value.length} 个 H1~H${flightMaxLayerState.value} 体素`;
}

/** 仅重套样式（边框色/透明度、填充色/透明度、叠加/显示层变化时调用，不重建体素）。 */
function applyFlightStyles(): void {
    if (!flightsApplied.value) return;
    if (simulatedFlights.value.length === 0) return;
    drawFlightPolylines();
    applyHighlightStyles();
    applyOverlayGrid();
    status.value = overlayGrid.value
        ? `已更新样式 · 叠加层 ${showGridLayers.value.map((l) => `H${l}`).join('、')}`
        : '已更新样式 · 只渲染轨迹网格';
}

/** 固定当前高亮：只固定高亮部分的网格级别（叠加网格仍随相机），清除/重建/级别变化不移除。 */
function pinHighlight(): void {
    if (!filterActive.value) {
        status.value = '请先高亮网格再固定';
        return;
    }
    highlightPinned.value = true;
    highlightLevelManual.value = effectiveHighlightLevel(); // 固定当前高亮级别
    status.value = `已固定高亮 · 高亮级别固定 L${highlightLevelManual.value}（叠加网格仍随相机）`;
}

/** 解除固定高亮（解锁后高亮随相机级别）。 */
function unpinHighlight(): void {
    highlightPinned.value = false;
    highlightLevelManual.value = 0; // 恢复自动（随相机）
    if (!flightsApplied.value || simulatedFlights.value.length === 0) {
        // 固定后已清除轨迹：无轨迹数据可跟随，直接移除残留高亮并恢复默认。
        destroyHighlightPrimitive();
        hitCells.value = [];
        filterActive.value = false;
        manager?.setPaused(true);
        manager?.setShow(false);
        status.value = '已解除固定高亮（无轨迹数据，残留高亮已移除）';
        return;
    }
    status.value = '已解除固定高亮（高亮随相机级别）';
    refreshActiveHighlight();
}

/** 手动切换高亮级别：只切换高亮的级别并自动固定（等效点击固定高亮），叠加网格不受影响。 */
function applyHighlightLevelChange(): void {
    const level = highlightLevelManual.value;
    if (level < 1 || level > 9) {
        // 自动：若当前已固定则解锁恢复随相机。
        if (highlightPinned.value) {
            unpinHighlight();
        } else {
            updateAutoLevel();
        }
        return;
    }
    if (!flightsApplied.value || simulatedFlights.value.length === 0) {
        status.value = '请先生成并渲染轨迹网格，再切换高亮级别';
        return;
    }
    const lvl = level as GeographicGridLevel;
    highlightPinned.value = true;
    buildHighlightPrimitive(lvl); // 只切换高亮的级别（独立 primitive）
    refreshHitTable(lvl);
    status.value = `已切换高亮级别 L${lvl} 并固定（叠加网格仍随相机）`;
}

/** 清除飞行轨迹（折线 + 数据 + 高亮；固定时仅清除轨迹数据，图上固定高亮保留）。 */
function clearFlights(): void {
    if (highlightPinned.value) {
        // 固定高亮保留在图上（独立 primitive），仅清除轨迹数据/折线/命中表格。
        clearFlightPolylines();
        simulatedFlights.value = [];
        flightsApplied.value = false;
        hitCells.value = [];
        filterActive.value = false;
        status.value = '轨迹已清除（固定高亮保留）';
        return;
    }
    clearFilter();
}

/** 相机/层高/高亮级别变化后重算：高亮按生效级别重建，叠加网格随相机。 */
function refreshActiveHighlight(): void {
    if (!filterActive.value) return;
    if (flightsApplied.value && simulatedFlights.value.length > 0) {
        buildHighlightPrimitive(effectiveHighlightLevel());
        refreshHitTable(effectiveHighlightLevel());
        applyOverlayGrid();
        // 体素重建后旧拾取索引失效：清除选中/悬浮，重新拾取当前选中格。
        const oldSelected = selectedHit?.info;
        selectedHit = undefined;
        hoverHit = undefined;
        destroyPickPrimitives();
        manager?.clearCellEdgeHighlight();
        if (oldSelected) {
            const level = effectiveHighlightLevel();
            const re = findHighlightCellAt(
                (oldSelected.west + oldSelected.east) / 2,
                (oldSelected.south + oldSelected.north) / 2,
                (oldSelected.bottom + oldSelected.top) / 2
            );
            if (re) {
                selectedHit = re;
                pickedInfo.value = re.info;
            }
        }
        applyPickHighlight();
    }
}

/** 命中单元是否超出展示上限。 */
const HIT_DISPLAY_LIMIT = 300;
const hitCellsVisible = computed(() => hitCells.value.slice(0, HIT_DISPLAY_LIMIT));

// ─── 实时联动 ─────────────────────────────────────────────────────────────
watch(autoLevel, (enabled) => {
    if (enabled) updateAutoLevel();
});
watch(gridLevel, () => {
    updateAutoRadius();
    manager?.setTileSizeDegrees(tileSizeDegrees.value);
    manager?.setLayerHeight(effectiveLayerHeight.value);
    syncManager();
    manager?.preload();
    // 相机级别变化：高亮若未固定则跟随重建；固定则保持其级别；叠加网格随相机。
    refreshActiveHighlight();
});
watch(radiusAuto, (enabled) => {
    if (enabled) updateAutoRadius();
});
watch(viewRadiusKm, (km) => {
    manager?.setViewRadiusMeters(km * 1000);
});
watch(viewMaxTiles, (max) => {
    manager?.setMaxTiles(max);
});
watch(layerHeightRatio, () => {
    manager?.setLayerHeight(effectiveLayerHeight.value);
    // 层高变化影响命中体素的垂直范围与高亮判定，一并重算。
    refreshActiveHighlight();
});

onBeforeUnmount(() => {
    clearFlightPolylines();
    destroyHighlightPrimitive();
    destroyPickPrimitives();
    manager?.clearCellEdgeHighlight();
    removeCanvasMove?.();
    removeCanvasMove = undefined;
    removeCanvasClick?.();
    removeCanvasClick = undefined;
    interaction?.destroy();
    interaction = undefined;
    removePostRenderListener?.();
    removePostRenderListener = undefined;
    manager?.destroy();
    manager = undefined;
    worker?.terminate();
    worker = undefined;
    map?.destroy();
    map = undefined;
});
</script>

<template>
    <div class="grid-query-page">
        <section class="gq-stage" aria-label="GridQuery 集成测试">
            <div ref="mapElement" class="gq-stage__map" />

            <aside class="config-panel config-panel--left" aria-label="监控与命中网格">
                <header class="config-panel__header">
                    <p class="eyebrow">MONITOR · HITS</p>
                    <h2>监控与命中网格</h2>
                    <span>{{ flightsApplied
                        ? (overlayGrid
                            ? `叠加 H${Math.max(...showGridLayers, 1)} · 其余只显高亮`
                            : `只渲染轨迹网格 · H1~H${flightMaxLayerState}`)
                        : '默认不显示网格' }} · {{ workerActive ? 'Worker' : '同步' }}</span>
                </header>
                <dl class="info-list">
                    <div class="info-row">
                        <dt>瓦片数量</dt>
                        <dd>{{ tileCount }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>瓦片上限</dt>
                        <dd>{{ viewMaxTiles.toLocaleString() }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>Primitive</dt>
                        <dd>{{ primitiveCount }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>生成体素</dt>
                        <dd>{{ cellCount.toLocaleString() }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>级别</dt>
                        <dd>L{{ gridLevel }}{{ autoLevel ? ' · 随视域' : '' }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>相机高度</dt>
                        <dd>{{ cameraHeightLabel }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>FPS</dt>
                        <dd>{{ fps }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>状态</dt>
                        <dd :class="{ 'info-ok': filterActive, 'info-warn': !filterActive }">{{ status }}</dd>
                    </div>
                </dl>

                <section class="config-group" aria-label="拾取网格信息">
                    <header class="config-group__header">
                        <h3>拾取网格</h3>
                        <button v-if="pickedInfo" type="button" class="config-button config-button--tiny"
                            @click="clearPickedSelection()">清除</button>
                        <code v-else>悬浮/点击</code>
                    </header>
                    <p v-if="!pickedInfo" class="config-note">
                        鼠标悬浮网格高亮（白色边框）；点击网格选中并展示信息（叠加网格 → 网格信息；轨迹高亮网格 → 航班信息）。
                    </p>
                    <template v-else>
                        <div class="pick-head">
                            <span class="pick-badge"
                                :class="pickedInfo.source === 'highlight' ? 'pick-badge--highlight' : 'pick-badge--grid'">
                                {{ pickedInfo.source === 'highlight' ? '轨迹高亮' : '叠加网格' }}
                            </span>
                            <code>{{ pickedInfo.code }}</code>
                        </div>
                        <dl class="info-list info-list--pick">
                            <div class="info-row">
                                <dt>经度</dt>
                                <dd>{{ pickedInfo.west.toFixed(4) }}° ~ {{ pickedInfo.east.toFixed(4) }}°</dd>
                            </div>
                            <div class="info-row">
                                <dt>纬度</dt>
                                <dd>{{ pickedInfo.south.toFixed(4) }}° ~ {{ pickedInfo.north.toFixed(4) }}°</dd>
                            </div>
                            <div class="info-row">
                                <dt>高程</dt>
                                <dd>{{ Math.round(pickedInfo.bottom) }} ~ {{ Math.round(pickedInfo.top) }} m</dd>
                            </div>
                            <div class="info-row">
                                <dt>层级</dt>
                                <dd>H{{ pickedInfo.layer }}</dd>
                            </div>
                            <div v-if="pickedInfo.flights.length > 0" class="info-row">
                                <dt>所属航班</dt>
                                <dd class="pick-flight">
                                    <span v-for="f in pickedInfo.flights" :key="f.id" class="pick-flight__item">
                                        <i class="hit-item__flight-dot" :style="{ background: f.color }"></i>
                                        {{ f.name }}
                                    </span>
                                </dd>
                            </div>
                        </dl>
                        <div v-if="pickedInfo.source === 'grid' && pickedInfo.highlightInside.length > 0"
                            class="pick-inside">
                            <p class="pick-inside__title">网格内高亮内容（{{ pickedInfo.highlightInside.length }}）
                            </p>
                            <div v-for="hl in pickedInfo.highlightInside" :key="hl.code" class="pick-inside__item">
                                <p class="pick-inside__row">
                                    <span v-for="f in hl.flights" :key="f.id" class="pick-flight__item">
                                        <i class="hit-item__flight-dot" :style="{ background: f.color }"></i>
                                        {{ f.name }}
                                    </span>
                                    <span v-if="hl.flights.length === 0">轨迹</span> · H{{ hl.layer }}
                                </p>
                                <p class="pick-inside__row">
                                    <code>{{ hl.code }}</code>
                                    <span>高 {{ Math.round(hl.bottom) }} ~ {{ Math.round(hl.top) }} m</span>
                                </p>
                            </div>
                        </div>
                    </template>
                </section>

                <section class="config-group" aria-label="命中网格单元">
                    <header class="config-group__header">
                        <h3>命中网格（H1）</h3>
                        <code>{{ hitCells.length }} 个</code>
                    </header>
                    <p v-if="hitCells.length === 0" class="config-note">
                        应用高亮标记后，这里列出命中的第一层网格单元。
                    </p>
                    <p v-else-if="hitCells.length > HIT_DISPLAY_LIMIT" class="config-note">
                        共 {{ hitCells.length }} 个，仅展示前 {{ HIT_DISPLAY_LIMIT }} 个。
                    </p>
                    <ul class="hit-list">
                        <li v-for="item in hitCellsVisible"
                            :key="`${item.flight?.id ?? 'g'}:${item.cell.code}:${item.cell.layer}`" class="hit-item">
                            <div class="hit-item__head">
                                <code class="hit-item__code">{{ item.cell.code }}</code>
                                <span v-if="item.flight" class="hit-item__flight">
                                    <i class="hit-item__flight-dot" :style="{ background: item.flight.color }"></i>H{{
                                        item.cell.layer }} · {{ item.flight.name }}
                                </span>
                                <span v-else class="hit-item__layer">H{{ item.cell.layer }}</span>
                            </div>
                            <div class="hit-item__grid">
                                <span>{{ item.cell.west.toFixed(4) }}° ~ {{ item.cell.east.toFixed(4) }}°</span>
                                <span>{{ item.cell.south.toFixed(4) }}° ~ {{ item.cell.north.toFixed(4) }}°</span>
                            </div>
                            <div class="hit-item__grid">
                                <span>高 {{ Math.round(item.cell.bottom) }} ~ {{ Math.round(item.cell.top) }} m</span>
                                <span>中心 {{ item.cell.center.longitude.toFixed(4) }}, {{
                                    item.cell.center.latitude.toFixed(4) }}</span>
                            </div>
                        </li>
                    </ul>
                </section>
            </aside>

            <aside class="config-panel config-panel--right" aria-label="轨迹网格查询配置">
                <header class="config-panel__header">
                    <p class="eyebrow">FLIGHT GRID</p>
                    <h2>轨迹网格查询</h2>
                    <span>生成轨迹 → 九级 3D 网格</span>
                </header>

                <section class="config-group" aria-label="模拟飞行轨迹">
                    <header class="config-group__header">
                        <h3>模拟飞行轨迹</h3>
                        <code>{{ simulatedFlights.length }} 架</code>
                    </header>
                    <div class="flight-legend">
                        <span v-for="flight in simulatedFlights" :key="flight.id" class="flight-legend__item">
                            <i class="flight-legend__dot" :style="{ background: flight.color }"></i>
                            {{ flight.name }}
                        </span>
                    </div>
                    <p class="config-note">
                        生成多条模拟航迹（含爬升/巡航/下降剖面）并绘制折线；默认只渲染轨迹经过的
                        3D 网格体素（级别随相机高度自动），可叠加完整九级 3D 网格并按层显示。
                    </p>
                    <div v-if="simulatedFlights.length > 0" class="config-toggles">
                        <label class="config-control config-control--toggle">
                            <span>叠加九级 3D 网格</span>
                            <input v-model="overlayGrid" type="checkbox" role="switch" :disabled="!flightsApplied"
                                @change="applyFlights()" aria-label="叠加九级3D网格">
                        </label>
                    </div>
                    <div v-if="simulatedFlights.length > 0" class="config-group__sub">
                        {{ overlayGrid ? '叠加显示的层（其余层只显命中体素）' : '叠加显示的层（需开启叠加）' }}
                    </div>
                    <div v-if="simulatedFlights.length > 0" class="config-toggles">
                        <label v-for="n in layerOptions" :key="n" class="config-control config-control--toggle">
                            <span>H{{ n }}</span>
                            <input v-model="showGridLayers" type="checkbox" :value="n"
                                :disabled="!flightsApplied || !overlayGrid" @change="applyFlightStyles()"
                                aria-label="显示层 H">
                        </label>
                    </div>
                    <div v-if="simulatedFlights.length > 0" class="config-group__sub">轨迹样式（边框 / 填充 颜色·透明度）</div>
                    <div v-for="flight in simulatedFlights" :key="flight.id" class="flight-style">
                        <div class="flight-style__head">
                            <i class="flight-legend__dot" :style="{ background: flight.color }"></i>
                            {{ flight.name }}
                        </div>
                        <div class="flight-style__grid">
                            <label class="config-control config-control--color">
                                <span>边框颜色</span>
                                <input v-model="flight.color" type="color" :disabled="!flightsApplied"
                                    @change="applyFlightStyles()" aria-label="边框颜色">
                            </label>
                            <label class="config-control">
                                <span>边框透明度 {{ flight.edgeOpacity.toFixed(2) }}</span>
                                <input v-model.number="flight.edgeOpacity" type="range" min="0" max="1" step="0.05"
                                    :disabled="!flightsApplied" @input="applyFlightStyles()" aria-label="边框透明度">
                            </label>
                            <label class="config-control config-control--color">
                                <span>填充颜色</span>
                                <input v-model="flight.fillColor" type="color" :disabled="!flightsApplied"
                                    @change="applyFlightStyles()" aria-label="填充颜色">
                            </label>
                            <label class="config-control">
                                <span>填充透明度 {{ flight.fillOpacity.toFixed(2) }}</span>
                                <input v-model.number="flight.fillOpacity" type="range" min="0" max="1" step="0.05"
                                    :disabled="!flightsApplied" @input="applyFlightStyles()" aria-label="填充透明度">
                            </label>
                        </div>
                    </div>
                    <div v-if="simulatedFlights.length > 0" class="config-group__sub">高亮级别（切换后自动固定）</div>
                    <label v-if="simulatedFlights.length > 0" class="config-control">
                        <select v-model.number="highlightLevelManual" :disabled="!flightsApplied"
                            @change="applyHighlightLevelChange()" aria-label="高亮级别">
                            <option :value="0">自动（随相机）</option>
                            <option v-for="n in 9" :key="n" :value="n">L{{ n }}</option>
                        </select>
                    </label>
                    <div class="config-actions config-actions--flight">
                        <button type="button" class="config-button" :disabled="simulatedFlights.length === 0"
                            @click="clearFlights()">清除</button>
                        <button type="button" class="config-button" @click="generateFlights()">生成轨迹</button>
                        <button type="button" class="config-button"
                            :class="{ 'config-button--pinned': highlightPinned }"
                            :disabled="!filterActive || highlightPinned" @click="pinHighlight()">{{
                                highlightPinned ? '已固定 ✓' : '固定高亮' }}</button>
                        <button type="button" class="config-button" :disabled="!highlightPinned"
                            @click="unpinHighlight()">解锁高亮</button>
                        <button type="button" class="config-button config-button--primary"
                            @click="applyFlights()">渲染轨迹网格</button>
                    </div>
                    <p v-if="highlightPinned" class="config-note config-note--pinned">🔒 已固定高亮：高亮级别固定
                        L{{ highlightLevelManual }}，相机高度/视角变化、清除/重建都不会移除高亮；叠加网格仍随相机；解锁后方可清除。</p>
                </section>

                <section class="config-group config-group--actions" aria-label="操作">
                    <output class="config-summary" aria-live="polite">
                        <span>驻留 {{ tileCount }} 瓦片 · L{{ gridLevel }}{{ flightsApplied ? ` ·
                            H1~H${flightMaxLayerState}`
                            : ' · 默认无网格' }}</span>
                        <span v-if="filterActive" class="config-summary__picked">已应用高亮 · 命中 {{ hitCells.length }}
                            个</span>
                        <span v-if="highlightPinned" class="config-summary__pinned">🔒 已固定</span>
                        <span v-else-if="!filterActive">{{ flightsApplied
                            ? (gridVisible ? '网格显示中' : '网格已关闭')
                            : '默认不显示网格（生成轨迹后渲染）' }}</span>
                    </output>
                    <div class="config-actions">
                        <button type="button" class="config-button" @click="toggleGrid()">{{
                            gridVisible ? '关闭网格' : '显示网格' }}</button>
                        <button type="button" class="config-button config-button--primary" @click="flyToCenter(true)">
                            初始视角
                        </button>
                    </div>
                </section>
            </aside>
        </section>
    </div>
</template>

<style scoped>
.grid-query-page {
    position: relative;
    width: 100%;
    height: calc(100vh - 60px);
    height: calc(100dvh - 60px);
}

.gq-stage {
    position: relative;
    width: 100%;
    height: 100%;
}

.gq-stage__map {
    width: 100%;
    height: 100%;
}

.config-panel {
    position: absolute;
    top: 16px;
    bottom: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    overflow-y: auto;
    border: 1px solid rgba(255, 255, 255, 0.09);
    border-radius: 12px;
    background: linear-gradient(180deg, rgba(20, 30, 38, 0.94), rgba(10, 17, 22, 0.9));
    box-shadow:
        0 8px 28px rgba(0, 0, 0, 0.45),
        inset 0 1px 0 rgba(255, 255, 255, 0.06);
    backdrop-filter: blur(10px) saturate(140%);
    -webkit-backdrop-filter: blur(10px) saturate(140%);
    color: #d7e6ef;
    font-size: 12px;
    scrollbar-width: thin;
    scrollbar-color: rgba(103, 213, 255, 0.3) transparent;
}

.config-panel::-webkit-scrollbar {
    width: 6px;
}

.config-panel::-webkit-scrollbar-thumb {
    border-radius: 3px;
    background: rgba(103, 213, 255, 0.28);
}

.config-panel::-webkit-scrollbar-thumb:hover {
    background: rgba(103, 213, 255, 0.45);
}

.config-panel::-webkit-scrollbar-track {
    background: transparent;
}

.config-panel--left {
    left: 16px;
    width: 284px;
}

.config-panel--right {
    right: 16px;
    width: 320px;
}

.config-panel__header {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 2px 0 10px 8px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.12);
}

.config-panel__header::before {
    content: '';
    position: absolute;
    left: 0;
    top: 5px;
    bottom: 12px;
    width: 3px;
    border-radius: 2px;
    background: linear-gradient(180deg, #67d5ff, #2a9dcb);
}

.config-panel__header .eyebrow {
    margin: 0;
    color: #67d5ff;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 1.5px;
}

.config-panel__header h2 {
    margin: 0;
    color: #f4f8fa;
    font-size: 15px;
    letter-spacing: 0.02em;
}

.config-panel__header span {
    color: #8fa3b0;
    font-size: 11px;
}

.config-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

.config-group:first-of-type {
    padding-top: 0;
}

.config-group--actions {
    margin-top: auto;
    padding-bottom: 2px;
    border-bottom: none;
}

.config-group__header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
}

.config-group__header h3 {
    position: relative;
    margin: 0;
    padding-left: 9px;
    color: #eaf3f8;
    font-size: 12px;
    letter-spacing: 0.03em;
}

.config-group__header h3::before {
    content: '';
    position: absolute;
    left: 0;
    top: 50%;
    transform: translateY(-50%);
    width: 3px;
    height: 10px;
    border-radius: 2px;
    background: #67d5ff;
}

.config-group__header code {
    color: #67d5ff;
    font-size: 10px;
}

.config-group__sub {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: #67d5ff;
    font-size: 9px;
    font-weight: 600;
    letter-spacing: 0.06em;
}

.info-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
}

.info-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 8px;
    border-radius: 5px;
    transition: background 0.15s ease;
}

.info-row:hover {
    background: rgba(255, 255, 255, 0.045);
}

.info-row dt {
    color: #9fb3bf;
    font-size: 10px;
    white-space: nowrap;
}

.info-row dd {
    margin: 0;
    color: #eaf3f8;
    font-family: 'Consolas', 'Menlo', monospace;
    font-size: 11px;
    text-align: right;
}

.info-ok {
    color: #67d5ff;
}

.info-warn {
    color: #ffb454;
}

.config-note {
    margin: 0;
    padding: 3px 8px;
    min-height: 22px;
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: 4px;
    color: #67d5ff;
    background: #17272f;
    font-size: 11px;
    line-height: 1.5;
    white-space: normal;
}

.config-note--error {
    color: #ff8a8a;
    border-color: rgba(255, 138, 138, 0.4);
}

.config-note--pinned {
    color: #ffd166;
    border-color: rgba(255, 209, 102, 0.45);
    background: rgba(70, 52, 12, 0.35);
}

.config-control {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
    gap: 4px;
}

.config-control>span {
    color: #b8c8ce;
    font-size: 10px;
    line-height: 1;
}

.config-control select,
.config-control input[type='number'] {
    width: 100%;
    height: 24px;
    padding: 0 7px;
    border: 1px solid rgba(255, 255, 255, 0.18);
    border-radius: 5px;
    color: #f4f8fa;
    background: #17272f;
    font-size: 11px;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.config-control select {
    cursor: pointer;
}

.config-control select:focus-visible,
.config-control input[type='number']:focus-visible {
    outline: none;
    border-color: #67d5ff;
    box-shadow: 0 0 0 2px rgba(103, 213, 255, 0.18);
}

.config-control input[type='range'] {
    width: 100%;
    accent-color: #67d5ff;
    cursor: pointer;
}

.radius-scale {
    display: flex;
    justify-content: space-between;
    padding: 0 2px;
    color: #8fa3b0;
    font-size: 9px;
    font-style: normal;
    line-height: 1;
}

.radius-scale em {
    font-style: normal;
}

.config-control select:disabled,
.config-control input:disabled {
    opacity: 0.45;
    cursor: not-allowed;
}

.config-toggles {
    display: flex;
    gap: 8px;
}

.config-control--color input[type='color'] {
    width: 100%;
    height: 26px;
    padding: 2px;
    border: 1px solid rgba(255, 255, 255, 0.18);
    border-radius: 5px;
    background: #17272f;
    cursor: pointer;
}

.flight-style {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 6px;
    background: rgba(23, 39, 47, 0.7);
}

.flight-style__head {
    display: flex;
    align-items: center;
    gap: 6px;
    color: #cfe0e8;
    font-size: 11px;
    font-weight: 600;
}

.flight-style__grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
}

.config-actions--flight {
    grid-template-columns: repeat(2, 1fr);
}

.config-control--toggle {
    grid-template-columns: auto auto;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
}

.config-control--toggle>span {
    white-space: nowrap;
}

.config-control--toggle input[type='checkbox'][role='switch'] {
    position: relative;
    appearance: none;
    -webkit-appearance: none;
    width: 30px;
    height: 16px;
    margin: 0;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.16);
    cursor: pointer;
    transition: background 0.2s ease;
}

.config-control--toggle input[type='checkbox'][role='switch']::after {
    content: '';
    position: absolute;
    top: 2px;
    left: 2px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: #cbdae3;
    transition: transform 0.2s ease, background 0.2s ease;
}

.config-control--toggle input[type='checkbox'][role='switch']:checked {
    background: #67d5ff;
}

.config-control--toggle input[type='checkbox'][role='switch']:checked::after {
    transform: translateX(14px);
    background: #fff;
}

.config-control--toggle input[type='checkbox'][role='switch']:disabled {
    opacity: 0.45;
    cursor: not-allowed;
}

.geometry-input {
    width: 100%;
    min-height: 140px;
    padding: 8px;
    border: 1px solid rgba(255, 255, 255, 0.18);
    border-radius: 6px;
    color: #c9ecf7;
    background: #0d1a21;
    font-family: 'Consolas', 'Menlo', monospace;
    font-size: 11px;
    line-height: 1.5;
    resize: vertical;
    white-space: pre;
    tab-size: 2;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.geometry-input:focus-visible {
    outline: none;
    border-color: #67d5ff;
    box-shadow: 0 0 0 2px rgba(103, 213, 255, 0.18);
}

.preset-row {
    display: flex;
    gap: 6px;
}

.flight-legend {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 6px;
    background: rgba(23, 39, 47, 0.7);
}

.flight-legend__item {
    display: flex;
    align-items: center;
    gap: 6px;
    color: #cfe0e8;
    font-size: 10px;
    white-space: nowrap;
}

.flight-legend__dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
}

.hit-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
}

.hit-item {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 6px 8px;
    border: 1px solid rgba(103, 213, 255, 0.22);
    border-radius: 6px;
    background: rgba(23, 39, 47, 0.7);
}

.hit-item__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}

.hit-item__code {
    color: #ffb454;
    font-family: 'Consolas', 'Menlo', monospace;
    font-size: 12px;
    font-weight: 600;
    word-break: break-all;
}

.hit-item__layer {
    padding: 1px 6px;
    border-radius: 4px;
    color: #07151c;
    background: #67d5ff;
    font-size: 10px;
    font-weight: 600;
}

.hit-item__flight {
    display: flex;
    align-items: center;
    gap: 4px;
    max-width: 45%;
    padding: 1px 6px;
    border-radius: 4px;
    color: #07151c;
    background: rgba(255, 255, 255, 0.85);
    font-size: 9px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.hit-item__flight-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
}

.hit-item__grid {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 8px;
    color: #8fa3b0;
    font-family: 'Consolas', 'Menlo', monospace;
    font-size: 10px;
}

/* ── 拾取网格信息面板 ── */
.pick-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 2px 0;
}

.pick-head code {
    color: #ffb454;
    font-family: 'Consolas', 'Menlo', monospace;
    font-size: 11px;
    font-weight: 600;
    word-break: break-all;
}

.pick-badge {
    padding: 1px 8px;
    border-radius: 4px;
    color: #07151c;
    font-size: 10px;
    font-weight: 700;
    white-space: nowrap;
}

.pick-badge--highlight {
    background: #ffd166;
}

.pick-badge--grid {
    background: #67d5ff;
}

.info-list--pick {
    padding-top: 2px;
}

.pick-flight {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
}

.pick-flight__item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
}

.pick-inside {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-top: 6px;
    padding: 6px 8px;
    border: 1px dashed rgba(255, 209, 102, 0.5);
    border-radius: 6px;
    background: rgba(255, 209, 102, 0.08);
}

.pick-inside__item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 2px 0;
}

.pick-inside__item+.pick-inside__item {
    border-top: 1px dashed rgba(255, 209, 102, 0.25);
    padding-top: 4px;
}

.pick-inside__title {
    margin: 0;
    color: #ffd166;
    font-size: 10px;
    font-weight: 700;
}

.pick-inside__row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    color: #d7e6ef;
    font-size: 10px;
}

.pick-inside__row code {
    color: #ffb454;
    font-family: 'Consolas', 'Menlo', monospace;
    font-size: 10px;
}

.config-button--tiny {
    padding: 1px 8px;
    font-size: 10px;
    line-height: 16px;
}

.config-summary {
    display: flex;
    flex-direction: column;
    gap: 3px;
    color: #8fa3b0;
    font-size: 9px;
}

.config-summary__picked {
    color: #ff9500;
}

.config-summary__pinned {
    color: #ffd166;
    font-weight: 600;
}

.config-actions {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 8px;
    padding-top: 8px;
}

.config-button {
    height: 32px;
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 6px;
    color: #d7e6ef;
    background: #17272f;
    font-size: 12px;
    cursor: pointer;
    transition: border-color 0.15s ease, background 0.15s ease, filter 0.15s ease, transform 0.05s ease;
}

.config-button--sm {
    height: 24px;
    padding: 0 10px;
    font-size: 11px;
}

.config-button:hover:not(:disabled) {
    border-color: #67d5ff;
    background: #1d313b;
}

.config-button:active:not(:disabled) {
    transform: translateY(1px);
}

.config-button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
}

.config-button--primary {
    border-color: #67d5ff;
    color: #07151c;
    background: #67d5ff;
    font-weight: 600;
}

.config-button--pinned {
    border-color: #ffd166;
    color: #2a2004;
    background: #ffd166;
    font-weight: 600;
}

.config-button--primary:hover:not(:disabled) {
    filter: brightness(1.08);
    background: #67d5ff;
}
</style>
