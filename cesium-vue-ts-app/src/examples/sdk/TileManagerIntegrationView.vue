<script setup lang="ts">
/**
 * TileManager 集成测试：瓦片调度 + Web Worker 异步生成 + 拾取/标签/高亮。
 *
 * - TileManager 按相机视域增量加载/卸载瓦片（瓦片边长随九级级别自适应）；
 * - 瓦片体素由 SDK 内置 Worker（createGridWorker + createWorkerRequestCells）
 *   异步生成，主线程只负责建 Primitive；
 * - 点选拾取（pickAt）+ 高亮（highlightCell/clearHighlight）跨瓦片生效；
 * - 编码标签统一管理（maxCodeLabels 抽稀）；样式实时转发到全部瓦片。
 * - 视域半径默认随相机高度自动变化（3×高度、按可见地面足迹放大、
 *   按格密度封顶，保 FPS 60+）；瓦片中心/半径随屏幕可见地面足迹
 *   自适应，任意视角（含斜视）屏幕里的区域都能铺满网格。
 */
import {
    DEFAULT_TILE_MANAGER_CENTER,
    DEFAULT_TILE_MANAGER_CODE_COLOR,
    DEFAULT_TILE_MANAGER_LAYER_HEIGHT,
    DEFAULT_TILE_MANAGER_LAYER_HEIGHT_RATIO,
    DEFAULT_TILE_MANAGER_LAYERS,
    DEFAULT_TILE_MANAGER_LEVEL,
    DEFAULT_TILE_MANAGER_MAX_CODE_LABELS,
    DEFAULT_TILE_MANAGER_SELECTED_OPACITY,
    DEFAULT_TILE_MANAGER_VIEW_RADIUS_KM,
    GEOGRAPHIC_GRID_DEFINITIONS,
    MAX_TILE_CAP,
    RADIUS_MAX_LOG,
    RADIUS_MIN_LOG,
    TILE_MANAGER_DEFAULT_STYLE,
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
    estimateGridCells,
    estimateMaxTiles,
    formatRadiusKm,
    heightToLevel,
    radiusCapKmForLevel,
    radiusKmToLog,
    radiusLogToKm,
    tileSizeDegreesForDivisions,
    viewTilesEstimate as estimateViewTiles,
    visibleFootprint as computeVisibleFootprint,
    type GeographicGridLevel
} from '@wmcs/cesium';
import {
    Cartesian2,
    Cartesian3,
    Cartographic,
    Math as CesiumMath,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType
} from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

// ─── 网格配置（默认值与计算均来自 SDK tile-manager-config） ───────────────
const centerLon = ref(DEFAULT_TILE_MANAGER_CENTER.longitude);
const centerLat = ref(DEFAULT_TILE_MANAGER_CENTER.latitude);
const cameraLatDeg = ref(DEFAULT_TILE_MANAGER_CENTER.latitude); // 相机当前纬度（随视域更新，用于经向跨度估算）
const gridLevel = ref<GeographicGridLevel>(DEFAULT_TILE_MANAGER_LEVEL);
const autoLevel = ref(true); // 自动级别（随视域）：按相机距地面高度切级
const viewRadiusKm = ref(DEFAULT_TILE_MANAGER_VIEW_RADIUS_KM); // 视域半径（km）

/** 视域半径随相机高度自动变化（默认开）；关闭后可手动拖动滑杆。 */
const radiusAuto = ref(true);

/**
 * 屏幕可见地面足迹（计算来自 SDK visibleFootprint）：以屏幕中心视线落点
 * 为圆心，半径 = 能覆盖屏幕四角/上下边中点视线落点 + 相机正下方 的最小圆
 * （调用方再乘 RADIUS_LOOK_FACTOR 留屏幕外裕量）。任意视角（含斜视、高低
 * 空）下，屏幕里能看到的地面区域都会被网格覆盖。拾取失败（看天空等）回退
 * 相机正下方、半径 0。
 */
