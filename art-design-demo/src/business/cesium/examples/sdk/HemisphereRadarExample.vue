<script setup lang="ts">
import {
  HemisphereRadarLayer,
  WmcsViewer,
  type HemisphereRadarData,
  type HemisphereRadarGeoJSONFeatureCollection,
  type HemisphereRadarMaterialType
} from '@wmcs/cesium';
import {
  Cartesian3,
  Color,
  Math as CesiumMath,
} from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const mapElement = ref<HTMLElement>();
const importInput = ref<HTMLInputElement>();
const layerVisible = ref(true);
const scanEnabled = ref(true);
const layerOpacity = ref(1);
const selected = ref<HemisphereRadarData>();
const objectCount = ref(0);
const drawing = ref(false);
const message = ref('单击雷达范围可查看并调整参数，右键同样可选中');

let map: WmcsViewer | undefined;
let radarLayer: HemisphereRadarLayer | undefined;
let disposed = false;

const selectedRadius = computed({
  get: () => {
    const radii = selected.value?.style.radii;
    return typeof radii === 'number' ? radii : radii?.[0] ?? 0;
  },
  set: (radius: number) => {
    const item = selected.value;
    if (!item || !radarLayer) return;
    radarLayer.update(item.id, { style: { radii: radius } });
    selected.value = radarLayer.get(item.id);
  }
});

const selectedMaterial = computed({
  get: () => selected.value?.style.materialType ?? 'solid',
  set: (materialType: HemisphereRadarMaterialType) => {
    const item = selected.value;
    if (!item || !radarLayer) return;
    radarLayer.update(item.id, { style: { materialType } });
    selected.value = radarLayer.get(item.id);
  }
});

const DEMO_DATA: HemisphereRadarData[] = [
  {
    id: 'wireframe', name: '线框扫描半球',
    position: { longitude: 116.08, latitude: 31.03, altitude: 900 },
    style: {
      radii: [3200, 3200, 1800], maximumConeDegree: 90,
      fill: false, outline: true, outlineColor: '#fff200', subdivisions: 64
    },
    scanPlanes: [{ color: '#fff200', opacity: 0.55, speed: 34, width: 4 }],
    label: true
  },
  {
    id: 'multi-scan', name: '多向扫描',
    position: { longitude: 116.20, latitude: 31.03, altitude: 900 },
    style: { radii: 3200, color: '#ff3b30', opacity: 0.25, outlineColor: '#ff6b61' },
    scanPlanes: [0, 120, 240].map((startAngle) => ({
      startAngle, color: '#ffe600', opacity: 0.42, speed: 24, width: 3
    }))
  },
  {
    id: 'electric', name: '电弧半球',
    position: { longitude: 116.32, latitude: 31.03, altitude: 900 },
    style: {
      radii: 3200, color: '#38ff72', opacity: 0.62,
      materialType: 'electric', speed: 1.8, count: 7, outline: false
    }
  },
  {
    id: 'wave', name: '波纹半球',
    position: { longitude: 116.44, latitude: 31.03, altitude: 900 },
    style: {
      radii: 3200, color: '#00e5ff', opacity: 0.78,
      materialType: 'wave', speed: 0.75, count: 7, outline: false
    }
  },
  {
    id: 'hollow', name: '空心雷达罩',
    position: { longitude: 116.08, latitude: 30.91, altitude: 900 },
    style: {
      radii: 3400, innerRadii: 1700, maximumConeDegree: 90,
      color: '#00e5ff', opacity: 0.42, materialType: 'scroll', speed: 0.8, count: 5
    },
    scanPlanes: [{ color: '#ffed4a', opacity: 0.5, innerRadii: 1600, speed: 38 }]
  },
  {
    id: 'sector', name: '定向扇区',
    position: { longitude: 116.20, latitude: 30.91, altitude: 900 },
    style: {
      radii: [4000, 4000, 2600], innerRadii: 1100,
      minimumClockDegree: 20, maximumClockDegree: 155,
      minimumConeDegree: 18, maximumConeDegree: 82,
      color: '#ffb000', opacity: 0.3, outlineColor: '#ffd45c'
    },
    scanPlanes: [{
      color: '#fff200', opacity: 0.5, minimumAngle: 20, maximumAngle: 150,
      minimumConeDegree: 18, maximumConeDegree: 82, speed: 42, width: 4
    }]
  },
  ...[2400, 3600, 4800].map((radius, index): HemisphereRadarData => ({
    id: `range-${index}`,
    name: ['最小探测半径', '中间探测半径', '最大探测半径'][index],
    position: { longitude: 116.38, latitude: 30.90, altitude: 900 },
    style: {
      radii: radius, maximumConeDegree: 90,
      color: ['#ff3b30', '#168fff', '#52c41a'][index],
      opacity: 0.13, outline: index === 2,
      outlineColor: ['#ff756d', '#70b6ff', '#8ce66b'][index]
    },
    label: index === 2 ? '三层探测范围' : false
  }))
];

