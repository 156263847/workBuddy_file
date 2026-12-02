<script setup lang="ts">
import { DigBoxPrimitive, WmcsViewer, type DigBoxPoint } from '@wmcs/cesium';
import { Cartesian3, Math as CesiumMath } from 'cesium';
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';

const mapElement = ref<HTMLElement>();
const columns = ref(1);
const rows = ref(1);
const layers = ref(5);
const boxHeight = ref(15_000);
const lineWidth = ref(2);
const color = ref('#ffffff');
const show = ref(true);
const showHeightAxis = ref(true);
const showHeightLabels = ref(true);
const frameVisibility = reactive({ south: false, east: false, north: true, west: true });

const points: DigBoxPoint[] = [
    { longitude: 113.5, latitude: 37.0 },
    { longitude: 117.5, latitude: 37.0 },
    { longitude: 117.5, latitude: 40.0 },
    { longitude: 113.5, latitude: 40.0 }
];

let map: WmcsViewer | undefined;
let grid: DigBoxPrimitive | undefined;

function rebuild(): void {
    if (!map) return;
    grid?.destroy();
    grid = new DigBoxPrimitive(map.viewer.scene, points, {
        columns: columns.value,
        rows: rows.value,
        layers: layers.value,
        height: boxHeight.value,
        color: color.value,
        width: lineWidth.value,
        show: show.value,
        showHeightAxis: showHeightAxis.value,
        showHeightLabels: showHeightLabels.value,
        frameVisibility,
        heightTickInterval: 3000,
        highlightHeights: [4000, 4500],
        highlightColor: '#ff3030'
    });
}

onMounted(() => {
    if (!mapElement.value) return;
    map = new WmcsViewer(mapElement.value, { navigation: true });
    map.viewer.camera.setView({
        destination: Cartesian3.fromDegrees(115.5, 38.6, 430_000),
        orientation: { heading: CesiumMath.toRadians(12), pitch: -CesiumMath.toRadians(52), roll: 0 }
    });
    rebuild();
});

watch([columns, rows, layers, boxHeight, lineWidth, color, showHeightAxis, showHeightLabels], rebuild);
watch(frameVisibility, rebuild, { deep: true });
watch(show, (value) => { if (grid) grid.show = value; });
onBeforeUnmount(() => { grid?.destroy(); grid = undefined; map?.destroy(); map = undefined; });
</script>

<template>
    <div class="dig-box-example">
        <div ref="mapElement" class="dig-box-example__map" />
        <div class="dig-box-toolbar" aria-label="四角点三维网格控制">
            <label>列 <input v-model.number="columns" type="number" min="1" max="32" /></label>
            <label>行 <input v-model.number="rows" type="number" min="1" max="32" /></label>
            <label>层 <input v-model.number="layers" type="number" min="1" max="32" /></label>
            <label>高度 {{ boxHeight }}m <input v-model.number="boxHeight" type="range" min="1000" max="30000" step="1000" /></label>
            <label>线宽 <input v-model.number="lineWidth" type="range" min="1" max="5" step="1" /></label>
            <label>颜色 <input v-model="color" type="color" /></label>
            <label><input v-model="showHeightAxis" type="checkbox" />坐标刻度线</label>
            <label><input v-model="showHeightLabels" type="checkbox" />刻度标注</label>
            <label><input v-model="frameVisibility.south" type="checkbox" />南框</label>
            <label><input v-model="frameVisibility.east" type="checkbox" />东框</label>
            <label><input v-model="frameVisibility.north" type="checkbox" />北框</label>
            <label><input v-model="frameVisibility.west" type="checkbox" />西框</label>
            <label class="dig-box-toggle"><input v-model="show" type="checkbox" />显示</label>
        </div>
    </div>
</template>

<style scoped>
.dig-box-example, .dig-box-example__map { width: 100%; height: 100%; }
.dig-box-example { position: relative; overflow: hidden; background: #101820; }
.dig-box-toolbar { position: absolute; z-index: 2; top: 12px; left: 12px; right: 12px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; padding: 10px 12px; border: 1px solid rgb(255 255 255 / 24%); border-radius: 6px; color: #f4f8fa; background: rgb(14 25 32 / 90%); backdrop-filter: blur(8px); font-size: 12px; }
.dig-box-toolbar label { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
.dig-box-toolbar input[type='number'] { width: 52px; color: #f4f8fa; background: #1e3038; border: 1px solid #48616b; border-radius: 3px; padding: 3px; }
.dig-box-toolbar input[type='range'] { width: 90px; }
.dig-box-toggle { margin-left: auto; }
</style>
