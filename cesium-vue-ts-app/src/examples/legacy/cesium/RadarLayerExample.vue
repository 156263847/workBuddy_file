<script setup lang="ts">
import {
  DEFAULT_RADAR_COLOR_STOPS,
  RadarLayerFactory,
  WmcsViewer,
  type RadarLayer,
  type RadarThresholdFeatureCollection
} from '@wmcs/cesium';
import { Color, GeoJsonDataSource } from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import radarDataUrl from './RMAPS_000000_Cr_0.5_20260802203900.bin?url';
import Z_RADA_C_BABJUrl from './Z_RADA_C_BABJ_20261017000016_P_DOR_ACHN_QREF_20261016_235400.bin?url';
import VILUrl from './VIL.bin?url';
import SATE_L1Url from './SATE_L1.bin?url';
import SATE_L2Url from './SATE_L2.bin?url';

const RADAR_MIN_DBZ = 0;
const RADAR_MAX_DBZ = 70;

interface LegendInterval {
  min: number;
  max: number;
  color: string;
}

interface DbzFilterRange {
  min: number;
  max: number;
}

interface DataSourceLegendConfig {
  title: string;
  unit: string;
  colorStops: ReadonlyArray<{ value: number; color: readonly number[] }>;
  minValue: number;
  maxValue: number;
  ticks: number[];
}

function rgbaToCss(color: readonly number[]): string {
  const [red = 0, green = 0, blue = 0, alpha = 255] = color;
  return `rgba(${red}, ${green}, ${blue}, ${alpha / 255})`;
}

// 各数据源的图例配置
const dataSourceLegendConfigs: Record<RadarDataSource, DataSourceLegendConfig> = {
  // 睿图雷达 - dBZ 反射率
  rmaps: {
    title: '反射率',
    unit: 'dBZ',
    colorStops: DEFAULT_RADAR_COLOR_STOPS,
    minValue: RADAR_MIN_DBZ,
    maxValue: RADAR_MAX_DBZ,
    ticks: [0, 10, 20, 30, 40, 50, 60, 70]
  },
  // 雷达组合反射率 - dBZ 反射率
  qref: {
    title: '反射率',
    unit: 'dBZ',
    colorStops: DEFAULT_RADAR_COLOR_STOPS.map(stop => ({
      value: stop.value,
      color: [stop.color[0], stop.color[1], stop.color[2], 77]
    })),
    minValue: RADAR_MIN_DBZ,
    maxValue: RADAR_MAX_DBZ,
    ticks: [0, 10, 20, 30, 40, 50, 60, 70]
  },
  // 液态水含量 VIL - kg/m²（标准图例）
  vil: {
    title: '液态水含量',
    unit: 'kg/m²',
    colorStops: [
      { value: 0.1, color: [204, 202, 199, 77] },
      { value: 5, color: [151, 148, 151, 77] },
      { value: 10, color: [0, 236, 236, 77] },
      { value: 15, color: [1, 255, 0, 77] },
      { value: 20, color: [0, 200, 0, 77] },
      { value: 25, color: [1, 144, 0, 77] },
      { value: 30, color: [255, 255, 0, 77] },
      { value: 35, color: [231, 192, 0, 77] },
      { value: 40, color: [255, 144, 0, 77] },
      { value: 45, color: [255, 0, 0, 77] },
      { value: 50, color: [214, 0, 0, 77] },
      { value: 55, color: [192, 0, 0, 77] },
      { value: 60, color: [255, 0, 240, 77] },
      { value: 65, color: [120, 0, 132, 77] },
      { value: 70, color: [173, 144, 240, 77] },
      { value: 75, color: [173, 144, 240, 77] }
    ],
    minValue: 0,
    maxValue: 75,
    ticks: [0, 10, 20, 30, 40, 50, 60, 70]
  },
  // 卫星L1通道 - 反射率（无量纲）
  sate_l1: {
    title: '通道反射率',
    unit: '',
    colorStops: [
      { value: 0.0001, color: [0, 0, 50, 77] },
      { value: 0.0003, color: [0, 50, 150, 77] },
      { value: 0.0005, color: [0, 100, 200, 77] },
      { value: 0.0008, color: [0, 180, 200, 77] },
      { value: 0.0010, color: [50, 220, 150, 77] },
      { value: 0.0012, color: [150, 255, 100, 77] },
      { value: 0.0015, color: [255, 220, 50, 77] },
      { value: 0.0017, color: [255, 150, 0, 77] }
    ],
    minValue: 0.00001,
    maxValue: 0.0017,
    ticks: [0.0001, 0.0003, 0.0005, 0.0008, 0.0010, 0.0012, 0.0015, 0.0017]
  },
  // 卫星L2产品（云相态CLP）- 分类值
  sate_l2: {
    title: '云相态',
    unit: '',
    colorStops: [
      { value: 0, color: [100, 100, 100, 77] },  // 无云/无效
      { value: 1, color: [200, 200, 255, 77] },  // 水云
      { value: 2, color: [255, 200, 200, 77] },  // 冰云
      { value: 3, color: [200, 255, 200, 77] },  // 混合云
      { value: 4, color: [255, 255, 200, 77] }   // 其他
    ],
    minValue: 0,
    maxValue: 4,
    ticks: [0, 1, 2, 3, 4]
  }
};

