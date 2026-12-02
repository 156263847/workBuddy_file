<script setup lang="ts">
import {
    BeidouGrid3DPrimitive,
    DEFAULT_BEIDOU_GRID_LEVEL_RANGES,
    GEOGRAPHIC_GRID_DEFINITIONS,
    GroundGridLayer,
    WmcsViewer,
    type GeographicGridLevel,
    type GeographicGridLevelMode
} from '@wmcs/cesium';
import { Cartesian3, Cartographic, Math as CesiumMath } from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

/**
 * 网格图层集成测试：GroundGridLayer（九级贴地网格）与
 * BeidouGrid3DPrimitive（GPU 实例化 3D 体素）同屏叠加，
 * 验证双图层互不干扰、配置实时生效。
 */

// ─── 贴地网格（GroundGridLayer）配置 ────────────────────────────────────────
// 默认 auto：贴地网格随视域选级并覆盖视域范围，北斗网格跟随其实际级别。
const groundLevel = ref<GeographicGridLevelMode>('auto');
const groundActiveLevel = ref(1);
const groundColor = ref('#8fa3b8');
const groundWidth = ref(1);
const groundOpacity = ref(0.45);
const groundLabels = ref(true);
const groundVisible = ref(true);
const groundStatus = ref('');

// ─── 北斗 3D 网格（BeidouGrid3DPrimitive）配置 ──────────────────────────────
const centerLon = ref(116.4);
const centerLat = ref(39.9);
// 体素格尺寸与九级网格剖分对齐：格尺寸 = 对齐级别的 resolutionDegrees × 倍数，
// 保证体素边界与 GroundGridLayer 经纬线重合（北斗网格范围即九级网格的整数格）。
const gridLevel = ref(4);
const gridMultiplier = ref(1);
const cellSize = computed(() => {
    const definition = GEOGRAPHIC_GRID_DEFINITIONS.find((item) => item.level === gridLevel.value);
    return (definition?.resolutionDegrees ?? 1 / 60) * gridMultiplier.value;
});
const columns = ref(5);
const rows = ref(5);
const baseElevation = ref(0); // 抬升（米，椭球高）；默认贴地
// 层高随级别自动（参考 BeidouGrid3DExample）：按当前级别的相机高度区间宽
// 比例取整、上限 100m；关闭自动后使用手动层高下拉。
const layerHeightAuto = ref(true);
const manualLayerHeight = ref(100); // 手动层高（米）
const totalLayers = ref(100); // 总层数（H1~H100，可选）
const layerFrom = ref(1); // 展示层范围起点
const layerTo = ref(3); // 展示层范围终点
const frustumCulling = ref(true); // 视锥剔除：只展示视域内体素（默认开，参考示例）
const fillColor = ref('#4dd0ff');
// 默认不填充（只显示线框），需要填充时在面板调整透明度。
const fillOpacity = ref(0);
const wireframeShow = ref(true);
const wireframeColor = ref('#00e5ff');
const wireframeWidth = ref(1.5);
const wireframeOpacity = ref(1); // 边框透明度（默认 1 不透明）
const labelVisible = ref(true); // 显示体素编码标签
const labelColor = ref('#ffffff'); // 编码标签颜色
const highlightColor = ref('#ff9500'); // 点选体素高亮颜色
const grid3dVisible = ref(true);
// 跟随视域（默认开启）：覆盖范围由相机视域决定（SDK 集成控制内部处理）。
const followView = ref(true);

// ─── 运行状态 ──────────────────────────────────────────────────────────────
const cellCount = ref(0);
const buildTime = ref(0);
const cameraHeightM = ref(0); // 相机距地面高度（米）
const fps = ref(0); // 实时帧率
const visibleCount = ref(0); // 视锥剔除后的可见实例数
const lastGeneratedAt = ref('—'); // 最近一次生成时间
const generateCols = ref(0); // 生成列数
const generateRows = ref(0); // 生成行数
const selectedCode = ref(''); // 点选体素编码（九级编码+H层号，SDK onPick 回调同步）

/** 展示高度层（H 层号从 1 起，多选；默认 H1~H3）。 */
const displayLayers = ref<number[]>(Array.from({ length: 3 }, (_, index) => index + 1));
/** 展示层多选 chip 网格默认收起，避免面板过高出现滚动条。 */
const layersExpanded = ref(false);

