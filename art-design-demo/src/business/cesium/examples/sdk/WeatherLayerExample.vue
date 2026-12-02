<script setup lang="ts">
import { WeatherLayer, WmcsViewer, type WeatherGrid } from '@wmcs/cesium';
import { Cartesian3, Math as CesiumMath } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const opacity = ref(0.72);
const showContours = ref(true);
const showWind = ref(true);
const showContourLabels = ref(true);
const windScale = ref(0.65);
const frameEdges = ref({ top: true, right: true, bottom: true, left: true });
const status = ref('正在生成示例网格');
let map: WmcsViewer | undefined;
let layer: WeatherLayer | undefined;
let statusTimer: number | undefined;

function createDemoGrid(): WeatherGrid {
  const width = 320;
  const height = 220;
  const bounds = { west: 95, south: 18, east: 130, north: 53 };
  const values = new Float32Array(width * height);
  const u = new Float32Array(width * height);
  const v = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const lon = bounds.west + x / (width - 1) * (bounds.east - bounds.west);
      const lat = bounds.north - y / (height - 1) * (bounds.north - bounds.south);
      const dx = (lon - 112) / 7;
      const dy = (lat - 35) / 6;
      const wave = 48 + 28 * Math.exp(-(dx * dx + dy * dy)) + 18 * Math.sin(lon / 3.2) * Math.cos(lat / 3.8);
      const index = y * width + x;
      values[index] = wave;
      u[index] = 5 + 4 * Math.cos(lat / 8);
      v[index] = 3 * Math.sin(lon / 7);
    }
  }
  return { width, height, bounds, values, u, v };
}

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  map.viewer.camera.setView({
    destination: Cartesian3.fromDegrees(112, 35, 2_900_000),
    orientation: { heading: 0, pitch: -CesiumMath.toRadians(86), roll: 0 }
  });
  layer = map.createWeatherLayer({
    minValue: 0,
    maxValue: 100,
    height: 1_000,
    contourLevels: [20, 40, 60, 80],
    maxTextureSize: 1024,
    maxContourGridSize: 512,
    maxWindSamples: 720
  });
  layer.setData(createDemoGrid());
  status.value = 'Worker 处理中';
  statusTimer = window.setInterval(() => {
    if (layer?.metadata) status.value = `${layer.metadata.width} x ${layer.metadata.height} · ${layer.metadata.valid.toLocaleString()} 个有效格点`;
  }, 120);
});

function toggleContours(): void { layer?.setContoursVisible(showContours.value); }
function toggleWind(): void { layer?.setWindVisible(showWind.value); }
function toggleContourLabels(): void { layer?.setContourLabelsVisible(showContourLabels.value); }
function updateWindScale(): void { layer?.setWindScale(windScale.value); }
function toggleFrameEdge(edge: 'top' | 'right' | 'bottom' | 'left'): void { layer?.setFrameEdgeVisible(edge, frameEdges.value[edge]); }

onBeforeUnmount(() => {
  if (statusTimer !== undefined) window.clearInterval(statusTimer);
  layer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="weather-example">
    <div ref="mapElement" class="weather-example__map" />
    <div class="weather-toolbar" aria-label="气象场图层控制">
      <label><span>填色透明度 {{ opacity.toFixed(2) }}</span><input v-model.number="opacity" type="range" min="0" max="1" step="0.05" @input="layer?.setOpacity(opacity)" /></label>
      <label class="toggle"><span>等值线</span><input v-model="showContours" type="checkbox" @change="toggleContours" /></label>
      <label class="toggle"><span>风羽</span><input v-model="showWind" type="checkbox" @change="toggleWind" /></label>
      <label class="toggle"><span>等值线数值</span><input v-model="showContourLabels" type="checkbox" @change="toggleContourLabels" /></label>
      <label><span>风羽大小 {{ windScale.toFixed(2) }}</span><input v-model.number="windScale" type="range" min="0.3" max="1.5" step="0.05" @input="updateWindScale" /></label>
      <div class="frame-edges" aria-label="气象场边框控制"><span>边框</span><label v-for="edge in (['top','right','bottom','left'] as const)" :key="edge"><input v-model="frameEdges[edge]" type="checkbox" @change="toggleFrameEdge(edge)" />{{ { top: '上', right: '右', bottom: '下', left: '左' }[edge] }}</label></div>
      <output>{{ status }}</output>
    </div>
  </div>
</template>

<style scoped>
.weather-example, .weather-example__map { width: 100%; height: 100%; }
.weather-example { position: relative; overflow: hidden; background: #d9edf0; }
.weather-toolbar { position: absolute; z-index: 2; top: 12px; right: 12px; left: 12px; display: flex; flex-wrap: wrap; align-items: end; gap: 12px; padding: 10px 12px; border: 1px solid rgb(255 255 255 / 35%); border-radius: 6px; color: #17333a; background: rgb(255 255 255 / 88%); box-shadow: 0 5px 18px rgb(0 0 0 / 16%); backdrop-filter: blur(7px); font-size: 11px; }
.weather-toolbar label { display: grid; gap: 5px; min-width: 150px; }
.weather-toolbar .toggle { display: flex; align-items: center; gap: 7px; min-width: auto; }
.weather-toolbar input[type='range'] { width: 150px; accent-color: #0c83a8; }
.weather-toolbar output { margin-left: auto; color: #35616b; white-space: nowrap; }
.frame-edges { display: flex; align-items: center; gap: 6px; }
.frame-edges label { display: flex; align-items: center; gap: 2px; min-width: auto; }
</style>