function getVisibleFootprint(): { longitude: number; latitude: number; radiusM: number } {
    if (!map) {
        return { longitude: centerLon.value, latitude: centerLat.value, radiusM: 0 };
    }
    return computeVisibleFootprint(map.viewer.scene, {
        longitude: centerLon.value,
        latitude: centerLat.value
    });
}

// ─── 近地拖动/滚轮/钳制（来自 SDK CameraInteraction） ─────────────────────
/**
 * 左键拖拽 = 屏幕空间平移、滚轮 = 等比缩放、近地钳制均由 SDK
 * CameraInteraction 接管（onMounted 中 new 一个即可，destroy 自动恢复），
 * 页面不再自行维护 Cesium 默认相机控制器与事件。
 */

/**
 * 当前级别视域半径上限（km，来自 SDK TILE_LEVEL_RADIUS_CAP_KM：L7 = 10 km
 * 为锚点，粗级别为缓解卡顿逐级收紧）。
 */
const radiusCapKm = computed(() => radiusCapKmForLevel(gridLevel.value));

/** 当前级别格密度上限显示文案。 */
const radiusCapLabel = computed(() => formatRadiusKm(radiusCapKm.value));

/** 随相机高度刷新自动半径（计算来自 SDK autoRadiusKmForHeight；相对变化 >8% 才更新）。 */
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

/** 滑杆位置（对数刻度，来自 SDK radiusKmToLog/radiusLogToKm）：1 m ~ 20000 km 内每格等比缩放。 */
const radiusLog = computed({
    get: () => radiusKmToLog(viewRadiusKm.value),
    set: (log: number) => {
        viewRadiusKm.value = radiusLogToKm(log);
    }
});

/** 视域半径显示文案。 */
const radiusLabel = computed(() => formatRadiusKm(viewRadiusKm.value));

const mergedRender = ref(true); // 合并渲染：体素按当前级别合并进单个 primitive
const distanceLod = ref(true); // 距离 LOD：外围瓦片降级，减少远景细格
const layerStart = ref(40); // 展示起始层 H40
const layerEnd = ref(45); // 展示结束层 H45
/** 展示高度层（含起止，共 6 层）。 */
const displayLayers = computed<number[]>(() => {
    const start = Math.min(layerStart.value, layerEnd.value);
    const end = Math.max(layerStart.value, layerEnd.value);
    const layers: number[] = [];
    for (let layer = start; layer <= end; layer += 1) layers.push(layer);
    return layers;
});
const baseElevation = ref(0); // 底面抬升（米，0 = 贴地；抬升过高时低空会看不到体素）
const layerHeightAuto = ref(false); // 层高自适应：默认关闭，固定层高 100m
const layerHeight = ref(DEFAULT_TILE_MANAGER_LAYER_HEIGHT); // 手动层高（米，自适应关闭时生效）
/** 自适应层高比例：层高 = 本级格边长 × 比例（默认 100%，各级体素均接近立方体；若某级过高可调低）。 */
const layerHeightRatio = ref(DEFAULT_TILE_MANAGER_LAYER_HEIGHT_RATIO);

/** 生效层高（米，计算来自 SDK autoLayerHeightForLevel）：自适应模式随级别，否则用手动值。 */
const effectiveLayerHeight = computed(() =>
    layerHeightAuto.value
        ? autoLayerHeightForLevel(gridLevel.value, layerHeightRatio.value)
        : layerHeight.value
);

/** 层高显示文案（≥1 km 用 km，否则用米）。 */
const layerHeightLabel = computed(() => {
    const meters = effectiveLayerHeight.value;
    return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
});