const currentLegendConfig = computed(() => dataSourceLegendConfigs[currentDataSource.value]);

const legendIntervals = computed((): LegendInterval[] => {
  const config = currentLegendConfig.value;
  return config.colorStops.slice(0, -1)
    .map((stop, index): LegendInterval | null => {
      const nextStop = config.colorStops[index + 1];
      if (!nextStop) return null;
      const min = Math.max(config.minValue, stop.value);
      const max = Math.min(config.maxValue, nextStop.value);
      return min < max ? { min, max, color: rgbaToCss(stop.color) } : null;
    })
    .filter((interval): interval is LegendInterval => interval !== null);
});

const legendTicks = computed(() => currentLegendConfig.value.ticks);

const legendGridStyle = computed(() => ({
  gridTemplateColumns: `repeat(${legendIntervals.value.length}, minmax(0, 1fr))`
}));

const renderModes = [
  { value: 'contour', label: '等值线' },
  { value: 'gradient', label: '渐变' },
  { value: 'raster', label: '栅格' }
] as const;
type RenderMode = typeof renderModes[number]['value'];

const radarDataSources = [
  { value: 'rmaps', label: '睿图雷达', url: radarDataUrl },
  { value: 'qref', label: '雷达组合反射率', url: Z_RADA_C_BABJUrl },
  { value: 'vil', label: '液态水含量(VIL)', url: VILUrl },
  { value: 'sate_l1', label: '卫星L1通道', url: SATE_L1Url },
  { value: 'sate_l2', label: '卫星L2产品', url: SATE_L2Url }
] as const;
type RadarDataSource = typeof radarDataSources[number]['value'];

const mapElement = ref<HTMLElement>();
const renderMode = ref<RenderMode>('gradient');
const currentDataSource = ref<RadarDataSource>('rmaps');
const opacity = ref(0.72);
const visible = ref(true);
const loading = ref(false);
const radarLoaded = ref(false);
const status = ref('正在加载雷达数据');
const activeDbzFilter = ref<DbzFilterRange | null>(null);
const dbzThreshold = ref(35);
const minAreaKm2 = ref(5);
const thresholdAreasVisible = ref(false);
const thresholdGeoJSON = ref<RadarThresholdFeatureCollection | null>(null);
const thresholdSummary = computed(() => {
  const features = thresholdGeoJSON.value?.features;
  if (!features) return '尚未生成';
  const totalArea = features.reduce((sum, feature) => sum + feature.properties.areaKm2, 0);
  return `${features.length} 个面 · ${totalArea.toFixed(2)} km²`;
});
const dbzFilterLabel = computed(() => {
  const config = currentLegendConfig.value;
  const unit = config.unit ? ` ${config.unit}` : '';
  return activeDbzFilter.value
    ? `${activeDbzFilter.value.min}-${activeDbzFilter.value.max}${unit}`
    : `${config.minValue}-${config.maxValue}${unit}`;
});

