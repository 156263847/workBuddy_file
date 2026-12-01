<script setup lang="ts">
import {
    GEOGRAPHIC_GRID_DEFINITIONS,
    Grid3DLayer,
    WmcsViewer,
    type GeographicGridLevel,
    type GeographicGridLevelMode,
    type Grid3DCellInfo,
    type Grid3DLayerOptions,
    type Grid3DRenderMode
} from '@wmcs/cesium';
import { Cartesian3, Math as CesiumMath } from 'cesium';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

const TAOYUAN_AIRPORT = {
    longitude: 121 + 14 / 60 + 41.334 / 3600,
    latitude: 25 + 4 / 60 + 55.218 / 3600
};

const VERTICAL_SPACING_OPTIONS = [
    { label: '随级别边长', value: 'cellSize' as const },
    { label: '100 米', value: 100 },
    { label: '200 米', value: 200 },
    { label: '500 米', value: 500 },
    { label: '1000 米', value: 1000 }
];

const mapElement = ref<HTMLElement>();
const selectedLevel = ref<GeographicGridLevelMode>(5);
const renderMode = ref<Grid3DRenderMode>('solid');
const altitude = ref(0);
const height = ref(1500);
const verticalSpacing = ref<'cellSize' | number>(200);
const lineWidth = ref(2);
const cellColor = ref('#4dd0ff');
const highlightColor = ref('#ff8800');
const cellOpacity = ref(0.8);
const showGrid = ref(true);
const showCodes = ref(true);
const activeLevel = ref<GeographicGridLevel>(1);
const selectedCell = ref<Grid3DCellInfo>();

let map: WmcsViewer | undefined;
let gridLayer: Grid3DLayer | undefined;

function createLayerOptions(): Grid3DLayerOptions {
    return {
        level: selectedLevel.value,
        altitude: altitude.value,
        height: height.value,
        verticalSpacing: verticalSpacing.value,
        renderMode: renderMode.value,
        lineWidth: lineWidth.value,
        color: cellColor.value,
        highlightColor: highlightColor.value,
        opacity: cellOpacity.value,
        show: showGrid.value,
        showCodes: showCodes.value,
        onCellClick: (cell: Grid3DCellInfo) => {
            selectedCell.value = cell;
        },
        onLevelChange: (level: GeographicGridLevel) => {
            activeLevel.value = level;
        }
    };
}

function rebuildLayer(): void {
    if (!map) return;
    gridLayer?.destroy();
    selectedCell.value = undefined;
    gridLayer = map.createGrid3DLayer(createLayerOptions());
    activeLevel.value = gridLayer.activeLevel;
}

onMounted(() => {
    if (!mapElement.value) return;

    // 每个 Playground 示例独立创建 Viewer，并在卸载时完整释放。
    map = new WmcsViewer(mapElement.value, { navigation: true });
    // 倾斜视角便于观察 3D 体素层级。
    map.viewer.camera.setView({
        destination: Cartesian3.fromDegrees(
            TAOYUAN_AIRPORT.longitude,
            TAOYUAN_AIRPORT.latitude,
            4200
        ),
        orientation: {
            heading: -15,
            pitch: -CesiumMath.toRadians(52),
            roll: 0
        }
    });

    gridLayer = map.createGrid3DLayer(createLayerOptions());
    activeLevel.value = gridLayer.activeLevel;
});

watch(selectedLevel, () => {
    if (typeof selectedLevel.value === 'number') {
        activeLevel.value = selectedLevel.value;
    }
    gridLayer?.setLevel(selectedLevel.value);
});

// 底部高程 / 总高度 / 层高 / 渲染模式 / 线宽仅在构造时生效，变更后重建图层。
watch([altitude, height, verticalSpacing, renderMode, lineWidth], () => {
    rebuildLayer();
});

watch(cellColor, (color) => {
    gridLayer?.setColor(color);
});

watch(highlightColor, (color) => {
    gridLayer?.setHighlightColor(color);
});

watch(cellOpacity, (opacity) => {
    gridLayer?.setOpacity(opacity);
});

watch(showGrid, (show) => {
    gridLayer?.setShow(show);
});

watch(showCodes, (show) => {
    gridLayer?.setShowCodes(show);
});

onBeforeUnmount(() => {
    gridLayer = undefined;
    map?.destroy();
    map = undefined;
});
</script>