onMounted(async () => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  configureScene(map);
  if (disposed || !map) return;

  radarLayer = map.createHemisphereRadarLayer({
    highlightColor: '#ffffff',
    onSelect: (event) => {
      selected.value = event?.data;
      message.value = event ? `已选中：${event.data.name ?? event.data.id}` : '未选中对象';
    },
    onContextMenu: (event) => {
      message.value = `右键选中：${event.data.name ?? event.data.id}，可在面板中删除`;
    }
  });
  resetDemo();
});

function configureScene(instance: WmcsViewer): void {
  const scene = instance.viewer.scene;
  scene.backgroundColor = Color.fromCssColorString('#07131b');
  scene.globe.baseColor = Color.fromCssColorString('#183340');
  scene.globe.enableLighting = false;
  scene.fog.enabled = true;
  scene.fog.density = 0.00018;
  scene.postProcessStages.fxaa.enabled = true;
}

function resetDemo(): void {
  if (!map || !radarLayer) return;
  radarLayer.setData(DEMO_DATA);
  radarLayer.setShow(layerVisible.value);
  radarLayer.setScanEnabled(scanEnabled.value);
  objectCount.value = radarLayer.count;
  selected.value = undefined;
  message.value = '已恢复半球雷达演示数据';
  map.viewer.camera.setView({
    destination: Cartesian3.fromDegrees(116.26, 30.77, 64_000),
    orientation: { heading: 0, pitch: CesiumMath.toRadians(-57), roll: 0 }
  });
}

async function startDraw(): Promise<void> {
  if (!radarLayer || drawing.value) return;
  drawing.value = true;
  message.value = '请在地图地表单击一个位置';
  const data = await radarLayer.startDraw({
    style: { radii: 3000, color: '#00e5ff', opacity: 0.35, materialType: 'wave' },
    scanPlanes: [{ color: '#fff200', speed: 32, width: 4 }],
    label: true
  });
  drawing.value = false;
  objectCount.value = radarLayer.count;
  message.value = data ? `已创建：${data.name}` : '已取消图上添加';
}

function cancelDraw(): void {
  radarLayer?.cancelDraw();
}

function generateGrid(): void {
  if (!radarLayer) return;
  const generated: HemisphereRadarData[] = [];
  const colors = ['#20e3b2', '#00b8ff', '#ffd43b', '#ff6b6b'];
  for (let row = 0; row < 5; row += 1) {
    for (let column = 0; column < 6; column += 1) {
      const index = row * 6 + column;
      generated.push({
        id: `grid-${index}`,
        name: `测试范围 ${index + 1}`,
        position: { longitude: 116.00 + column * 0.085, latitude: 30.82 + row * 0.072, altitude: 500 },
        style: {
          radii: 2100, color: colors[index % colors.length], opacity: 0.3,
          outline: true, outlineColor: colors[index % colors.length], stackPartitions: 20, slicePartitions: 20
        },
        scanPlanes: index % 3 === 0 ? [{ color: '#fff200', speed: 40, width: 5 }] : undefined
      });
    }
  }
  radarLayer.setData(generated);
  objectCount.value = radarLayer.count;
  selected.value = undefined;
  message.value = `已生成 ${objectCount.value} 个测试对象`;
}