/**
 * 瓦片尺寸随九级级别（计算来自 SDK autoTileDivisions）：瓦片边长 =
 * max(当前级格尺寸, 1/32°)（避免瓦片小于格造成整格重复）。8/9 级格极细
 * （1″/1/8″），1/32° 瓦片会含上万格导致实例爆炸：细级别把瓦片缩到 8 格
 * 见方（L8 8″、L9 1″），控制每瓦片实例数与 Worker 生成耗时。L4 上限半径
 * 大（100 km）而格只有 1′：1/32° 瓦片会产生 4300+ 片、4300 次 Worker
 * 消息与合并重建，改用 1/16° 瓦片（约 1100 片、实例量相近）缓解切换/平移卡顿。
 */

/** 瓦片尺寸（一级格每边等分份数，随九级级别变化）。 */
const activeTileDivisions = computed(() => autoTileDivisions(gridLevel.value));

/** 瓦片边长（度）。 */
const tileSizeDegrees = computed(() => tileSizeDegreesForDivisions(activeTileDivisions.value));

/** 当前视域约需瓦片数（随视域半径、瓦片尺寸与相机纬度估算，来自 SDK）。 */
const viewTilesEstimate = computed(() =>
    estimateViewTiles(cameraLatDeg.value, viewRadiusKm.value, tileSizeDegrees.value)
);

/** 瓦片上限随视域：约需瓦片数 × 1.15（含边界相交格裕量），并受硬顶限制（来自 SDK）。 */
const viewMaxTiles = computed(() =>
    estimateMaxTiles(cameraLatDeg.value, viewRadiusKm.value, tileSizeDegrees.value)
);

/**
 * LOD 级别配置（DEFAULT_BEIDOU_GRID_LEVEL_RANGES）与高度 → 级别换算
 * （heightToLevel，15% 滞回防横跳）均来自 SDK。
 */

/** 相机距地面高度（米，计算来自 SDK）：椭球面高度减去地形高度。 */
function currentCameraHeightM(): number {
    if (!map) return 0;
    return cameraHeightAboveGround(map.viewer.scene);
}

/** 随视域自动切级：级别变化后由 watch(gridLevel) 触发瓦片重建。 */
function updateAutoLevel(): void {
    if (!autoLevel.value || !map) return;
    const level = heightToLevel(currentCameraHeightM(), gridLevel.value);
    if (level !== gridLevel.value) gridLevel.value = level;
}

// ─── 样式（默认值来自 SDK TILE_MANAGER_DEFAULT_STYLE） ──────────────────
const fillColor = ref(TILE_MANAGER_DEFAULT_STYLE.fillColor);
const fillOpacity = ref(TILE_MANAGER_DEFAULT_STYLE.fillOpacity); // 默认不填充（只显示线框）
const wireframeColor = ref(TILE_MANAGER_DEFAULT_STYLE.wireframeColor);
const wireframeWidth = ref(TILE_MANAGER_DEFAULT_STYLE.wireframeWidth);
const wireframeOpacity = ref(TILE_MANAGER_DEFAULT_STYLE.wireframeOpacity); // 边框透明度默认 0.3
const labelsVisible = ref(TILE_MANAGER_DEFAULT_STYLE.labelsVisible); // 编码默认不显示（开启后近大远小）
const highlightColor = ref(TILE_MANAGER_DEFAULT_STYLE.highlightColor);

// ─── 运行状态 ──────────────────────────────────────────────────────────────
const tileCount = ref(0);
const primitiveCount = ref(0);
const cellCount = ref(0);
const fps = ref(0);
const cameraHeightM = ref(0);
const selectedCode = ref('');
const workerActive = ref(false);
const status = ref('初始化…');

const mapElement = ref<HTMLElement>();

let map: WmcsViewer | undefined;
let manager: TileManager | undefined;
let worker: Worker | undefined;
let clickHandler: ScreenSpaceEventHandler | undefined;
let interaction: CameraInteraction | undefined;
let removePostRenderListener: (() => void) | undefined;
let lastFrameStamp = 0;
let lastMonitorStamp = 0;
let fpsAccumulator = 0;
let fpsSamples = 0;