<template>
    <div class="grid3d-example">
        <div ref="mapElement" class="grid3d-example__map" />

        <div class="grid-toolbar" aria-label="3D 网格样式控制">
            <label class="grid-control grid-control--level">
                <span>级别</span>
                <select v-model="selectedLevel">
                    <option value="auto">自动 · 随视域</option>
                    <option v-for="definition in GEOGRAPHIC_GRID_DEFINITIONS" :key="definition.level"
                        :value="definition.level">
                        L{{ definition.level }} · {{ definition.label }}
                    </option>
                </select>
            </label>

            <label class="grid-control">
                <span>渲染</span>
                <select v-model="renderMode">
                    <option value="wireframe">网格线框</option>
                    <option value="solid">实体体素</option>
                </select>
            </label>

            <label class="grid-control">
                <span>底部高程 {{ altitude }} m</span>
                <input v-model.number="altitude" type="range" min="0" max="2000" step="50">
            </label>

            <label class="grid-control">
                <span>总高度 {{ height }} m</span>
                <input v-model.number="height" type="range" min="200" max="3000" step="100">
            </label>

            <label class="grid-control">
                <span>层高</span>
                <select v-model="verticalSpacing">
                    <option v-for="option in VERTICAL_SPACING_OPTIONS" :key="String(option.value)"
                        :value="option.value">
                        {{ option.label }}
                    </option>
                </select>
            </label>

            <label class="grid-control">
                <span>线宽 {{ lineWidth.toFixed(1) }}</span>
                <input v-model.number="lineWidth" type="range" min="0.5" max="4" step="0.5" aria-label="网格线宽，仅线框模式生效">
            </label>

            <label class="grid-control grid-control--color">
                <span>颜色</span>
                <input v-model="cellColor" type="color" aria-label="网格颜色">
            </label>

            <label class="grid-control grid-control--color">
                <span>高亮色</span>
                <input v-model="highlightColor" type="color" aria-label="点击选中体素的高亮颜色">
            </label>

            <label class="grid-control">
                <span>透明度 {{ cellOpacity.toFixed(2) }}</span>
                <input v-model.number="cellOpacity" type="range" min="0" max="1" step="0.05">
            </label>

            <label class="grid-control grid-control--toggle">
                <span>显示</span>
                <input v-model="showGrid" type="checkbox" role="switch" aria-label="显示 3D 网格">
            </label>

            <label class="grid-control grid-control--toggle">
                <span>编码</span>
                <input v-model="showCodes" type="checkbox" role="switch" aria-label="显示垂直分层大写字母编码">
            </label>

            <output class="grid-code" aria-live="polite">
                <span>{{ selectedLevel === 'auto' ? '自动级别' : '固定级别' }}</span>
                <strong>L{{ activeLevel }}</strong>
                <template v-if="selectedCell">
                    <span>选中 {{ selectedCell.code }}-{{ selectedCell.layerCode }}</span>
                    <span>第 {{ selectedCell.layer + 1 }} 层 · {{ Math.round(selectedCell.bottom) }}~{{
                        Math.round(selectedCell.top) }} m</span>
                </template>
            </output>
        </div>
    </div>
</template>

<style scoped>
.grid3d-example,
.grid3d-example__map {
    width: 100%;
}

.grid3d-example {
    position: relative;
    height: 100%;
    overflow: hidden;
    background: #101820;
}

.grid3d-example__map {
    height: 100%;
}

.grid-toolbar {
    position: absolute;
    z-index: 3;
    top: 12px;
    right: 12px;
    left: 12px;
    display: grid;
    grid-template-columns: minmax(120px, 1.2fr) 82px minmax(78px, 1fr) minmax(78px, 1fr) 92px 64px 46px minmax(78px, 1fr) 50px 50px auto;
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
.grid-code span {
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

.grid-control input[type='range'] {
    width: 100%;
    height: 30px;
    margin: 0;
    accent-color: #67d5ff;
}

.grid-control--color input {
    width: 100%;
    height: 30px;
    padding: 2px;
    border: 1px solid rgb(255 255 255 / 22%);
    border-radius: 4px;
    background: #17272f;
    cursor: pointer;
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
    border-color: #67d5ff;
    background: #2c6e8f;
}

.grid-control--toggle input:checked::after {
    transform: translateX(18px);
}

.grid-control--toggle input:focus-visible {
    outline: 2px solid #67d5ff;
    outline-offset: 2px;
}

.grid-code {
    display: grid;
    min-width: 96px;
    min-height: 47px;
    align-content: center;
    gap: 6px;
    padding-left: 10px;
    border-left: 1px solid rgb(255 255 255 / 18%);
}

.grid-code strong {
    color: #67d5ff;
    font-family: Consolas, monospace;
    font-size: 13px;
}
</style>
