<script setup lang="ts">
import {
    DEFAULT_BEIDOU_GRID_LEVEL_RANGES,
    GridInstanceLayer,
    WmcsViewer,
    heightToLevel,
    type GeographicGridDisplayLevel,
    type GeographicGridLevel,
    type GridInstanceCell,
    type GridInstanceLevelMode
} from '@wmcs/cesium';
import { Cartesian3, Color, Math as CesiumMath } from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const mapElement = ref<HTMLElement>();
const selectedLevel = ref<GridInstanceLevelMode>('auto');
const autoLevel = ref(true); // 高度 LOD：按相机距地面高度自动切换级别
const showGridLabels = ref(true);
const activeLevel = ref<GeographicGridDisplayLevel>(0);
const cameraHeightM = ref(0);
const hoveredCell = ref<GridInstanceCell | undefined>();
const selectedCell = ref<GridInstanceCell | undefined>();

const LEVEL_OPTIONS: ReadonlyArray<{ value: GridInstanceLevelMode; label: string }> = [
    { value: 'auto', label: 'auto' },
    ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((level) => ({
        value: level as GridInstanceLevelMode,
        label: String(level)
    }))
];

let map: WmcsViewer | undefined;
let layer: GridInstanceLayer | undefined;

/** LOD 级别配置（相机距地面高度 → 九级级别）已内置 SDK：DEFAULT_BEIDOU_GRID_LEVEL_RANGES。 */
function lodConfigOf(level: GeographicGridDisplayLevel) {
    return DEFAULT_BEIDOU_GRID_LEVEL_RANGES.find((item) => item.level === level);
}

/** 高度格式化：1000m 以上用 km，以下用 m。 */
function formatHeightM(meters: number): string {
    if (meters >= 1000) {
        const km = meters / 1000;
        return km >= 100 ? `${Math.round(km)} km` : `${km} km`;
    }
    return `${meters} m`;
}

/** 当前级别对应的高度区间（首级 ≥、末级 <）。 */
const levelRangeLabel = computed(() => {
    const config = lodConfigOf(activeLevel.value);
    if (!config) return '—';
    const low = formatHeightM(config.heightMin);
    if (!Number.isFinite(config.heightMax)) return `≥ ${low}`;
    if (config.heightMin <= 0) return `< ${formatHeightM(config.heightMax)}`;
    return `${low} ~ ${formatHeightM(config.heightMax)}`;
});

const cameraHeightLabel = computed(() => formatHeightM(cameraHeightM.value));

/** 相机距离地面高度（米）。 */
function currentCameraHeightM(): number {
    if (!map) return 0;
    const viewer = map.viewer;
    const carto = viewer.camera.positionCartographic;
    if (!carto) return 0;
    const globe = viewer.scene.globe;
    if (!globe) return 0;
    return Math.max(0, carto.height - (globe.getHeight(carto) ?? 0));
}

/** 手动级别（高度 LOD 关闭时生效）。 */
function applyLevel(): void {
    if (autoLevel.value) return;
    layer?.setLevel(selectedLevel.value);
}

function applyLabels(): void {
    layer?.setShowLabels(showGridLabels.value);
}

function clearSelection(): void {
    layer?.clearSelection();
}

/** 每 500ms 检查一次相机高度并应用高度 LOD 选级。 */
let lastLodCheckStamp = 0;
function onPostRender(): void {
    try {
        const now = performance.now();
        if (now - lastLodCheckStamp < 500) return;
        lastLodCheckStamp = now;
        const height = currentCameraHeightM();
        cameraHeightM.value = height;
        if (!autoLevel.value || !layer) return;
        const level = heightToLevel(height, activeLevel.value as GeographicGridLevel);
        if (level !== activeLevel.value) {
            layer.setLevel(level);
        }
    } catch (error) {
        console.error('[GridInstanceExample] LOD 检查失败：', error);
    }
}