function removeSelected(): void {
  if (!selected.value || !radarLayer) return;
  const name = selected.value.name ?? selected.value.id;
  radarLayer.remove(selected.value.id);
  selected.value = undefined;
  objectCount.value = radarLayer.count;
  message.value = `已删除：${name}`;
}

function exportData(): void {
  if (!radarLayer) return;
  const blob = new Blob([JSON.stringify(radarLayer.toGeoJSON(), null, 2)], { type: 'application/geo+json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'hemisphere-radar.geojson';
  link.click();
  URL.revokeObjectURL(url);
  message.value = `已导出 ${radarLayer.count} 个对象`;
}

async function importData(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !radarLayer) return;
  try {
    const collection = JSON.parse(await file.text()) as HemisphereRadarGeoJSONFeatureCollection;
    radarLayer.loadGeoJSON(collection);
    objectCount.value = radarLayer.count;
    selected.value = undefined;
    message.value = `已导入 ${objectCount.value} 个对象`;
    await radarLayer.flyTo();
  } catch (error) {
    message.value = error instanceof Error ? `导入失败：${error.message}` : '导入失败';
  }
}

watch(layerVisible, (show) => radarLayer?.setShow(show));
watch(scanEnabled, (enabled) => radarLayer?.setScanEnabled(enabled));
watch(layerOpacity, (opacity) => radarLayer?.setOpacity(opacity));

onBeforeUnmount(() => {
  disposed = true;
  radarLayer?.cancelDraw();
  radarLayer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="hemisphere-radar-example">
    <div ref="mapElement" class="hemisphere-radar-example__map" />

    <section class="radar-toolbar" aria-label="半球雷达图层控制">
      <header class="radar-toolbar__header">
        <div>
          <strong>半球雷达范围</strong>
          <span>{{ objectCount }} 个对象</span>
        </div>
        <button type="button" title="定位全部对象" aria-label="定位全部对象" @click="radarLayer?.flyTo()">⌖</button>
      </header>

      <div class="radar-toolbar__toggles">
        <label><input v-model="layerVisible" type="checkbox"> 显示图层</label>
        <label><input v-model="scanEnabled" type="checkbox"> 动态扫描</label>
      </div>

      <label class="radar-toolbar__slider">
        <span>全局透明度</span>
        <output>{{ layerOpacity.toFixed(2) }}</output>
        <input v-model.number="layerOpacity" type="range" min="0" max="1" step="0.05">
      </label>

      <div class="radar-toolbar__actions">
        <button v-if="!drawing" type="button" @click="startDraw">图上添加</button>
        <button v-else type="button" class="is-danger" @click="cancelDraw">取消添加</button>
        <button type="button" @click="generateGrid">批量生成</button>
        <button type="button" @click="resetDemo">恢复示例</button>
      </div>

      <div v-if="selected" class="radar-selection">
        <div class="radar-selection__title">
          <strong>{{ selected.name ?? selected.id }}</strong>
          <button type="button" title="删除选中对象" aria-label="删除选中对象" @click="removeSelected">×</button>
        </div>
        <label>
          <span>外半径</span>
          <input v-model.number="selectedRadius" type="range" min="1000" max="8000" step="100">
          <output>{{ Math.round(selectedRadius) }} m</output>
        </label>
        <label>
          <span>材质</span>
          <select v-model="selectedMaterial">
            <option value="solid">纯色</option>
            <option value="wave">波纹</option>
            <option value="electric">电弧</option>
            <option value="scroll">滚动</option>
          </select>
        </label>
      </div>

      <div class="radar-toolbar__files">
        <button type="button" @click="exportData">导出 GeoJSON</button>
        <button type="button" @click="importInput?.click()">导入 GeoJSON</button>
        <input ref="importInput" type="file" accept=".json,.geojson,application/json" @change="importData">
      </div>
    </section>

    <div class="radar-status" role="status">{{ message }}</div>
  </div>
</template>

<style scoped>
.hemisphere-radar-example,
.hemisphere-radar-example__map {
  width: 100%;
  height: 100%;
}

.hemisphere-radar-example {
  position: relative;
  overflow: hidden;
  background: #07131b;
}

.radar-toolbar {
  position: absolute;
  z-index: 3;
  top: 12px;
  right: 12px;
  width: min(318px, calc(100% - 24px));
  padding: 13px;
  border: 1px solid rgb(108 171 194 / 46%);
  border-radius: 6px;
  color: #e6f5fa;
  background: rgb(8 27 37 / 90%);
  box-shadow: 0 10px 30px rgb(0 0 0 / 34%);
  backdrop-filter: blur(8px);
  font-size: 12px;
}

.radar-toolbar__header,
.radar-selection__title {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.radar-toolbar__header div {
  display: flex;
  align-items: baseline;
  gap: 9px;
}

.radar-toolbar__header strong {
  font-size: 14px;
}

.radar-toolbar__header span,
.radar-status,
.radar-toolbar__slider span,
.radar-selection label span {
  color: #9cb9c5;
}

.radar-toolbar button,
.radar-toolbar select {
  min-height: 30px;
  border: 1px solid rgb(102 173 198 / 48%);
  border-radius: 4px;
  color: #eafaff;
  background: rgb(21 68 85 / 88%);
  cursor: pointer;
}

.radar-toolbar button:hover {
  border-color: #6fe8ff;
  background: #1f6278;
}

.radar-toolbar__header button,
.radar-selection__title button {
  width: 30px;
  padding: 0;
  font-size: 18px;
}

.radar-toolbar__toggles {
  display: flex;
  gap: 18px;
  margin: 14px 0 11px;
}

.radar-toolbar input[type='checkbox'],
.radar-toolbar input[type='range'] {
  accent-color: #24c7df;
}

.radar-toolbar__slider {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 4px 10px;
}

.radar-toolbar__slider input {
  grid-column: 1 / -1;
  width: 100%;
}

.radar-toolbar__actions,
.radar-toolbar__files {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin-top: 12px;
}

.radar-toolbar__files {
  grid-template-columns: 1fr 1fr;
}

.radar-toolbar__actions button,
.radar-toolbar__files button {
  padding: 0 8px;
  white-space: nowrap;
}

.radar-toolbar button.is-danger {
  border-color: rgb(255 107 107 / 70%);
  background: rgb(126 43 49 / 88%);
}

.radar-toolbar__files input {
  display: none;
}

.radar-selection {
  margin-top: 13px;
  padding-top: 11px;
  border-top: 1px solid rgb(128 181 201 / 22%);
}

.radar-selection__title {
  margin-bottom: 8px;
}

.radar-selection label {
  display: grid;
  grid-template-columns: 58px 1fr auto;
  align-items: center;
  gap: 8px;
  margin-top: 7px;
}

.radar-selection input[type='range'] {
  min-width: 0;
}

.radar-selection output {
  width: 52px;
  color: #d9f8ff;
  text-align: right;
}

.radar-selection select {
  grid-column: 2 / -1;
  padding: 0 8px;
}

.radar-status {
  position: absolute;
  z-index: 2;
  right: 12px;
  bottom: 12px;
  max-width: calc(100% - 24px);
  padding: 7px 10px;
  border: 1px solid rgb(111 198 221 / 30%);
  border-radius: 4px;
  background: rgb(7 25 34 / 84%);
  font-size: 11px;
  pointer-events: none;
}

@media (max-width: 640px) {
  .radar-toolbar {
    top: 8px;
    right: 8px;
    width: min(300px, calc(100% - 16px));
  }

  .radar-status {
    right: 8px;
    bottom: 8px;
  }
}
</style>