/** 体素格尺寸近似值（米，用于监控展示）。 */
const cellSizeLabel = computed(() => {
    const meters = cellSize.value * 111_320;
    return meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${Math.round(meters)} m`;
});

/** 相机高度展示文案。 */
const cameraHeightLabel = computed(() =>
    cameraHeightM.value >= 1000
        ? `${(cameraHeightM.value / 1000).toFixed(1)} km`
        : `${Math.round(cameraHeightM.value)} m`
);

/** 右侧面板页签：监控 / 网格 / 样式。 */
type PanelTab = 'info' | 'grid' | 'style';
const activeTab = ref<PanelTab>('info');
const PANEL_TABS: Array<{ key: PanelTab; label: string }> = [
    { key: 'info', label: '实时监控' },
    { key: 'grid', label: '网格配置' },
    { key: 'style', label: '样式' }
];

const GRID_MULTIPLIER_OPTIONS = [1, 2, 4, 8] as const;

const LAYER_HEIGHT_OPTIONS = [25, 50, 100, 200] as const;

/** 可选总层数：H1~H100。 */
const LAYER_COUNT_OPTIONS = Array.from({ length: 100 }, (_, index) => index + 1);
/** 层范围下拉候选（随总层数变化）。 */
const layerRangeOptions = computed(() =>
    Array.from({ length: totalLayers.value }, (_, index) => index + 1)
);

// ─── 自动级别 + 层高随级别（参考 BeidouGrid3DExample）──────────────────────
/** 手动模式（不跟随视域）下按相机距地面高度自动切换九级。 */
const autoLevel = ref(true);

/** 每级高度层层高（米），约为该级别相机高度区间宽的 1/10（圆整）。 */
const LAYER_HEIGHT_BY_LEVEL: Record<GeographicGridLevel, number> = {
    1: 120000, // 120 km
    2: 80000,  // 80 km
    3: 30000,  // 30 km
    4: 7000,   // 7 km
    5: 1000,   // 1 km
    6: 200,    // 200 m
    7: 100,    // 100 m
    8: 25,     // 25 m
    9: 5       // 5 m
};

/** 层高上限（米）。 */
const MAX_LAYER_HEIGHT = 100;

/** 当前层高：自动时随级别变化（上限 100m），手动时取下拉值。 */
const layerHeight = computed(() =>
    layerHeightAuto.value
        ? Math.min(LAYER_HEIGHT_BY_LEVEL[gridLevel.value as GeographicGridLevel] ?? 100, MAX_LAYER_HEIGHT)
        : manualLayerHeight.value
);

/** 当前层高显示文案（km/m 自适应）。 */
const layerHeightLabel = computed(() => formatHeightM(layerHeight.value));

/** LOD 级别配置（相机距地面高度 → 九级级别）已内置 SDK：DEFAULT_BEIDOU_GRID_LEVEL_RANGES。 */
function lodConfigOf(level: GeographicGridLevel) {
    return DEFAULT_BEIDOU_GRID_LEVEL_RANGES.find((item) => item.level === level);
}

/** 高度格式化：1000m 以上用 km，以下用 m。 */
function formatHeightM(meters: number): string {
    if (meters >= 1000) {
        const km = meters / 1000;
        return `${km >= 100 ? Math.round(km) : km} km`;
    }
    return `${meters} m`;
}

/** 当前级别对应的相机高度区间（首级 ≥、末级 <）。 */
const levelRangeLabel = computed(() => {
    const config = lodConfigOf(gridLevel.value as GeographicGridLevel);
    if (!config) return '—';
    const low = formatHeightM(config.heightMin);
    if (!Number.isFinite(config.heightMax)) return `≥ ${low}`;
    if (config.heightMin <= 0) return `< ${formatHeightM(config.heightMax)}`;
    return `${low} ~ ${formatHeightM(config.heightMax)}`;
});

// 跟随视域模式下的覆盖规模限制。
const MAX_FOLLOW_CELLS = 60;
const MIN_FOLLOW_CELLS = 3;

const mapElement = ref<HTMLElement>();

let map: WmcsViewer | undefined;
let groundLayer: GroundGridLayer | undefined;
let grid3d: BeidouGrid3DPrimitive | undefined;
let groundStatusTimer: ReturnType<typeof setTimeout> | undefined;
let removePostRenderListener: (() => void) | undefined;
// 实时监控统计（FPS 节流）。
let lastFrameStamp = 0;
let lastMonitorStamp = 0;
let fpsAccumulator = 0;
let fpsSamples = 0;

const groundLevelLabel = computed(() =>
    groundLevel.value === 'auto'
        ? `auto · 实际 L${groundActiveLevel.value}`
        : `L${groundLevel.value}`
);

// 实际生效的中心/列行：手动模式取面板输入，跟随视域时展示最近一次生成结果。
const activeCenterLon = computed({
    get: () => centerLon.value,
    set: (value: number) => {
        centerLon.value = value;
    }
});
const activeCenterLat = computed({
    get: () => centerLat.value,
    set: (value: number) => {
        centerLat.value = value;
    }
});
const activeColumns = computed({
    get: () => (followView.value ? generateCols.value : columns.value),
    set: (value: number) => {
        columns.value = value;
    }
});
const activeRows = computed({
    get: () => (followView.value ? generateRows.value : rows.value),
    set: (value: number) => {
        rows.value = value;
    }
});

onMounted(() => {
    if (!mapElement.value) return;

    map = new WmcsViewer(mapElement.value, { navigation: true });

    // 近地缩放：关闭内置碰撞检测并手动钳制最低高度 1m（参考 BeidouGrid3DExample），
    // 避免滚轮缩放近地时一跳穿过地球被弹回形成缩放死锁。
    const cameraController = map.viewer.scene.screenSpaceCameraController;
    cameraController.enableCollisionDetection = false;
    cameraController.minimumZoomDistance = 1;

    // 1) 贴地网格：随视域自动选级，相机停止移动后按需重建。
    groundLayer = map.createGroundGridLayer({
        level: groundLevel.value,
        color: groundColor.value,
        width: groundWidth.value,
        opacity: groundOpacity.value,
        showLabels: groundLabels.value,
        maximumLabels: 400,
        onLevelChange: (level) => {
            groundActiveLevel.value = level;
        },
        onRenderLimitExceeded: ({ estimatedLineCount, maximumLines }) => {
            groundStatus.value = `当前视域需绘制 ${estimatedLineCount} 条线（上限 ${maximumLines}），请放大地图`;
            // 相机就位后的正常刷新不再超限时会清除该提示（超限回调不会再次触发）。
            if (groundStatusTimer) clearTimeout(groundStatusTimer);
            groundStatusTimer = setTimeout(() => {
                groundStatus.value = '';
            }, 2500);
        }
    });
    groundActiveLevel.value = groundLayer.activeLevel;

    // 2) 初始视角先就位再创建体素：BeidouGrid3DPrimitive 在构造时即按当前
    //    视域生成（跟随模式）。若先创建再飞行，会先按默认全球视角生成
    //    60×60 体素与近万编码标签、随后立刻重建，造成打开瞬间严重卡顿。
    flyToCenter(false);

    // 3) 北斗 3D 体素：SDK 集成控制（九级规则/自动级别/跟随视域/标签/点选内置）。
    createGrid3d();

    // 4) 实时监控：FPS / 相机高度（仅展示用，网格逻辑全部由 SDK 内部处理）。
    removePostRenderListener = map.viewer.scene.postRender.addEventListener(onPostRender);
});

// ─── 贴地网格 watch ────────────────────────────────────────────────────────
watch(groundLevel, (level) => {
    groundStatus.value = '';
    groundLayer?.setLevel(level);
});

watch([groundColor, groundWidth, groundOpacity], () => {
    groundLayer?.setStyle({
        color: groundColor.value,
        width: groundWidth.value,
        opacity: groundOpacity.value
    });
});

watch(groundLabels, (showLabels) => groundLayer?.setShowLabels(showLabels));

watch(groundVisible, (visible) => groundLayer?.setShow(visible));

// 跟随视域时北斗级别联动贴地实际级别（SDK 内部重建）。
watch(groundActiveLevel, (level) => {
    if (followView.value) grid3d?.setLevel(level as GeographicGridLevel);
});

// ─── 北斗 3D 网格 watch（全部委托给 SDK 集成控制）─────────────────────────
watch(followView, (follow) => {
    if (follow) {
        grid3d?.setFollowView(true);
        grid3d?.setLevel(groundActiveLevel.value as GeographicGridLevel);
    } else {
        grid3d?.setFollowView(false);
        grid3d?.setAutoLevel(autoLevel.value);
        grid3d?.setCenter(centerLon.value, centerLat.value);
        grid3d?.setColumns(columns.value, rows.value);
        grid3d?.setLevel(gridLevel.value as GeographicGridLevel);
    }
});

watch([gridLevel, gridMultiplier], () => {
    if (!followView.value) {
        grid3d?.setLevel(gridLevel.value as GeographicGridLevel);
    }
    grid3d?.setMultiplier(gridMultiplier.value);
});

watch([centerLon, centerLat], () => {
    if (!followView.value) grid3d?.setCenter(centerLon.value, centerLat.value);
});

watch([columns, rows], () => {
    if (!followView.value) grid3d?.setColumns(columns.value, rows.value);
});

watch(autoLevel, (enabled) => grid3d?.setAutoLevel(enabled));

watch(baseElevation, (meters) => grid3d?.setBaseElevation(meters));
watch(layerHeight, (meters) => grid3d?.setLayerHeight(meters));

// 总层数变化：修正范围/展示层不越界并同步到 SDK。
watch(totalLayers, (count) => {
    layerFrom.value = Math.min(layerFrom.value, count);
    layerTo.value = Math.min(layerTo.value, count);
    grid3d?.setTotalLayers(count);
    const clipped = displayLayers.value.filter((layer) => layer <= count);
    if (clipped.length !== displayLayers.value.length) {
        displayLayers.value = clipped;
    }
});

// 展示层（多选）切换：仅同步范围下拉显示（min/max），并同步到 SDK。
watch(displayLayers, (layers) => {
    const sorted = [...layers].sort((a, b) => a - b);
    const from = sorted[0] ?? 1;
    const to = sorted[sorted.length - 1] ?? 1;
    if (layerFrom.value !== from) layerFrom.value = from;
    if (layerTo.value !== to) layerTo.value = to;
    grid3d?.setDisplayLayers([...layers]);
}, { deep: true });

watch(frustumCulling, (enabled) => grid3d?.setFrustumCulling(enabled));
watch(labelVisible, (show) => grid3d?.setShowCodes(show));
watch(labelColor, (color) => grid3d?.setCodeColor(color));
watch(fillColor, (color) => grid3d?.setColor(color));
watch(fillOpacity, (opacity) => grid3d?.setOpacity(opacity));
watch(highlightColor, (color) => grid3d?.setHighlightColor(color));
watch(
    [wireframeShow, wireframeColor, wireframeWidth, wireframeOpacity],
    () =>
        grid3d?.setWireframe({
            show: wireframeShow.value,
            color: wireframeColor.value,
            width: wireframeWidth.value,
            opacity: wireframeOpacity.value
        })
);
watch(grid3dVisible, (visible) => {
    if (grid3d) grid3d.show = visible;
});

onBeforeUnmount(() => {
    if (groundStatusTimer) clearTimeout(groundStatusTimer);
    removePostRenderListener?.();
    removePostRenderListener = undefined;
    groundLayer = undefined;
    grid3d?.destroy();
    grid3d = undefined;
    map?.destroy();
    map = undefined;
});

/** 范围下拉显式应用：把展示层设为第 from ~ 第 to 层的连续区间（与多选互不干扰）。 */
function applyLayerRange(from: number, to: number): void {
    const f = Math.max(Math.min(from, to), 1);
    const t = Math.min(Math.max(from, to), totalLayers.value);
    layerFrom.value = f;
    layerTo.value = t;
    displayLayers.value = Array.from({ length: t - f + 1 }, (_, index) => f + index);
}

/** 全选所有高度层。 */
function selectAllLayers(): void {
    displayLayers.value = Array.from({ length: totalLayers.value }, (_, index) => index + 1);
}

/** 创建集成控制模式的北斗 3D 网格（九级规则/自动级别/跟随视域/标签/点选均由 SDK 内部处理）。 */
function createGrid3d(): void {
    if (!map || grid3d) return;
    grid3d = new BeidouGrid3DPrimitive([], {
        scene: map.viewer.scene,
        color: fillColor.value,
        opacity: fillOpacity.value,
        wireframe: {
            show: wireframeShow.value,
            color: wireframeColor.value,
            width: wireframeWidth.value,
            opacity: wireframeOpacity.value
        },
        show: grid3dVisible.value,
        // ── 集成控制配置 ────────────────────────────────────────────
        level: gridLevel.value as GeographicGridLevel,
        multiplier: gridMultiplier.value,
        autoLevel: autoLevel.value,
        followView: followView.value,
        center: { longitude: centerLon.value, latitude: centerLat.value },
        columns: columns.value,
        rows: rows.value,
        maxFollowColumns: MAX_FOLLOW_CELLS,
        minFollowColumns: MIN_FOLLOW_CELLS,
        baseElevation: baseElevation.value,
        layerHeight: layerHeight.value,
        totalLayers: totalLayers.value,
        displayLayers: [...displayLayers.value],
        frustumCulling: frustumCulling.value,
        pickEnabled: true,
        showCodes: labelVisible.value,
        codeColor: labelColor.value,
        highlightColor: highlightColor.value,
        selectedOpacity: SELECTED_OPACITY,
        onLevelChange: (level) => {
            // 级别回写（手动模式面板显示；跟随模式也会随视域刷新）。
            if (gridLevel.value !== level) gridLevel.value = level;
        },
        onCellsUpdated: (info) => {
            generateCols.value = info.columns;
            generateRows.value = info.rows;
            buildTime.value = info.elapsedMs;
            cellCount.value = info.cellCount;
            lastGeneratedAt.value = new Date().toLocaleTimeString();
        },
        onVisibilityUpdated: (visible) => {
            visibleCount.value = visible;
        },
        onPick: (info) => {
            selectedCode.value = info?.code ?? '';
        }
    });
    map.viewer.scene.primitives.add(grid3d);
}

/** “重建网格”按钮：按当前面板配置重新生成体素。 */
function rebuildAll(): void {
    if (!map) return;
    if (!grid3d) {
        createGrid3d();
        return;
    }
    // 同步最新面板配置后整体重建（SDK 内部按级别/视域重新生成）。
    grid3d.setFollowView(followView.value);
    grid3d.setLevel(
        (followView.value ? groundActiveLevel.value : gridLevel.value) as GeographicGridLevel
    );
    grid3d.setMultiplier(gridMultiplier.value);
    grid3d.setCenter(centerLon.value, centerLat.value);
    grid3d.setColumns(columns.value, rows.value);
    grid3d.setAutoLevel(autoLevel.value);
    grid3d.setBaseElevation(baseElevation.value);
    grid3d.setLayerHeight(layerHeight.value);
    grid3d.setTotalLayers(totalLayers.value);
    grid3d.setDisplayLayers([...displayLayers.value]);
    grid3d.rebuild();
}

function flyToCenter(animated: boolean): void {
    if (!map) return;
    // 相机高度按网格范围动态计算，保证整体网格完整可见；
    // 60° 俯角斜视让垂直分层（多层体素）可见。
    const spanMeters = cellSize.value * Math.max(activeColumns.value, activeRows.value) * 111_320;
    const height = Math.max(spanMeters * 1.2, 800);
    const view = {
        destination: Cartesian3.fromDegrees(centerLon.value, centerLat.value, height),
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

/** 渲染回调：统计 FPS 与相机高度（异常必须捕获）。 */
function onPostRender(): void {
    try {
        postRenderTick();
    } catch (error) {
        console.error('[GridIntegrationView] postRender 处理失败：', error);
    }
}

/** 相机距地面高度（米）：椭球面高度减去地形高度。 */
function currentCameraHeightM(): number {
    if (!map) return 0;
    const carto = map.viewer.camera.positionCartographic;
    if (!carto) return 0;
    const terrainHeight = map.viewer.scene.globe.getHeight(carto) ?? 0;
    return Math.max(carto.height - terrainHeight, 0);
}

function postRenderTick(): void {
    const now = performance.now();
    // 自定义近地钳制：相机不得低于地表（椭球面）1m，防止缩放穿入地下
    // （碰撞检测已关闭，由这里兜底，参考 BeidouGrid3DExample）。
    if (map) {
        const camera = map.viewer.camera;
        const carto = camera.positionCartographic;
        if (carto && carto.height < 1) {
            camera.position = map.viewer.scene.globe.ellipsoid.cartographicToCartesian(
                new Cartographic(carto.longitude, carto.latitude, 1)
            );
        }
    }
    if (lastFrameStamp > 0) {
        fpsAccumulator += now - lastFrameStamp;
        fpsSamples += 1;
    }
    lastFrameStamp = now;

    if (now - lastMonitorStamp < 500) return;
    lastMonitorStamp = now;
    if (fpsSamples > 0) {
        fps.value = Math.round(1000 / (fpsAccumulator / fpsSamples));
        fpsAccumulator = 0;
        fpsSamples = 0;
    }
    const height = currentCameraHeightM();
    cameraHeightM.value = height;
    // 自动级别由 SDK 集成控制内部处理（相机高度变化时自动切级）。
}

// ── 点选体素 ─────────────────────────────────────────────────
/** 选中体素固定填充透明度（不受填充透明度影响）。 */
const SELECTED_OPACITY = 0.2;

/** 清空点选高亮。 */
function clearSelection(): void {
    grid3d?.clearSelection();
    selectedCode.value = '';
}

/** 销毁北斗 3D 网格（释放 GPU 资源；之后点“重建网格”可重新生成）。 */
function destroyGrid(): void {
    if (!map || !grid3d) return;
    grid3d.destroy();
    map.viewer.scene.primitives.remove(grid3d as never);
    grid3d = undefined;
    cellCount.value = 0;
    visibleCount.value = 0;
    generateCols.value = 0;
    generateRows.value = 0;
    selectedCode.value = '';
}
</script>

<template>
    <div class="grid-integration-page">
        <section class="integration-stage" aria-label="网格图层集成测试">
            <div ref="mapElement" class="integration-stage__map" />

            <aside class="config-panel config-panel--left" aria-label="贴地网格配置面板">
                <header class="config-panel__header">
                    <p class="eyebrow">GROUND GRID</p>
                    <h2>贴地网格</h2>
                    <span>GroundGridLayer · 九级经纬网</span>
                </header>

                <section class="config-group" aria-label="贴地网格配置">
                    <header class="config-group__header">
                        <h3>贴地网格</h3>
                        <code>{{ groundLevelLabel }}</code>
                    </header>

                    <label class="config-control">
                        <span>级别</span>
                        <select v-model="groundLevel" aria-label="贴地网格级别">
                            <option value="auto">auto · 随视域</option>
                            <option v-for="definition in GEOGRAPHIC_GRID_DEFINITIONS" :key="definition.level"
                                :value="definition.level">
                                L{{ definition.level }} · {{ definition.label }}
                            </option>
                        </select>
                    </label>

                    <label class="config-control config-control--color">
                        <span>颜色</span>
                        <input v-model="groundColor" type="color" aria-label="贴地网格线颜色">
                    </label>

                    <label class="config-control">
                        <span>线宽 {{ groundWidth.toFixed(1) }} px</span>
                        <input v-model.number="groundWidth" type="range" min="0.5" max="3" step="0.5"
                            aria-label="贴地网格线宽">
                    </label>

                    <label class="config-control">
                        <span>透明度 {{ groundOpacity.toFixed(2) }}</span>
                        <input v-model.number="groundOpacity" type="range" min="0" max="1" step="0.05"
                            aria-label="贴地网格透明度">
                    </label>

                    <div class="config-toggles">
                        <label class="config-control config-control--toggle">
                            <span>编码</span>
                            <input v-model="groundLabels" type="checkbox" role="switch" aria-label="显示网格编码">
                        </label>
                        <label class="config-control config-control--toggle">
                            <span>显示</span>
                            <input v-model="groundVisible" type="checkbox" role="switch" aria-label="显示贴地网格">
                        </label>
                    </div>

                    <p v-if="groundStatus" class="config-status" role="status">{{ groundStatus }}</p>
                </section>

            </aside>

            <aside class="config-panel config-panel--right" aria-label="北斗 3D 网格配置面板">
                <header class="config-panel__header">
                    <p class="eyebrow">BEIDOU 3D GRID</p>
                    <h2>北斗 3D 网格</h2>
                    <span>BeidouGrid3DPrimitive · GPU 实例化体素</span>
                </header>

                <nav class="panel-tabs" role="tablist" aria-label="北斗网格设置分类">
                    <button v-for="tab in PANEL_TABS" :key="tab.key" type="button" role="tab" class="panel-tab"
                        :class="{ 'panel-tab--active': activeTab === tab.key }" :aria-selected="activeTab === tab.key"
                        @click="activeTab = tab.key">
                        {{ tab.label }}
                    </button>
                </nav>

                <section v-show="activeTab === 'info'" class="config-group" aria-label="北斗网格实时监控">
                    <dl class="info-list">
                        <div class="info-row">
                            <dt>相机高度</dt>
                            <dd>{{ cameraHeightLabel }}</dd>
                        </div>
                        <div class="info-row">
                            <dt>FPS</dt>
                            <dd>{{ fps }}</dd>
                        </div>
                        <div class="info-row">
                            <dt>级别 / 格尺寸</dt>
                            <dd>L{{ gridLevel }} · {{ cellSizeLabel }}</dd>
                        </div>
                        <div class="info-row">
                            <dt>级别高度区间</dt>
                            <dd>{{ levelRangeLabel }}</dd>
                        </div>
                        <div class="info-row">
                            <dt>生成时间</dt>
                            <dd>{{ buildTime }} ms · {{ lastGeneratedAt }}</dd>
                        </div>
                        <div class="info-row">
                            <dt>网格尺寸</dt>
                            <dd>{{ generateCols }} × {{ generateRows }} 列 · 高 {{ layerHeightLabel }}</dd>
                        </div>
                        <div class="info-row">
                            <dt>实例 / 可见</dt>
                            <dd>{{ cellCount.toLocaleString() }} / {{ visibleCount.toLocaleString() }}</dd>
                        </div>
                        <div class="info-row">
                            <dt>生成中心</dt>
                            <dd>{{ activeCenterLon.toFixed(3) }}°E, {{ activeCenterLat.toFixed(3) }}°N</dd>
                        </div>
                    </dl>
                    <p class="info-note">体素格与贴地九级网格同源剖分，边界完全重叠；点击地图体素可点选高亮。</p>
                </section>

                <section v-show="activeTab === 'grid'" class="config-group" aria-label="北斗 3D 网格配置">
                    <header class="config-group__header">
                        <h3>网格配置</h3>
                        <code>{{ cellCount }} 实例</code>
                    </header>

                    <p class="config-note">L{{ gridLevel }} 级 · 格约 {{ cellSizeLabel }} · 层高 {{ layerHeightLabel }} · 展示
                        {{ displayLayers.length }} 层</p>

                    <div class="config-group__sub">模式开关</div>
                    <div class="config-toggles">
                        <label class="config-control config-control--toggle">
                            <span>跟随视域</span>
                            <input v-model="followView" type="checkbox" role="switch" aria-label="北斗网格跟随视域">
                        </label>
                        <label class="config-control config-control--toggle">
                            <span>自动级别<span v-if="followView">（贴地）</span></span>
                            <input v-model="autoLevel" type="checkbox" role="switch" :disabled="followView"
                                aria-label="按相机高度自动切换级别">
                        </label>
                        <label class="config-control config-control--toggle">
                            <span>视锥剔除</span>
                            <input v-model="frustumCulling" type="checkbox" role="switch" aria-label="视锥剔除">
                        </label>
                        <label class="config-control config-control--toggle">
                            <span>显示网格</span>
                            <input v-model="grid3dVisible" type="checkbox" role="switch" aria-label="显示北斗 3D 网格">
                        </label>
                    </div>

                    <template v-if="!followView">
                        <div class="config-group__sub">覆盖范围</div>
                        <div class="config-grid">
                            <label class="config-control">
                                <span>中心经度</span>
                                <input v-model.number="activeCenterLon" type="number" step="0.01" aria-label="中心经度">
                            </label>
                            <label class="config-control">
                                <span>中心纬度</span>
                                <input v-model.number="activeCenterLat" type="number" step="0.01" aria-label="中心纬度">
                            </label>
                            <label class="config-control">
                                <span>列数</span>
                                <input v-model.number="activeColumns" type="number" min="1" aria-label="体素列数">
                            </label>
                            <label class="config-control">
                                <span>行数</span>
                                <input v-model.number="activeRows" type="number" min="1" aria-label="体素行数">
                            </label>
                        </div>
                    </template>

                    <div class="config-group__sub">对齐与抬升</div>
                    <div class="config-grid">
                        <label class="config-control">
                            <span>对齐九级<span v-if="followView">（随贴地）</span></span>
                            <select v-model.number="gridLevel" :disabled="followView" aria-label="体素对齐级别">
                                <option v-for="definition in GEOGRAPHIC_GRID_DEFINITIONS" :key="definition.level"
                                    :value="definition.level">
                                    L{{ definition.level }} · {{ definition.label }}
                                </option>
                            </select>
                        </label>
                        <label class="config-control">
                            <span>格倍数</span>
                            <select v-model.number="gridMultiplier" aria-label="体素格倍数">
                                <option v-for="multiplier in GRID_MULTIPLIER_OPTIONS" :key="multiplier"
                                    :value="multiplier">
                                    × {{ multiplier }}
                                </option>
                            </select>
                        </label>
                    </div>

                    <label class="config-control config-control--range">
                        <span>抬升（米）</span>
                        <div class="config-range">
                            <input v-model.number="baseElevation" type="range" min="0" max="500" step="10"
                                aria-label="网格抬升高度">
                            <input v-model.number="baseElevation" type="number" min="0" max="1000" step="10"
                                aria-label="网格抬升高度数值">
                        </div>
                    </label>

                    <div class="config-group__sub">垂直分层</div>
                    <div class="config-grid">
                        <label class="config-control config-control--toggle">
                            <span>层高随级别</span>
                            <input v-model="layerHeightAuto" type="checkbox" role="switch" aria-label="层高随级别自动">
                        </label>
                        <label class="config-control">
                            <span>总层数</span>
                            <select v-model.number="totalLayers" aria-label="体素总层数">
                                <option v-for="count in LAYER_COUNT_OPTIONS" :key="count" :value="count">
                                    H1 ~ H{{ count }}
                                </option>
                            </select>
                        </label>
                    </div>

                    <label v-if="!layerHeightAuto" class="config-control">
                        <span>手动层高</span>
                        <select v-model.number="manualLayerHeight" aria-label="体素层高">
                            <option v-for="height in LAYER_HEIGHT_OPTIONS" :key="height" :value="height">
                                {{ height }} m
                            </option>
                        </select>
                    </label>

                    <p class="config-note">
                        当前层高 {{ layerHeightLabel }} · H1 = 抬升 ~ 抬升+层高<template
                            v-if="layerHeightAuto">（随级别）</template><template v-else>（手动）</template>
                    </p>

                    <div class="config-group__sub">展示高度层</div>
                    <div class="config-grid">
                        <label class="config-control">
                            <span>展示层（起）</span>
                            <select :value="layerFrom" aria-label="展示层起点"
                                @change="applyLayerRange(Number(($event.target as HTMLSelectElement).value), layerTo)">
                                <option v-for="layer in layerRangeOptions" :key="layer" :value="layer">
                                    H{{ layer }}
                                </option>
                            </select>
                        </label>
                        <label class="config-control">
                            <span>展示层（止）</span>
                            <select :value="layerTo" aria-label="展示层终点"
                                @change="applyLayerRange(layerFrom, Number(($event.target as HTMLSelectElement).value))">
                                <option v-for="layer in layerRangeOptions" :key="layer" :value="layer">
                                    H{{ layer }}
                                </option>
                            </select>
                        </label>
                    </div>

                    <p class="config-note">
                        当前展示 H{{ Math.min(layerFrom, layerTo) }} ~ H{{ Math.max(layerFrom, layerTo) }}（{{
                            formatHeightM((Math.min(layerFrom, layerTo) - 1) * layerHeight) }} ~
                        {{ formatHeightM(Math.max(layerFrom, layerTo) * layerHeight) }}）
                    </p>

                    <div class="config-control config-control--layers">
                        <div class="config-layer-head">
                            <span>展示高度层（{{ displayLayers.length }} 层）</span>
                            <button type="button" class="config-button config-button--tiny"
                                :aria-expanded="layersExpanded" @click="layersExpanded = !layersExpanded">
                                {{ layersExpanded ? '收起' : '展开选择' }}
                            </button>
                        </div>
                        <div v-if="layersExpanded" class="config-layer-list">
                            <label v-for="n in totalLayers" :key="n" class="config-layer-option"
                                :class="{ 'is-active': displayLayers.includes(n) }">
                                <input v-model="displayLayers" type="checkbox" :value="n" aria-label="选择高度层 H{{ n }}">
                                <span>H{{ n }}</span>
                            </label>
                        </div>
                        <div class="config-layer-actions">
                            <button type="button" class="config-button config-button--tiny" @click="selectAllLayers()">
                                全选
                            </button>
                            <button type="button" class="config-button config-button--tiny"
                                @click="displayLayers = [1]">
                                仅第一层
                            </button>
                            <button type="button" class="config-button config-button--tiny" @click="displayLayers = []">
                                清空
                            </button>
                        </div>
                    </div>
                </section>

                <section v-show="activeTab === 'style'" class="config-group" aria-label="北斗网格样式">
                    <header class="config-group__header">
                        <h3>样式</h3>
                        <code>填充 / 边框 / 标签</code>
                    </header>

                    <label class="config-control config-control--color">
                        <span>填充颜色</span>
                        <input v-model="fillColor" type="color" aria-label="体素填充颜色">
                    </label>

                    <label class="config-control">
                        <span>填充透明度 {{ fillOpacity.toFixed(2) }}</span>
                        <input v-model.number="fillOpacity" type="range" min="0" max="1" step="0.05"
                            aria-label="体素填充透明度">
                    </label>

                    <div class="config-grid">
                        <label class="config-control config-control--color">
                            <span>边框颜色</span>
                            <input v-model="wireframeColor" type="color" aria-label="体素边框颜色">
                        </label>
                        <label class="config-control">
                            <span>边框宽度 {{ wireframeWidth.toFixed(1) }} px</span>
                            <input v-model.number="wireframeWidth" type="range" min="0.5" max="4" step="0.5"
                                aria-label="体素边框宽度">
                        </label>
                    </div>

                    <label class="config-control">
                        <span>边框透明度 {{ wireframeOpacity.toFixed(2) }}</span>
                        <input v-model.number="wireframeOpacity" type="range" min="0" max="1" step="0.05"
                            aria-label="体素边框透明度">
                    </label>

                    <div class="config-toggles">
                        <label class="config-control config-control--toggle">
                            <span>边框</span>
                            <input v-model="wireframeShow" type="checkbox" role="switch" aria-label="显示体素边框">
                        </label>
                        <label class="config-control config-control--toggle">
                            <span>编码标签</span>
                            <input v-model="labelVisible" type="checkbox" role="switch" aria-label="显示体素编码标签">
                        </label>
                    </div>

                    <label class="config-control config-control--color">
                        <span>标签颜色</span>
                        <input v-model="labelColor" type="color" aria-label="体素编码标签颜色">
                    </label>

                    <label class="config-control config-control--color">
                        <span>点选高亮</span>
                        <input v-model="highlightColor" type="color" aria-label="点选高亮颜色">
                    </label>
                </section>

                <section class="config-group config-group--actions" aria-label="集成测试操作">
                    <output class="config-summary" aria-live="polite">
                        <span>贴地 L{{ groundActiveLevel }} · 体素 L{{ gridLevel }}×{{ gridMultiplier }} ·
                            {{ activeColumns }}×{{ activeRows }} · {{ cellCount }} 实例</span>
                        <span v-if="buildTime > 0">重建耗时 {{ buildTime }} ms</span>
                        <span v-if="selectedCode" class="config-summary__picked">已选 {{ selectedCode }}</span>
                    </output>
                    <div class="config-actions">
                        <button type="button" class="config-button" :disabled="!selectedCode"
                            @click="clearSelection()">清空选中</button>
                        <button type="button" class="config-button" @click="rebuildAll()">重建网格</button>
                        <button type="button" class="config-button config-button--primary" @click="flyToCenter(true)">
                            初始视角
                        </button>
                        <button type="button" class="config-button" :disabled="cellCount === 0"
                            @click="destroyGrid()">销毁网格</button>
                    </div>
                </section>
            </aside>
        </section>
    </div>
</template>

<style scoped>
.grid-integration-page {
    position: relative;
    width: 100%;
    height: calc(100vh - 60px);
    height: calc(100dvh - 60px);
}

.integration-stage {
    position: relative;
    width: 100%;
    height: 100%;
}

.integration-stage__map {
    width: 100%;
    height: 100%;
}

.config-panel {
    position: absolute;
    top: 16px;
    bottom: 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 248px;
    padding: 10px;
    overflow-y: auto;
    border-radius: 10px;
    background: rgba(12, 19, 24, 0.88);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.4);
    color: #d7e6ef;
    font-size: 12px;
}

.config-panel--left {
    left: 16px;
}

.config-panel--right {
    right: 16px;
    /* 右侧面板内容较多（三页签 + 分组控件），适当拉宽避免文字换行。 */
    width: 340px;
}

.config-panel__header {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-bottom: 8px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.14);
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
}

.config-panel__header span {
    color: #8fa3b0;
    font-size: 11px;
}

.config-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-bottom: 6px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.config-group--actions {
    margin-top: auto;
    padding-bottom: 0;
    border-bottom: none;
}

.config-group__header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
}

.config-group__header h3 {
    margin: 0;
    color: #eaf3f8;
    font-size: 12px;
}

.config-group__header code {
    color: #67d5ff;
    font-size: 10px;
}

.panel-tabs {
    display: flex;
    gap: 4px;
    padding: 2px;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.06);
}

.panel-tab {
    flex: 1;
    height: 24px;
    border: none;
    border-radius: 4px;
    color: #b8c8ce;
    background: transparent;
    font-size: 11px;
    cursor: pointer;
}

.panel-tab--active {
    color: #07151c;
    background: #67d5ff;
    font-weight: 600;
}

.info-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
}

.info-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
}

.info-row dt {
    color: #b8c8ce;
    font-size: 10px;
    white-space: nowrap;
}

.info-row dd {
    margin: 0;
    color: #eaf3f8;
    font-size: 11px;
    text-align: right;
}

.info-note {
    margin: 0;
    color: #8fa3b0;
    font-size: 9px;
    line-height: 1.5;
}

.config-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
}

.config-control {
    display: grid;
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
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: 4px;
    color: #f4f8fa;
    background: #17272f;
    font-size: 11px;
}

.config-control input[type='range'] {
    width: 100%;
    accent-color: #67d5ff;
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
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: 4px;
    background: #17272f;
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

.config-control--toggle input[type='checkbox'] {
    accent-color: #67d5ff;
}

.config-control--toggle>span {
    white-space: nowrap;
}

.config-note {
    margin: 0;
    color: #8fa3b0;
    font-size: 9px;
    line-height: 1.4;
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

.config-control select:disabled,
.config-control input:disabled {
    opacity: 0.45;
    cursor: not-allowed;
}

.config-control--range .config-range {
    display: grid;
    grid-template-columns: 1fr 62px;
    align-items: center;
    gap: 8px;
}

.config-control--layers {
    gap: 4px;
}

.config-layer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}

.config-layer-head>span {
    color: #b8c8ce;
    font-size: 10px;
    line-height: 1;
}

.config-layer-list {
    display: grid;
    grid-template-columns: repeat(12, 1fr);
    gap: 3px;
    padding: 4px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 5px;
    background: rgba(0, 0, 0, 0.18);
}

.config-layer-option {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 16px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 3px;
    color: #8fa3b0;
    background: rgba(255, 255, 255, 0.05);
    font-size: 9px;
    cursor: pointer;
    user-select: none;
    transition: color 0.12s, background 0.12s, border-color 0.12s;
}

.config-layer-option:hover {
    border-color: rgba(103, 213, 255, 0.6);
    color: #d7e6ef;
}

.config-layer-option.is-active {
    border-color: #67d5ff;
    color: #07151c;
    background: #67d5ff;
    font-weight: 600;
}

.config-layer-option input[type='checkbox'] {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
}

.config-layer-actions {
    display: flex;
    gap: 6px;
}

.config-button--tiny {
    height: 20px;
    padding: 0 8px;
    font-size: 9px;
}

.config-status {
    margin: 0;
    padding: 7px 9px;
    border-radius: 5px;
    color: #ffd166;
    background: rgba(255, 209, 102, 0.1);
    font-size: 11px;
    line-height: 1.5;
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

.config-button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
}

.config-button {
    height: 32px;
    border: 1px solid rgba(255, 255, 255, 0.24);
    border-radius: 5px;
    color: #d7e6ef;
    background: #17272f;
    font-size: 12px;
    cursor: pointer;
}

.config-button:hover {
    border-color: #67d5ff;
}

.config-button--primary {
    border-color: #67d5ff;
    color: #07151c;
    background: #67d5ff;
    font-weight: 600;
}

.config-button--primary:hover {
    filter: brightness(1.1);
}
</style>