onMounted(() => {
    if (!mapElement.value) return;
    map = new WmcsViewer(mapElement.value, { navigation: true });
    map.viewer.scene.globe.baseColor = Color.fromCssColorString('#0d1b22');

    // GPU 实例化九级网格：单元批量单次 Draw Call 绘制，不用影像瓦片。
    // 分级规则（0~9）与编码规则复用 grid-code，与影像方案完全一致。
    layer = new GridInstanceLayer(map.viewer, {
        level: 1,
        minCellPixels: 28,
        showLabels: true,
        onLevelChange: (level) => {
            activeLevel.value = level;
        },
        onHoverChange: (cell) => {
            hoveredCell.value = cell;
        },
        onSelect: (cell) => {
            selectedCell.value = cell;
        }
    });
    activeLevel.value = layer.activeLevel;

    map.viewer.camera.setView({
        // 斜视初始视角：俯视时滚轮 zoom 沿视线直达地面、一步穿入地内，
        // 会让 Globe 瓦片调度崩溃（createPotentiallyVisibleSet）；
        // 斜视（同 BeidouGrid3D）下滚轮缩放自然收敛、不穿地。
        destination: Cartesian3.fromDegrees(110, 33, 350000),
        orientation: {
            heading: 0,
            pitch: -CesiumMath.toRadians(60),
            roll: 0
        }
    });

    // 高度 LOD：每 500ms 按相机距地面高度自动切级；初始级别立即修正。
    map.viewer.scene.postRender.addEventListener(onPostRender);
    if (autoLevel.value) {
        layer.setLevel(heightToLevel(currentCameraHeightM(), 1));
    }

    // 调试用：暴露实例。
    (window as { __wmcsGridInstanceLayer?: GridInstanceLayer })
        .__wmcsGridInstanceLayer = layer;
    (window as { __wmcsMapViewer?: unknown }).__wmcsMapViewer = map.viewer;
});

// 高度 LOD 开关：开启时立即按当前高度切级，关闭时恢复手动选择。
watch(autoLevel, (enabled) => {
    if (enabled && layer) {
        layer.setLevel(heightToLevel(currentCameraHeightM(), activeLevel.value as GeographicGridLevel));
    } else {
        layer?.setLevel(selectedLevel.value);
    }
});

onBeforeUnmount(() => {
    map?.viewer.scene.postRender.removeEventListener(onPostRender);
    layer?.destroy();
    layer = undefined;
    map?.destroy();
    map = undefined;
    delete (window as { __wmcsGridInstanceLayer?: GridInstanceLayer })
        .__wmcsGridInstanceLayer;
    delete (window as { __wmcsMapViewer?: unknown }).__wmcsMapViewer;
});
</script>

<template>
    <div class="grid-instance-example">
        <div ref="mapElement" class="grid-instance-example__map" />

        <div class="grid-toolbar" aria-label="GPU 实例化网格控制">
            <label class="grid-control grid-control--level">
                <span>级别</span>
                <select v-model="selectedLevel" aria-label="网格级别" :disabled="autoLevel" @change="applyLevel">
                    <option v-for="option in LEVEL_OPTIONS" :key="option.label" :value="option.value">
                        {{ option.label }}
                    </option>
                </select>
            </label>

            <label class="grid-control grid-control--toggle">
                <span>高度LOD</span>
                <input v-model="autoLevel" type="checkbox" role="switch" aria-label="按相机高度自动切换网格级别">
            </label>

            <label class="grid-control grid-control--toggle">
                <span>编码</span>
                <input v-model="showGridLabels" type="checkbox" role="switch" aria-label="显示网格编码" @change="applyLabels">
            </label>

            <button class="grid-clear" type="button" @click="clearSelection">清除选中</button>

            <output class="grid-code" aria-live="polite">
                <span>当前 {{ activeLevel }} 级 · {{ cameraHeightLabel }} · {{ levelRangeLabel }}</span>
                <strong>{{ selectedCell?.code ?? '左键点击单元选中' }}</strong>
                <small v-if="hoveredCell && !selectedCell">悬浮 {{ hoveredCell.code ?? '0 级' }}</small>
            </output>
        </div>

        <p class="grid-hint" role="note">
            高度 LOD：相机距地面高度自动切换级别（1 级 ≥1200km … 9 级 &lt;40m，边界 ±15% 滞回）·
            悬浮高亮 · 左键选中 · 右键清除 — 单元为 GPU 批量实例，非瓦片纹理
        </p>
    </div>