let map: WmcsViewer | undefined;
let factory: RadarLayerFactory | undefined;
let radarLayer: RadarLayer | undefined;
let thresholdDataSource: GeoJsonDataSource | undefined;
let thresholdRenderRevision = 0;
let legendSelectionAnchor: number | undefined;
let isSelectingLegend = false;

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  factory = new RadarLayerFactory(map.viewer);
  radarLayer = factory.create({
    renderMode: renderMode.value,
    opacity: opacity.value,
    height: 1_000,
    minValue: 0,
    maxValue: 70
  });
  window.addEventListener('pointerup', finishLegendSelection);
  window.addEventListener('pointercancel', finishLegendSelection);
  void loadRadar();
});

watch(renderMode, (mode) => radarLayer?.setRenderMode(mode));
watch(opacity, (value) => radarLayer?.setOpacity(value));
watch(visible, (value) => radarLayer?.setVisible(value));
watch(thresholdAreasVisible, (show) => {
  if (thresholdDataSource) thresholdDataSource.show = show;
  if (show && !thresholdGeoJSON.value) void updateThresholdAreas();
});

onBeforeUnmount(() => {
  window.removeEventListener('pointerup', finishLegendSelection);
  window.removeEventListener('pointercancel', finishLegendSelection);
  removeThresholdDataSource();
  factory?.destroy();
  factory = undefined;
  radarLayer = undefined;
  map?.destroy();
  map = undefined;
});

async function loadRadar(): Promise<void> {
  if (!radarLayer || loading.value) return;
  loading.value = true;
  status.value = '正在加载雷达数据';

  // 切换数据源时清除过滤状态
  clearDbzFilter();

  try {
    const source = radarDataSources.find(s => s.value === currentDataSource.value);
    if (!source) throw new Error('未找到数据源');
    
    // 根据数据源更新雷达图层的值域范围和色阶
    const legendConfig = currentLegendConfig.value;
    radarLayer.setValueRange(legendConfig.minValue, legendConfig.maxValue);
    radarLayer.setColorStops(legendConfig.colorStops.map(s => ({ value: s.value, color: [...s.color] })));
    
    await radarLayer.load(source.url);
    radarLoaded.value = true;
    await radarLayer.flyTo({ duration: 0 });
    const metadata = radarLayer.metadata;
    status.value = metadata
      ? `${metadata.width} x ${metadata.height} · ${metadata.stats.valid.toLocaleString()} 有效格点`
      : '雷达数据已加载';
    if (thresholdAreasVisible.value) await updateThresholdAreas(false);
  } catch (error) {
    radarLoaded.value = false;
    status.value = error instanceof Error ? error.message : '雷达数据加载失败';
  } finally {
    loading.value = false;
  }
}

function clearRadar(): void {
  radarLayer?.clear();
  removeThresholdDataSource();
  radarLoaded.value = false;
  thresholdAreasVisible.value = false;
  thresholdGeoJSON.value = null;
  status.value = '图层已清除';
}

