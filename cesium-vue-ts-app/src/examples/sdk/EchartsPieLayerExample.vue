<script setup lang="ts">
import { EchartsPieLayer, WmcsViewer, type EchartsPieDatum } from '@wmcs/cesium';
import {
  Cartesian3,
  Color,
  Math as CesiumMath,
} from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const layerVisible = ref(true);
const clusterEnabled = ref(false);
const lastAction = ref('将鼠标移入饼图查看分项占比');
let map: WmcsViewer | undefined;
let pieLayer: EchartsPieLayer | undefined;
let disposed = false;

const cityData: EchartsPieDatum[] = [
  createCity('nantong', '南通市', 120.8372039, 32.000300065, 233991, [51077, 131008, 28579, 23327]),
  createCity('nanjing', '南京市', 118.735996333, 32.089238239, 91025, [36909, 12551, 28251, 13313]),
  createCity('zhenjiang', '镇江市', 119.615400712, 32.182042328, 147431, [35499, 52026, 18359, 41547]),
  createCity('yangzhou', '扬州市', 119.399151815, 32.271322643, 49649, [30245, 9140, 8164, 2101]),
  createCity('changzhou', '常州市', 119.984267562, 31.971521771, 9849, [3484, 836, 4115, 1415]),
  createCity('jiangyin', '江阴市', 120.329215931, 31.927882063, 23570, [22365, 1205, 0, 0])
];

function createCity(
  id: string,
  name: string,
  longitude: number,
  latitude: number,
  total: number,
  values: [number, number, number, number]
): EchartsPieDatum {
  return {
    id,
    name,
    longitude,
    latitude,
    total,
    unit: 'km',
    segments: [
      { name: '县道', value: values[0] },
      { name: '国道', value: values[1] },
      { name: '高速', value: values[2] },
      { name: '铁路', value: values[3] }
    ]
  };
}

function toggleLayer(): void {
  layerVisible.value = !layerVisible.value;
  if (pieLayer) pieLayer.show = layerVisible.value;
  lastAction.value = layerVisible.value ? '已显示统计饼图' : '已隐藏统计饼图';
}

function toggleCluster(): void {
  clusterEnabled.value = !clusterEnabled.value;
  if (pieLayer) pieLayer.clusterEnabled = clusterEnabled.value;
  lastAction.value = clusterEnabled.value ? '已开启屏幕距离聚合，缩小地图可查看效果' : '已关闭聚合';
}

function resetView(): void {
  map?.viewer.camera.flyTo({
    destination: Cartesian3.fromDegrees(119.78, 32.14, 410_000),
    orientation: { heading: 0, pitch: CesiumMath.toRadians(-90), roll: 0 },
    duration: 0.8
  });
  lastAction.value = '已恢复江苏区域视角';
}

onMounted(async () => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  const scene = map.viewer.scene;
  scene.backgroundColor = Color.fromCssColorString('#07131b');
  scene.globe.baseColor = Color.fromCssColorString('#17323c');
  scene.globe.enableLighting = false;

  pieLayer = map.createEchartsPieLayer({
    data: cityData,
    size: 104,
    clusterPixelRange: 108,
    onClick: ({ datum, segment }) => {
      lastAction.value = segment
        ? `选择 ${datum.name} · ${segment.name}：${segment.value.toLocaleString()} km`
        : `选择 ${datum.name}`;
    }
  });
  resetView();
});

onBeforeUnmount(() => {
  disposed = true;
  pieLayer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="echarts-pie-example">
    <div ref="mapElement" class="echarts-pie-example__map" />
    <section class="pie-toolbar" aria-label="地图饼图控制">
      <header>
        <div>
          <span>ROAD NETWORK</span>
          <strong>道路里程统计</strong>
        </div>
        <b>{{ cityData.length }}</b>
      </header>
      <div class="pie-toolbar__actions">
        <label>
          <input type="checkbox" :checked="layerVisible" @change="toggleLayer">
          <span>显示图层</span>
        </label>
        <label>
          <input type="checkbox" :checked="clusterEnabled" @change="toggleCluster">
          <span>屏幕聚合</span>
        </label>
        <button type="button" title="恢复初始视角" @click="resetView">复位视角</button>
      </div>
      <p>{{ lastAction }}</p>
    </section>
    <aside class="pie-legend" aria-label="道路分类图例">
      <span><i class="pie-legend__county" />县道</span>
      <span><i class="pie-legend__national" />国道</span>
      <span><i class="pie-legend__expressway" />高速</span>
      <span><i class="pie-legend__railway" />铁路</span>
    </aside>
  </div>
</template>

<style scoped>
.echarts-pie-example,
.echarts-pie-example__map { width: 100%; height: 100%; }
.echarts-pie-example { position: relative; overflow: hidden; background: #07131b; }
.pie-toolbar { position: absolute; z-index: 1100; top: 14px; right: 14px; width: min(292px, calc(100% - 28px)); padding: 13px; border: 1px solid rgb(100 205 213 / 38%); border-radius: 4px; color: #e8fbfd; background: rgb(7 28 35 / 91%); box-shadow: 0 8px 24px rgb(0 0 0 / 34%); }
.pie-toolbar header { display: flex; align-items: center; justify-content: space-between; }
.pie-toolbar header div { display: grid; gap: 3px; }
.pie-toolbar header span { color: #5fc2ca; font: 600 10px/1.2 monospace; }
.pie-toolbar header strong { font-size: 15px; }
.pie-toolbar header b { display: grid; width: 32px; height: 32px; place-items: center; border: 1px solid rgb(95 205 213 / 55%); border-radius: 50%; color: #fff; background: rgb(26 112 123 / 55%); font: 700 14px/1 monospace; }
.pie-toolbar__actions { display: grid; grid-template-columns: 1fr 1fr 76px; gap: 7px; margin-top: 12px; }
.pie-toolbar label,
.pie-toolbar button { display: flex; min-height: 31px; align-items: center; justify-content: center; gap: 6px; border: 1px solid rgb(92 204 213 / 38%); border-radius: 3px; color: #dff9fb; background: rgb(12 75 84 / 72%); cursor: pointer; font: inherit; font-size: 11px; }
.pie-toolbar label:hover,
.pie-toolbar button:hover { background: rgb(18 105 114 / 88%); }
.pie-toolbar input { width: 14px; height: 14px; margin: 0; accent-color: #36c7a1; }
.pie-toolbar p { min-height: 16px; margin: 9px 0 0; color: #9bbdc1; font-size: 11px; line-height: 1.45; }
.pie-legend { position: absolute; z-index: 1100; right: 14px; bottom: 14px; display: flex; flex-wrap: wrap; gap: 8px 12px; max-width: calc(100% - 28px); padding: 8px 10px; border: 1px solid rgb(255 255 255 / 16%); border-radius: 3px; color: #dcecef; background: rgb(4 20 27 / 82%); font-size: 10px; }
.pie-legend span { display: inline-flex; align-items: center; gap: 5px; }
.pie-legend i { width: 9px; height: 9px; border-radius: 2px; }
.pie-legend__county { background: #334b5c; }
.pie-legend__national { background: #42a5b3; }
.pie-legend__expressway { background: #e07a5f; }
.pie-legend__railway { background: #d1495b; }
@media (max-width: 680px) {
  .pie-toolbar { top: 10px; right: 10px; left: 10px; width: auto; }
  .pie-toolbar__actions { grid-template-columns: 1fr 1fr 72px; }
  .pie-legend { right: 10px; bottom: 10px; left: 10px; justify-content: center; }
}
</style>