</template>

<style scoped>
.grid-instance-example,
.grid-instance-example__map {
    width: 100%;
}

.grid-instance-example {
    position: relative;
    height: 100%;
    overflow: hidden;
    background: #101820;
}

.grid-instance-example__map {
    height: 100%;
}

.grid-toolbar {
    position: absolute;
    z-index: 3;
    top: 12px;
    right: 12px;
    left: 12px;
    display: grid;
    grid-template-columns: minmax(110px, 1fr) 48px 48px 92px minmax(160px, 1.6fr);
    align-items: end;
    gap: 8px;
    padding: 10px;
    border: 1px solid rgb(255 255 255 / 24%);
    border-radius: 6px;
    color: #f4f8fa;
    background: rgb(14 25 32 / 90%);
    box-shadow: 0 7px 20px rgb(0 0 0 / 24%);
    backdrop-filter: blur(8px);
}

.grid-control {
    display: grid;
    min-width: 0;
    gap: 6px;
}

.grid-control>span,
.grid-code span,
.grid-code small {
    color: #b8c8ce;
    font-size: 10px;
    line-height: 1;
}

.grid-control select {
    width: 100%;
    height: 30px;
    padding: 0 7px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 4px;
    color: #f4f8fa;
    background: #17272f;
    font-size: 11px;
}

.grid-control select:disabled {
    color: #8fa3ac;
    cursor: not-allowed;
}

.grid-control--toggle input {
    position: relative;
    width: 38px;
    height: 20px;
    margin: 5px auto;
    border: 1px solid rgb(255 255 255 / 30%);
    border-radius: 10px;
    appearance: none;
    background: #52616a;
    cursor: pointer;
    transition: background-color 160ms ease;
}

.grid-control--toggle input::after {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #ffffff;
    box-shadow: 0 1px 3px rgb(0 0 0 / 35%);
    content: '';
    transition: transform 160ms ease;
}

.grid-control--toggle input:checked {
    border-color: #40e0b0;
    background: #1f7a61;
}

.grid-control--toggle input:checked::after {
    transform: translateX(18px);
}

.grid-control--toggle input:focus-visible {
    outline: 2px solid #67d5ff;
    outline-offset: 2px;
}

.grid-clear {
    height: 30px;
    padding: 0 10px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 4px;
    color: #f4f8fa;
    background: #17272f;
    font-size: 11px;
    cursor: pointer;
}

.grid-clear:hover {
    border-color: rgb(64 224 176 / 70%);
    color: #40e0b0;
}

.grid-code {
    display: grid;
    min-width: 0;
    min-height: 47px;
    align-content: center;
    gap: 5px;
    padding-left: 10px;
    border-left: 1px solid rgb(255 255 255 / 18%);
}

.grid-code strong {
    overflow-wrap: anywhere;
    color: #40e0b0;
    font-family: Consolas, monospace;
    font-size: 13px;
}

.grid-code small {
    overflow-wrap: anywhere;
    color: #8fb8c8;
    font-family: Consolas, monospace;
    font-size: 10px;
}

.grid-hint {
    position: absolute;
    z-index: 3;
    right: 12px;
    bottom: 12px;
    margin: 0;
    padding: 6px 10px;
    border: 1px solid rgb(255 255 255 / 18%);
    border-radius: 4px;
    color: #b8c8ce;
    background: rgb(14 25 32 / 82%);
    font-size: 11px;
}
</style>