async function updateThresholdAreas(updateStatus = true): Promise<void> {
  if (!radarLayer?.data) {
    thresholdAreasVisible.value = false;
    if (updateStatus) status.value = '请先加载雷达数据';
    return;
  }

  const dbz = Number(dbzThreshold.value);
  const area = Number(minAreaKm2.value);
  if (!Number.isFinite(dbz) || !Number.isFinite(area) || area < 0) {
    thresholdAreasVisible.value = false;
    status.value = 'dBZ 阈值必须为数值，面积阈值不能小于 0';
    return;
  }

  try {
    // RadarLayer 只负责过滤与 GeoJSON 输出，Cesium 展示由当前业务页面自行管理。
    const geoJSON = radarLayer.getThresholdGeoJSON(dbz, area, {
      maxGridSize: 640
    });
    thresholdGeoJSON.value = geoJSON;
    const viewer = map?.viewer;
    if (!viewer) return;
    const revision = ++thresholdRenderRevision;
    const nextDataSource = await GeoJsonDataSource.load(geoJSON, {
      clampToGround: true,
      fill: Color.fromCssColorString('#ff3b30').withAlpha(0.28),
      stroke: Color.WHITE.withAlpha(0.9),
      strokeWidth: 1.5
    });
    if (revision !== thresholdRenderRevision || map?.viewer !== viewer) return;

    const previousDataSource = thresholdDataSource;
    await viewer.dataSources.add(nextDataSource);
    thresholdDataSource = nextDataSource;
    nextDataSource.show = thresholdAreasVisible.value;
    if (previousDataSource) viewer.dataSources.remove(previousDataSource, true);
    if (updateStatus) status.value = `阈值面已更新：${thresholdSummary.value}`;
  } catch (error) {
    thresholdAreasVisible.value = false;
    thresholdGeoJSON.value = null;
    status.value = error instanceof Error ? error.message : '阈值面生成失败';
  }
}

function generateThresholdAreas(): void {
  if (thresholdAreasVisible.value) void updateThresholdAreas();
  else thresholdAreasVisible.value = true;
}

function clearThresholdAreas(): void {
  removeThresholdDataSource();
  thresholdAreasVisible.value = false;
  thresholdGeoJSON.value = null;
  status.value = '阈值面已清除';
}

function handleThresholdChange(): void {
  if (thresholdAreasVisible.value) void updateThresholdAreas();
}

function removeThresholdDataSource(): void {
  thresholdRenderRevision += 1;
  if (thresholdDataSource && map) {
    map.viewer.dataSources.remove(thresholdDataSource, true);
  }
  thresholdDataSource = undefined;
}

function startLegendSelection(index: number, event: PointerEvent): void {
  if (event.button !== 0) return;
  legendSelectionAnchor = index;
  isSelectingLegend = true;
  applyLegendSelection(index, index);
}

function extendLegendSelection(index: number): void {
  if (!isSelectingLegend || legendSelectionAnchor === undefined) return;
  applyLegendSelection(legendSelectionAnchor, index);
}

function finishLegendSelection(): void {
  isSelectingLegend = false;
  legendSelectionAnchor = undefined;
}

function selectLegendInterval(index: number): void {
  applyLegendSelection(index, index);
}

function applyLegendSelection(startIndex: number, endIndex: number): void {
  const firstIndex = Math.min(startIndex, endIndex);
  const lastIndex = Math.max(startIndex, endIndex);
  const first = legendIntervals.value[firstIndex];
  const last = legendIntervals.value[lastIndex];
  if (!first || !last) return;
  const range = { min: first.min, max: last.max };
  if (range.min >= range.max) return;
  activeDbzFilter.value = range;
  radarLayer?.setDbzFilterRange(range.min, range.max);
}
function clearDbzFilter(): void {
  activeDbzFilter.value = null;
  radarLayer?.clearDbzFilter();
}

function isLegendIntervalSelected(interval: LegendInterval): boolean {
  const filter = activeDbzFilter.value;
  return Boolean(filter && interval.min >= filter.min && interval.max <= filter.max);
}

function legendIntervalStyle(interval: LegendInterval): Record<string, string> {
  return { '--legend-color': interval.color };
}
</script>

