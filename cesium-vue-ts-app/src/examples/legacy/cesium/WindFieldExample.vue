<script setup lang="ts">
import { WmcsViewer, type WindFieldGrid, type WindFieldLayer, type WindFieldLegendStop } from '@wmcs/cesium';
import { Cartesian3, Math as CesiumMath } from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const opacity = ref(0.9);
const arrowSize = ref(28);
const interpFactor = ref(2);
const maxSamples = ref(900);
const panelCollapsed = ref(false);
const status = ref('准备生成风场示例网格');
const legendStops = ref<WindFieldLegendStop[]>([]);

let map: WmcsViewer | undefined;
let layer: WindFieldLayer | undefined;

const legendGradient = computed(() => {
  const stops = legendStops.value;
  if (stops.length < 2) return 'transparent';
  const min = stops[0]!.value;
  const max = stops[stops.length - 1]!.value;
  const span = max - min || 1;
  const parts = stops.map((stop) => `${stop.color} ${((stop.value - min) / span) * 100}%`);
  return `linear-gradient(to right, ${parts.join(', ')})`;
});

function createDemoWindGrid(): WindFieldGrid {
  const width = 320;
  const height = 220;
  const bounds = { west: 95, south: 18, east: 130, north: 53 };
  const u = new Float32Array(width * height);
  const v = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const lon = bounds.west + (x / (width - 1)) * (bounds.east - bounds.west);
      const lat = bounds.north - (y / (height - 1)) * (bounds.north - bounds.south);
      const index = y * width + x;
      u[index] = 6 + 5 * Math.cos(lat / 8) * Math.sin(lon / 6);
      v[index] = 5 * Math.sin(lon / 7) * Math.cos(lat / 6);
    }
  }
  return { width, height, bounds, u, v };
}

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  map.viewer.camera.setView({
    destination: Cartesian3.fromDegrees(112, 35, 800_000),
    orientation: { heading: 0, pitch: -CesiumMath.toRadians(45), roll: 0 }
  });
  layer = map.createWindFieldLayer({ height: 1_000, maxSamples: 900, fadeDistance: 5_000_000, mode: '3d' });
  const grid = createDemoWindGrid();
  layer.setData(grid);
  legendStops.value = layer.getLegend();
  status.value = `风场已渲染：${layer.metadata?.samples ?? 0} 个实例化箭头（含插值）`;
  console.log('[WindFieldExample] 原始风场网格：', grid);
  console.log('[WindFieldExample] 图层元数据：', layer.metadata);
  console.log('[WindFieldExample] 图例色标：', layer.getLegend());
});

function updateOpacity(): void { layer?.setOpacity(opacity.value); }
function updateArrowSize(): void { layer?.setArrowSize(arrowSize.value); }
function updateInterpFactor(): void { layer?.setInterpFactor(interpFactor.value); }
function updateMaxSamples(): void { layer?.setMaxSamples(maxSamples.value); }
function togglePanel(): void { panelCollapsed.value = !panelCollapsed.value; }

onBeforeUnmount(() => {
  layer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="wind-field-example">
    <div ref="mapElement" class="wind-field-example__map" />
    <div class="wind-field-panel" :class="{ collapsed: panelCollapsed }">
      <button class="panel-toggle" @click="togglePanel">
        {{ panelCollapsed ? '▶' : '◀' }}
      </button>
      <div class="panel-content" v-show="!panelCollapsed">
        <label>
          <span>透明度 {{ opacity.toFixed(2) }}</span>
          <input v-model.number="opacity" type="range" min="0" max="1" step="0.05" @input="updateOpacity" />
        </label>
        <label>
          <span>箭头大小 {{ arrowSize.toFixed(0) }} px</span>
          <input v-model.number="arrowSize" type="range" min="8" max="64" step="2" @input="updateArrowSize" />
        </label>
        <label>
          <span>插值密度 {{ interpFactor }}×{{ interpFactor }}</span>
          <input v-model.number="interpFactor" type="range" min="1" max="4" step="1" @input="updateInterpFactor" />
        </label>
        <label>
          <span>粒子数量 {{ maxSamples }}</span>
          <input v-model.number="maxSamples" type="range" min="100" max="5000" step="100" @input="updateMaxSamples" />
        </label>
        <div class="legend">
          <span class="legend__title">风速 (m/s)</span>
          <div class="legend__bar" :style="{ background: legendGradient }" />
          <div class="legend__labels">
            <span v-for="stop in legendStops" :key="stop.value">{{ stop.value }}</span>
          </div>
        </div>
        <output>{{ status }}</output>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wind-field-example, .wind-field-example__map { width: 100%; height: 100%; }
.wind-field-example { position: relative; overflow: hidden; background: #d9edf0; }
.wind-field-panel {
  position: absolute;
  z-index: 2;
  top: 12px;
  left: 12px;
  display: flex;
  align-items: stretch;
  gap: 0;
  padding: 0;
  border: 1px solid rgb(255 255 255 / 35%);
  border-radius: 6px;
  color: #17333a;
  background: rgb(255 255 255 / 88%);
  box-shadow: 0 5px 18px rgb(0 0 0 / 16%);
  backdrop-filter: blur(7px);
  font-size: 11px;
  transition: width 0.3s ease;
}
.wind-field-panel.collapsed { width: auto; }
.panel-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  border: none;
  border-right: 1px solid rgb(0 0 0 / 10%);
  background: transparent;
  color: #0c83a8;
  cursor: pointer;
  font-size: 12px;
  border-radius: 6px 0 0 6px;
}
.panel-toggle:hover { background: rgb(12 131 168 / 10%); }
.panel-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 10px 12px;
  min-width: 200px;
}
.wind-field-panel label { display: grid; gap: 5px; }
.wind-field-panel input[type='range'] { width: 180px; accent-color: #0c83a8; }
.wind-field-panel output { color: #35616b; white-space: nowrap; font-size: 10px; }
.control-section { display: flex; flex-direction: column; gap: 8px; padding: 8px; background: rgb(12 131 168 / 5%); border-radius: 4px; }
.section-title { display: flex; justify-content: space-between; align-items: center; font-weight: 500; color: #0c83a8; }
.toggle-btn { padding: 4px 12px; border: 1px solid #0c83a8; border-radius: 4px; background: transparent; color: #0c83a8; cursor: pointer; font-size: 11px; transition: all 0.2s; }
.toggle-btn:hover { background: #0c83a8; color: #fff; }
.toggle-btn.active { background: #0c83a8; color: #fff; }
.mode-toggle-group { display: flex; gap: 4px; }
.mode-btn { padding: 4px 10px; border: 1px solid #0c83a8; border-radius: 4px; background: transparent; color: #0c83a8; cursor: pointer; font-size: 11px; transition: all 0.2s; }
.mode-btn:hover { background: #0c83a8; color: #fff; }
.mode-btn.active { background: #0c83a8; color: #fff; }
.barb-legend { display: grid; gap: 6px; }
.barb-legend__items { display: flex; flex-wrap: wrap; gap: 8px; }
.barb-legend__item { display: flex; align-items: center; gap: 4px; font-size: 10px; color: #35616b; }
.legend { display: grid; gap: 5px; }
.legend__title { color: #35616b; }
.legend__bar { width: 180px; height: 10px; border-radius: 5px; border: 1px solid rgb(0 0 0 / 12%); }
.legend__labels { display: flex; justify-content: space-between; color: #35616b; font-size: 10px; }
</style>
