<script setup lang="ts">
import {
    PLOT_SHAPE_LABELS,
    PLOT_SHAPE_NAMES,
    PlotDrawer,
    WmcsViewer,
    type PlotShapeName
} from '@wmcs/cesium';
import * as Cesium from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const activeShape = ref<PlotShapeName>('FineArrow');
const lastAction = ref('单击地图开始绘制');
const drawEnabled = ref(true);

let map: WmcsViewer | undefined;
let drawer: PlotDrawer | undefined;

onMounted(() => {
    if (!mapElement.value) return;

    map = new WmcsViewer(mapElement.value, { navigation: true });
    map.viewer.scene.postProcessStages.fxaa.enabled = true;
    map.viewer.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(116.4, 39.9, 1_600_000)
    });
    // 分步悬浮提示由 @wmcs/cesium 的 PlotDrawer 内置（跟随鼠标、可配置）。
    drawer = new PlotDrawer(Cesium, map.viewer, {
        defaultShape: activeShape.value,
        polygonStyle: {
            material: Cesium.Color.fromCssColorString('rgba(59, 178, 208, 0.55)'),
            outlineMaterial: Cesium.Color.fromCssColorString('rgba(59, 178, 208, 1)'),
            outlineWidth: 2
        },
        onDrawEnd: (name) => {
            lastAction.value = `${PLOT_SHAPE_LABELS[name]} 绘制完成，可拖动关键点编辑`;
        }
    });
});

function selectShape(name: PlotShapeName) {
    activeShape.value = name;
    drawer?.selectShape(name);
    lastAction.value = drawEnabled.value
        ? `已切换为 ${PLOT_SHAPE_LABELS[name]}，单击地图开始绘制`
        : `已切换为 ${PLOT_SHAPE_LABELS[name]}，绘制已关闭`;
}

function toggleDraw() {
    drawer?.toggleDraw();
    drawEnabled.value = drawer?.drawEnabled ?? false;
    lastAction.value = drawEnabled.value ? '已开启绘制，单击地图开始绘制' : '已关闭绘制';
}

function playGrowth() {
    drawer?.startGrowthAnimation({ duration: 2000, delay: 300, callback: () => { } });
    lastAction.value = `${PLOT_SHAPE_LABELS[activeShape.value]} 生长动画播放中`;
}

function clearShapes() {
    drawer?.clear();
    lastAction.value = drawEnabled.value
        ? '已清除图形，单击地图重新绘制'
        : '已清除图形，绘制已关闭';
}

onBeforeUnmount(() => {
    drawer?.destroy();
    drawer = undefined;
    map?.destroy();
    map = undefined;
});
</script>

<template>
    <div class="plot-example">
        <div ref="mapElement" class="plot-example__map" />

        <div class="plot-example__panel">
            <div class="plot-example__shapes">
                <button v-for="name in PLOT_SHAPE_NAMES" :key="name" type="button"
                    :class="{ 'is-active': name === activeShape }" @click="selectShape(name)">
                    {{ PLOT_SHAPE_LABELS[name] }}
                </button>
            </div>
            <div class="plot-example__actions">
                <button type="button" :class="{ 'is-off': !drawEnabled }" @click="toggleDraw">
                    {{ drawEnabled ? '绘制开' : '绘制关' }}
                </button>
                <button type="button" @click="playGrowth">生长动画</button>
                <button type="button" @click="clearShapes">清除</button>
            </div>
        </div>
    </div>
</template>

<style scoped>
.plot-example,
.plot-example__map {
    width: 100%;
}

.plot-example {
    position: relative;
    height: 100%;
    overflow: hidden;
    background: #101820;
}

.plot-example__map {
    height: 100%;
}

.plot-example__panel {
    position: absolute;
    z-index: 2;
    top: 14px;
    right: 14px;
    display: grid;
    gap: 8px;
    max-width: min(420px, calc(100% - 28px));
    padding: 10px;
    border: 1px solid rgb(255 255 255 / 24%);
    border-radius: 6px;
    background: rgb(17 27 35 / 86%);
}

.plot-example__shapes {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    max-height: 150px;
    overflow-y: auto;
}

.plot-example__panel button {
    border: 1px solid rgb(255 255 255 / 26%);
    border-radius: 4px;
    padding: 5px 9px;
    color: #d7e2e8;
    font-size: 10px;
    background: rgb(255 255 255 / 7%);
    cursor: pointer;
}

.plot-example__panel button:hover {
    border-color: rgb(90 210 230 / 70%);
    color: #ffffff;
}

.plot-example__panel button.is-active {
    border-color: #5ad2e6;
    color: #06151b;
    background: #5ad2e6;
}

.plot-example__panel button.is-off {
    opacity: 0.55;
    border-color: rgb(255 255 255 / 18%);
}

.plot-example__actions {
    display: flex;
    gap: 6px;
}

.plot-example__actions button {
    flex: 1;
}
</style>