<template>
  <div class="radar-example">
    <div ref="mapElement" class="radar-example__map" />

    <div class="radar-toolbar" aria-label="雷达图层控制">
      <div class="data-source-control" role="group" aria-label="数据源">
        <button v-for="item in radarDataSources" :key="item.value" type="button"
          :class="{ active: currentDataSource === item.value }"
          @click="currentDataSource = item.value">
          {{ item.label }}
        </button>
      </div>

      <div class="mode-control" role="group" aria-label="渲染方式">
        <button v-for="item in renderModes" :key="item.value" type="button"
          :class="{ active: renderMode === item.value }" @click="renderMode = item.value">
          {{ item.label }}
        </button>
      </div>

      <label class="opacity-control">
        <span>透明度 {{ opacity.toFixed(2) }}</span>
        <input v-model.number="opacity" type="range" min="0" max="1" step="0.05">
      </label>

      <label class="visible-control">
        <input v-model="visible" type="checkbox">
        <span>显示</span>
      </label>

      <div class="radar-actions">
        <button type="button" :disabled="loading" @click="loadRadar">重新加载</button>
        <button type="button" @click="clearRadar">清除</button>
      </div>
    </div>

    <section class="threshold-panel" aria-label="雷达阈值面控制">
      <header class="threshold-panel__header">
        <strong>雷达阈值面</strong>
        <output aria-live="polite">{{ thresholdSummary }}</output>
      </header>

      <div class="threshold-panel__controls">
        <label>
          <span>dBZ 阈值</span>
          <input v-model.number="dbzThreshold" type="number" min="-20" max="80" step="1"
            @change="handleThresholdChange">
        </label>
        <label>
          <span>最小面积 km²</span>
          <input v-model.number="minAreaKm2" type="number" min="0" step="1" @change="handleThresholdChange">
        </label>
        <label class="threshold-panel__toggle">
          <input v-model="thresholdAreasVisible" type="checkbox" :disabled="!radarLoaded">
          <span>叠加到底图</span>
        </label>
      </div>

      <div class="threshold-panel__actions">
        <button type="button" :disabled="!radarLoaded || loading" @click="generateThresholdAreas">生成/更新</button>
        <button type="button" :disabled="!thresholdGeoJSON" @click="clearThresholdAreas">清除面</button>
      </div>
    </section>

    <section class="radar-legend" aria-label="数据值区间筛选">
      <header class="radar-legend__header">
        <strong>{{ currentLegendConfig.title }}</strong>
        <output aria-live="polite">{{ dbzFilterLabel }}</output>
        <button type="button" :disabled="!activeDbzFilter" @click="clearDbzFilter">全部</button>
      </header>

      <div class="radar-legend__scale" :style="legendGridStyle" role="group" aria-label="数据值图例区间">
        <button v-for="(interval, index) in legendIntervals" :key="interval.min" type="button"
          class="radar-legend__segment" :class="{
            'is-selected': isLegendIntervalSelected(interval),
            'is-muted': activeDbzFilter && !isLegendIntervalSelected(interval)
          }" :style="legendIntervalStyle(interval)" :aria-label="`筛选 ${interval.min} 到 ${interval.max}`"
          :aria-pressed="isLegendIntervalSelected(interval)"
          :title="`${interval.min}-${interval.max} ${currentLegendConfig.unit}`"
          @pointerdown.prevent="startLegendSelection(index, $event)" @pointerenter="extendLegendSelection(index)"
          @keydown.enter.prevent="selectLegendInterval(index)" @keydown.space.prevent="selectLegendInterval(index)" />
      </div>

      <div class="radar-legend__ticks" aria-hidden="true">
        <span v-for="tick in legendTicks" :key="tick">{{ tick }}</span>
      </div>
    </section>

    <output class="radar-status" aria-live="polite">{{ status }}</output>
  </div>
</template>

<style scoped>
.radar-example,
.radar-example__map {
  width: 100%;
}

.radar-example {
  position: relative;
  height: 100%;
  overflow: hidden;
  background: #101820;
}

.radar-example__map {
  height: 100%;
}