const cameraHeightLabel = computed(() =>
    cameraHeightM.value >= 1000
        ? `${(cameraHeightM.value / 1000).toFixed(1)} km`
        : `${Math.round(cameraHeightM.value)} m`
);

/** 构造或重建 TileManager（级别/层变化无需重建，样式/构造参数变化时重建）。 */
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
            merged: mergedRender.value,
            distanceLod: distanceLod.value,
            layers: [...displayLayers.value],
            baseElevation: baseElevation.value,
            layerHeight: effectiveLayerHeight.value,
            color: fillColor.value,
            showCodes: labelsVisible.value,
            codeColor: DEFAULT_TILE_MANAGER_CODE_COLOR,
            maxCodeLabels: DEFAULT_TILE_MANAGER_MAX_CODE_LABELS,
            highlightColor: highlightColor.value,
            selectedOpacity: DEFAULT_TILE_MANAGER_SELECTED_OPACITY,
            primitiveOptions: {
                opacity: fillOpacity.value,
                wireframe: {
                    show: true,
                    color: wireframeColor.value,
                    width: wireframeWidth.value,
                    opacity: wireframeOpacity.value
                }
            },
            onTileCountChange: (count) => {
                tileCount.value = count;
                primitiveCount.value = manager?.primitiveCount ?? 0;
                cellCount.value = manager?.cellCount ?? 0;
            }
        });
        workerActive.value = true;
        status.value = 'Worker 生成中…';
    } catch (error) {
        // Worker 不可用时回退主线程同步生成。
        console.warn('[TileManagerIntegration] Worker 创建失败，回退同步生成：', error);
        workerActive.value = false;
        manager = new TileManager({
            scene: map.viewer.scene,
            viewRadiusMeters: viewRadiusKm.value * 1000,
            maxTiles: viewMaxTiles.value,
            tileSizeDegrees: tileSizeDegrees.value,
            merged: mergedRender.value,
            distanceLod: distanceLod.value,
            layers: [...displayLayers.value],
            baseElevation: baseElevation.value,
            layerHeight: effectiveLayerHeight.value,
            color: fillColor.value,
            showCodes: labelsVisible.value,
            codeColor: DEFAULT_TILE_MANAGER_CODE_COLOR,
            maxCodeLabels: DEFAULT_TILE_MANAGER_MAX_CODE_LABELS,
            highlightColor: highlightColor.value,
            selectedOpacity: DEFAULT_TILE_MANAGER_SELECTED_OPACITY,
            primitiveOptions: {
                opacity: fillOpacity.value,
                wireframe: {
                    show: true,
                    color: wireframeColor.value,
                    width: wireframeWidth.value,
                    opacity: wireframeOpacity.value
                }
            },
            onTileCountChange: (count) => {
                tileCount.value = count;
                primitiveCount.value = manager?.primitiveCount ?? 0;
                cellCount.value = manager?.cellCount ?? 0;
            }
        });
        status.value = '同步生成';
    }
    syncManager();
    manager.preload();
}

/** 按当前“屏幕可见地面足迹”调度瓦片：任意视角可见区域都能铺满网格。 */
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
        console.error('[TileManagerIntegration] 相机回调失败：', error);
    }
}

function onMapClick(event: { position: Cartesian2 }): void {
    try {
        if (!map || !manager) return;
        const pickedPosition = map.viewer.scene.pickPosition(event.position);
        if (!pickedPosition) return;
        const carto = Cartographic.fromCartesian(pickedPosition);
        const pick = manager.pickAt(
            CesiumMath.toDegrees(carto.longitude),
            CesiumMath.toDegrees(carto.latitude),
            carto.height
        );
        if (!pick) {
            manager.clearHighlight();
            selectedCode.value = '';
            return;
        }
        manager.highlightCell(pick);
        selectedCode.value = pick.code;
    } catch (error) {
        console.error('[TileManagerIntegration] 拾取失败：', error);
    }
}