.radar-toolbar {
  position: absolute;
  z-index: 3;
  top: 12px;
  left: 12px;
  display: grid;
  grid-template-columns: minmax(210px, auto) minmax(150px, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 10px;
  border: 1px solid rgb(255 255 255 / 24%);
  border-radius: 6px;
  color: #f4f8fa;
  background: rgb(14 25 32 / 90%);
  box-shadow: 0 7px 20px rgb(0 0 0 / 24%);
  backdrop-filter: blur(8px);
  max-width: calc(100% - 24px);
}

.data-source-control {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  overflow: hidden;
  border: 1px solid rgb(255 255 255 / 24%);
  border-radius: 4px;
}

.data-source-control button {
  min-height: 30px;
  border: 0;
  color: #dbe7eb;
  background: #17272f;
  font: 11px Microsoft YaHei, sans-serif;
  cursor: pointer;
}

.data-source-control button+button {
  border-left: 1px solid rgb(255 255 255 / 24%);
}

.data-source-control button.active {
  background: #1e90ff;
  color: #fff;
}

.mode-control {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  overflow: hidden;
  border: 1px solid rgb(255 255 255 / 24%);
  border-radius: 4px;
}

.mode-control button,
.radar-actions button {
  min-height: 30px;
  border: 0;
  color: #dbe7eb;
  background: #17272f;
  font: 11px Microsoft YaHei, sans-serif;
  cursor: pointer;
}

.mode-control button+button {
  border-left: 1px solid rgb(255 255 255 / 18%);
}

.mode-control button.active {
  color: #10232a;
  background: #7fd8c5;
  font-weight: 600;
}

.opacity-control {
  display: grid;
  min-width: 0;
  gap: 4px;
}

.opacity-control span,
.visible-control span {
  color: #b8c8ce;
  font-size: 10px;
}

.opacity-control input {
  width: 100%;
  margin: 0;
  accent-color: #7fd8c5;
}

.visible-control {
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.visible-control input {
  accent-color: #7fd8c5;
}

.radar-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(64px, auto));
  gap: 6px;
}

.radar-actions button {
  padding: 0 10px;
  border: 1px solid rgb(255 255 255 / 20%);
  border-radius: 4px;
}

.radar-actions button:hover:not(:disabled) {
  border-color: #7fd8c5;
  color: #ffffff;
}

.radar-actions button:disabled {
  cursor: wait;
  opacity: 0.5;
}

.threshold-panel {
  position: absolute;
  z-index: 3;
  top: 120px;
  left: 12px;
  display: grid;
  width: min(430px, calc(100% - 24px));
  gap: 9px;
  padding: 10px;
  border: 1px solid rgb(255 255 255 / 20%);
  border-radius: 4px;
  color: #d9e8ec;
  background: rgb(14 25 32 / 90%);
  box-shadow: 0 6px 18px rgb(0 0 0 / 22%);
  backdrop-filter: blur(8px);
}

.threshold-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.threshold-panel__header strong {
  color: #f4f8fa;
  font-size: 12px;
}

.threshold-panel__header output {
  color: #a9bec6;
  font: 10px Consolas, monospace;
}

.threshold-panel__controls {
  display: grid;
  grid-template-columns: minmax(90px, 1fr) minmax(110px, 1fr) auto;
  align-items: end;
  gap: 8px;
}

.threshold-panel__controls label:not(.threshold-panel__toggle) {
  display: grid;
  gap: 4px;
}

.threshold-panel__controls span {
  color: #b8c8ce;
  font-size: 10px;
}

.threshold-panel__controls input[type='number'] {
  box-sizing: border-box;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border: 1px solid rgb(255 255 255 / 24%);
  border-radius: 3px;
  color: #f4f8fa;
  background: #17272f;
  font: 11px Consolas, monospace;
}

.threshold-panel__controls input:focus-visible {
  border-color: #7fd8c5;
  outline: 1px solid #7fd8c5;
}

.threshold-panel__toggle {
  display: flex;
  align-items: center;
  min-height: 30px;
  gap: 6px;
  white-space: nowrap;
}

.threshold-panel__toggle input {
  accent-color: #7fd8c5;
}

.threshold-panel__actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.threshold-panel__actions button {
  min-height: 30px;
  border: 1px solid rgb(255 255 255 / 20%);
  border-radius: 3px;
  color: #dbe7eb;
  background: #17272f;
  font: 11px Microsoft YaHei, sans-serif;
  cursor: pointer;
}

.threshold-panel__actions button:first-child {
  border-color: rgb(127 216 197 / 65%);
  color: #10232a;
  background: #7fd8c5;
  font-weight: 600;
}

.threshold-panel__actions button:disabled {
  cursor: default;
  opacity: 0.4;
}

.radar-legend {
  position: absolute;
  z-index: 3;
  bottom: 12px;
  left: 12px;
  width: 80%;
  max-width: calc(100% - 24px);
  display: grid;
  gap: 5px;
  padding: 8px 10px 7px;
  border: 1px solid rgb(255 255 255 / 20%);
  border-radius: 4px;
  color: #d9e8ec;
  background: rgb(14 25 32 / 88%);
  box-shadow: 0 6px 18px rgb(0 0 0 / 22%);
  backdrop-filter: blur(8px);
  user-select: none;
}

.radar-legend__header {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 8px;
  min-height: 22px;
  font-size: 10px;
}

.radar-legend__header strong {
  color: #f4f8fa;
  font-size: 11px;
}

.radar-legend__header output {
  color: #a9bec6;
  font: 10px Consolas, monospace;
}

.radar-legend__header button {
  min-width: 42px;
  min-height: 22px;
  padding: 0 8px;
  border: 1px solid rgb(255 255 255 / 22%);
  border-radius: 3px;
  color: #dbe7eb;
  background: #17272f;
  font: 10px Microsoft YaHei, sans-serif;
  cursor: pointer;
}

.radar-legend__header button:disabled {
  cursor: default;
  opacity: 0.38;
}

.radar-legend__scale {
  display: grid;
  gap: 2px;
  height: 28px;
  touch-action: none;
}

.radar-legend__segment {
  min-width: 0;
  height: 28px;
  padding: 0;
  border: 1px solid rgb(255 255 255 / 18%);
  border-radius: 2px;
  background:
    linear-gradient(var(--legend-color), var(--legend-color)),
    linear-gradient(45deg, #1d2d34 25%, #31434a 25%, #31434a 50%, #1d2d34 50%, #1d2d34 75%, #31434a 75%);
  background-size: auto, 8px 8px;
  cursor: crosshair;
  transition: opacity 120ms ease, outline-color 120ms ease, transform 120ms ease;
}

.radar-legend__segment.is-selected {
  z-index: 1;
  outline: 2px solid #ffffff;
  outline-offset: 0;
  transform: translateY(-1px);
}

.radar-legend__segment.is-muted {
  opacity: 0.3;
}

.radar-legend__segment:focus-visible {
  z-index: 2;
  outline: 2px solid #7fd8c5;
  outline-offset: 1px;
}

.radar-legend__ticks {
  display: flex;
  justify-content: space-between;
  color: #8fa6af;
  font: 9px Consolas, monospace;
}

.radar-status {
  position: absolute;
  z-index: 3;
  right: 12px;
  bottom: 12px;
  padding: 7px 10px;
  border: 1px solid rgb(255 255 255 / 20%);
  border-radius: 4px;
  color: #d9e8ec;
  background: rgb(14 25 32 / 86%);
  font: 11px Consolas, monospace;
}

@media (max-width: 720px) {
  .radar-toolbar {
    grid-template-columns: 1fr auto;
  }

  .opacity-control {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .radar-legend {
    bottom: 50px;
    width: calc(100% - 24px);
  }

  .threshold-panel {
    top: 160px;
  }
}

@media (max-width: 440px) {
  .radar-toolbar {
    grid-template-columns: 1fr;
  }

  .opacity-control,
  .visible-control,
  .radar-actions {
    grid-column: 1;
  }

  .opacity-control {
    grid-row: 2;
  }

  .visible-control {
    grid-row: 3;
  }

  .radar-actions {
    grid-row: 4;
  }


  .threshold-panel {
    top: 188px;
  }

  .threshold-panel__controls {
    grid-template-columns: 1fr 1fr;
  }

  .threshold-panel__toggle {
    grid-column: 1 / -1;
  }
}
</style>