function flyToCenter(animated: boolean): void {
    if (!map) return;
    const view = {
        destination: Cartesian3.fromDegrees(centerLon.value, centerLat.value, 5200),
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
            // 近地钳制（抬回 1 m）由 SDK CameraInteraction 处理，此处不再重复。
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
            cellCount.value = manager?.cellCount ?? 0;
            updateAutoLevel();
            updateAutoRadius();
        }
    } catch (error) {
        console.error('[TileManagerIntegration] postRender 失败：', error);
    }
}

onMounted(() => {
    if (!mapElement.value) return;
    map = new WmcsViewer(mapElement.value, { navigation: true });
    // 近地友好相机交互（来自 SDK）：左键拖拽 = 屏幕空间平移、滚轮 = 等比缩放、
    // 近地钳制抬回 1 m；同时接管并禁用 Cesium 默认相机控制器，destroy 自动恢复。
    interaction = new CameraInteraction(map.viewer, mapElement.value);

    flyToCenter(false);
    updateAutoRadius();
    ensureManager();

    map.viewer.camera.moveEnd.addEventListener(onCameraMoveEnd);
    clickHandler = new ScreenSpaceEventHandler(map.viewer.scene.canvas);
    clickHandler.setInputAction(onMapClick, ScreenSpaceEventType.LEFT_CLICK);
    removePostRenderListener = map.viewer.scene.postRender.addEventListener(onPostRender);
});

// ─── 实时联动 ─────────────────────────────────────────────────────────────
watch(autoLevel, (enabled) => {
    if (enabled) updateAutoLevel();
});
watch(gridLevel, () => {
    // 级别切换会改变格密度上限，自动模式下同步收敛半径。
    updateAutoRadius();
    // 瓦片边长随级别自适应：先换边长再调度（update 内部按新级别整清重建，
    // 无需重建 Manager/Worker，避免级别切换时双重全量重建导致帧率骤降）。
    manager?.setTileSizeDegrees(tileSizeDegrees.value);
    // 自适应层高随级别：每层高 = 本级格边长（体素近似立方），需整清重生成。
    manager?.setLayerHeight(effectiveLayerHeight.value);
    syncManager();
    manager?.preload();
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
// 瓦片尺寸随级别联动已合并进 watch(gridLevel)（setTileSizeDegrees 免重建）；
// 合并渲染是构造参数：变更后重建 TileManager（Worker 同时重建）。
watch(mergedRender, () => {
    ensureManager();
});
watch(distanceLod, () => {
    ensureManager();
});
watch(baseElevation, () => {
    ensureManager();
});
watch([layerStart, layerEnd], () => {
    manager?.setLayers(displayLayers.value);
});
watch(layerHeightAuto, () => {
    manager?.setLayerHeight(effectiveLayerHeight.value);
});
watch(layerHeight, () => {
    manager?.setLayerHeight(effectiveLayerHeight.value);
});
watch(layerHeightRatio, () => {
    manager?.setLayerHeight(effectiveLayerHeight.value);
});
watch(labelsVisible, (show) => manager?.setShowCodes(show));
watch(fillColor, (color) => manager?.setColor(color));
watch(fillOpacity, (opacity) => manager?.setOpacity(opacity));
watch(highlightColor, (color) => manager?.setHighlightColor(color));
watch(
    [wireframeColor, wireframeWidth, wireframeOpacity],
    () =>
        manager?.setWireframe({
            show: true,
            color: wireframeColor.value,
            width: wireframeWidth.value,
            opacity: wireframeOpacity.value
        })
);

function clearSelection(): void {
    manager?.clearHighlight();
    selectedCode.value = '';
}

function rebuildTiles(): void {
    syncManager();
    manager?.preload();
}

onBeforeUnmount(() => {
    clickHandler?.destroy();
    clickHandler = undefined;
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
    <div class="tile-manager-page">
        <section class="tile-stage" aria-label="TileManager 集成测试">
            <div ref="mapElement" class="tile-stage__map" />

            <aside class="config-panel config-panel--left" aria-label="TileManager 实时监控与样式">
                <header class="config-panel__header">
                    <p class="eyebrow">MONITOR · STYLE</p>
                    <h2>监控与样式</h2>
                    <span>{{ workerActive ? 'Worker' : '同步' }}</span>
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
                        <dt>视域约需</dt>
                        <dd>{{ viewTilesEstimate.toLocaleString() }} 瓦片</dd>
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
                        <dd :class="{ 'info-ok': workerActive, 'info-warn': !workerActive }">{{ status }}</dd>
                    </div>
                    <div class="info-row">
                        <dt>已选</dt>
                        <dd :class="{ 'info-picked': selectedCode }">{{ selectedCode || '—' }}</dd>
                    </div>
                </dl>

                <section class="config-group" aria-label="样式">
                    <header class="config-group__header">
                        <h3>样式</h3>
                        <code>填充 / 边框 / 标签</code>
                    </header>
                    <label class="config-control config-control--color">
                        <span>填充颜色</span>
                        <input v-model="fillColor" type="color" aria-label="填充颜色">
                    </label>
                    <label class="config-control">
                        <span>填充透明度 {{ fillOpacity.toFixed(2) }}</span>
                        <input v-model.number="fillOpacity" type="range" min="0" max="1" step="0.05" aria-label="填充透明度">
                    </label>
                    <label class="config-control config-control--color">
                        <span>边框颜色</span>
                        <input v-model="wireframeColor" type="color" aria-label="边框颜色">
                    </label>
                    <label class="config-control">
                        <span>边框宽度 {{ wireframeWidth.toFixed(1) }} px</span>
                        <input v-model.number="wireframeWidth" type="range" min="0.5" max="6" step="0.5"
                            aria-label="边框宽度">
                    </label>
                    <label class="config-control">
                        <span>边框透明度 {{ wireframeOpacity.toFixed(2) }}</span>
                        <input v-model.number="wireframeOpacity" type="range" min="0" max="1" step="0.05"
                            aria-label="边框透明度">
                    </label>
                    <label class="config-control config-control--color">
                        <span>高亮颜色</span>
                        <input v-model="highlightColor" type="color" aria-label="高亮颜色">
                    </label>
                    <div class="config-toggles">
                        <label class="config-control config-control--toggle">
                            <span>编码标签（近大远小）</span>
                            <input v-model="labelsVisible" type="checkbox" role="switch" aria-label="编码标签">
                        </label>
                    </div>
                </section>
            </aside>

            <aside class="config-panel config-panel--right" aria-label="TileManager 配置面板">
                <header class="config-panel__header">
                    <p class="eyebrow">TILE MANAGER</p>
                    <h2>瓦片调度集成</h2>
                    <span>TileManager · Web Worker 异步生成</span>
                </header>

                <section class="config-group" aria-label="网格配置">
                    <header class="config-group__header">
                        <h3>网格配置</h3>
                        <code>{{ autoLevel ? 'auto · ' : '' }}L{{ gridLevel }} · {{ radiusLabel }}</code>
                    </header>
                    <div class="config-toggles">
                        <label class="config-control config-control--toggle">
                            <span>自动级别（随视域）</span>
                            <input v-model="autoLevel" type="checkbox" role="switch" aria-label="自动级别随视域">
                        </label>
                    </div>
                    <div class="config-toggles">
                        <label class="config-control config-control--toggle">
                            <span>合并渲染（单 primitive）</span>
                            <input v-model="mergedRender" type="checkbox" role="switch" aria-label="合并渲染">
                        </label>
                    </div>
                    <div class="config-toggles">
                        <label class="config-control config-control--toggle">
                            <span>距离 LOD（外围降级）</span>
                            <input v-model="distanceLod" type="checkbox" role="switch" aria-label="距离 LOD">
                        </label>
                    </div>
                    <label class="config-control">
                        <span>对齐级别<span v-if="autoLevel">（自动）</span></span>
                        <select v-model.number="gridLevel" :disabled="autoLevel" aria-label="对齐级别">
                            <option v-for="definition in GEOGRAPHIC_GRID_DEFINITIONS" :key="definition.level"
                                :value="definition.level">
                                L{{ definition.level }} · {{ definition.label }}
                            </option>
                        </select>
                    </label>
                    <div class="config-toggles">
                        <label class="config-control config-control--toggle">
                            <span>半径随高度（自动）</span>
                            <input v-model="radiusAuto" type="checkbox" role="switch" aria-label="半径随高度自动">
                        </label>
                    </div>
                    <label class="config-control">
                        <span>视域半径 {{ radiusLabel }}{{ radiusAuto ? '（自动）' : '（手动）' }}</span>
                        <input v-model.number="radiusLog" type="range" :min="RADIUS_MIN_LOG" :max="RADIUS_MAX_LOG"
                            step="0.01" aria-label="视域半径" :disabled="radiusAuto">
                        <div class="radius-scale"><em>1 m</em><em>20000 km</em></div>
                        <p class="config-note radius-note">
                            <span v-if="radiusAuto">自动 = max(3×高度, 可见范围×1.2) ≤ {{ radiusCapLabel }} · 中心随视线</span>
                            <span v-else>手动 · 本级格密度上限 {{ radiusCapLabel }}</span>
                        </p>
                    </label>
                    <label class="config-control">
                        <span>瓦片尺寸（随级别）</span>
                        <p class="config-note">一级格每边 {{ activeTileDivisions }} 等分 · {{ tileSizeDegrees.toFixed(5) }}°
                        </p>
                    </label>
                    <label class="config-control">
                        <span>瓦片上限（随视域）</span>
                        <p class="config-note">{{ viewMaxTiles.toLocaleString() }}（视域约需 × 1.15 · 硬顶 {{
                            MAX_TILE_CAP.toLocaleString() }}）</p>
                    </label>
                    <label class="config-control">
                        <span>底面抬升 {{ baseElevation }} m</span>
                        <input v-model.number="baseElevation" type="range" min="0" max="200" step="1"
                            aria-label="底面抬升">
                        <p class="config-note">0 = 贴地；抬升后相机低于底面时体素在视线上方，需拉远/抬头查看</p>
                    </label>
                    <div class="config-toggles">
                        <label class="config-control config-control--toggle">
                            <span>层高自适应（随级别）</span>
                            <input v-model="layerHeightAuto" type="checkbox" role="switch" aria-label="层高自适应随级别">
                        </label>
                    </div>
                    <label class="config-control">
                        <span>层高 {{ layerHeightLabel }}{{ layerHeightAuto ? '（自动）' : '（手动）' }}</span>
                        <input v-model.number="layerHeight" type="range" min="1" max="2000" step="1" aria-label="层高"
                            :disabled="layerHeightAuto">
                        <p class="config-note" v-if="layerHeightAuto">自动 = 本级格边长 × {{ Math.round(layerHeightRatio * 100)
                            }}%{{ layerHeightRatio >= 1 ? ' · 接近立方体' : '' }}
                        </p>
                        <p class="config-note" v-else>手动 · 每层高 {{ layerHeightLabel }}</p>
                    </label>
                    <label class="config-control">
                        <span>层高比例 {{ Math.round(layerHeightRatio * 100) }}%（自适应）</span>
                        <input v-model.number="layerHeightRatio" type="range" min="0.05" max="1" step="0.05"
                            aria-label="层高比例" :disabled="!layerHeightAuto">
                        <p class="config-note">层高 = 本级格边长 × {{ Math.round(layerHeightRatio * 100) }}%</p>
                    </label>
                    <div class="config-group__sub">展示高度层 H{{ layerStart }}~H{{ layerEnd }}
                        （{{ displayLayers.length }} 层）</div>
                    <div class="config-toggles">
                        <label class="config-control">
                            <span>起始层</span>
                            <input v-model.number="layerStart" type="number" min="1" step="1" aria-label="起始层">
                        </label>
                        <label class="config-control">
                            <span>结束层</span>
                            <input v-model.number="layerEnd" type="number" min="1" step="1" aria-label="结束层">
                        </label>
                    </div>
                </section>

                <section class="config-group config-group--actions" aria-label="操作">
                    <output class="config-summary" aria-live="polite">
                        <span>驻留 {{ tileCount }} 瓦片 · L{{ gridLevel }} · Worker {{ workerActive ? '启用' : '回退同步'
                            }}</span>
                        <span v-if="selectedCode" class="config-summary__picked">已选 {{ selectedCode }}</span>
                    </output>
                    <div class="config-actions">
                        <button type="button" class="config-button" :disabled="!selectedCode"
                            @click="clearSelection()">清空选中</button>
                        <button type="button" class="config-button" @click="rebuildTiles()">刷新瓦片</button>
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
.tile-manager-page {
    position: relative;
    width: 100%;
    height: calc(100vh - 60px);
    height: calc(100dvh - 60px);
}

.tile-stage {
    position: relative;
    width: 100%;
    height: 100%;
}

.tile-stage__map {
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

/* 细滚动条（WebKit） */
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

/* 左面板：实时监控 + 样式 */
.config-panel--left {
    left: 16px;
    width: 264px;
}

/* 右面板：网格/样式/操作配置 */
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

.info-picked {
    color: #ff9500;
}

.info-ok {
    color: #67d5ff;
}

.info-warn {
    color: #ffb454;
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
.config-control input[type='number']:focus-visible,
.config-control input[type='color']:focus-visible {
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

.radius-note {
    justify-content: space-between;
    gap: 6px;
}

.config-control select:disabled,
.config-control input:disabled {
    opacity: 0.45;
    cursor: not-allowed;
}

.config-control .config-note {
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

.config-control--color {
    grid-template-columns: auto 34px;
    align-items: center;
    justify-content: space-between;
}

.config-control--color input[type='color'] {
    width: 34px;
    height: 24px;
    padding: 0;
    border: 1px solid rgba(255, 255, 255, 0.18);
    border-radius: 5px;
    background: #17272f;
    cursor: pointer;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.config-control--color input[type='color']:hover {
    border-color: #67d5ff;
}

.config-toggles {
    display: flex;
    gap: 8px;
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

/* 开关：胶囊形 switch */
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

/* 多选（H1~H5）：小方块 checkbox */
.config-control--toggle input[type='checkbox']:not([role='switch']) {
    appearance: none;
    -webkit-appearance: none;
    width: 15px;
    height: 15px;
    margin: 0;
    border: 1px solid rgba(255, 255, 255, 0.3);
    border-radius: 4px;
    background: #17272f;
    cursor: pointer;
    display: inline-grid;
    place-content: center;
    transition: border-color 0.15s ease, background 0.15s ease;
}

.config-control--toggle input[type='checkbox']:not([role='switch']):hover {
    border-color: #67d5ff;
}

.config-control--toggle input[type='checkbox']:not([role='switch']):checked {
    border-color: #67d5ff;
    background: #67d5ff;
}

.config-control--toggle input[type='checkbox']:not([role='switch']):checked::after {
    content: '\2713';
    color: #07151c;
    font-size: 10px;
    font-weight: 700;
    line-height: 1;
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

.config-button--primary:hover:not(:disabled) {
    filter: brightness(1.08);
    background: #67d5ff;
}
</style>
