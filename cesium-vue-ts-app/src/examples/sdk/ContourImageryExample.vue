<template>
  <div class="contour-imagery-example">
    <div ref="mapElement" class="contour-imagery-example__map" />
    <div class="contour-panel" :class="{ collapsed: panelCollapsed }">
      <button class="panel-toggle" @click="togglePanel">
        {{ panelCollapsed ? '▶' : '◀' }}
      </button>
      <div class="panel-content" v-show="!panelCollapsed">
        <div class="panel-title">
          <span>等值面 · 影像瓦片</span>
          <em>ImageryProvider + 金字塔 LOD</em>
        </div>
        <label>
          <span>渲染方式</span>
          <select :value="mode" @change="onModeChange">
            <option value="both">等值面 + 等值线</option>
            <option value="filled">仅等值面填充</option>
            <option value="lines">仅等值线</option>
          </select>
        </label>
        <label>
          <span>填充风格</span>
          <select :value="smoothFill ? 'smooth' : 'band'" @change="onFillStyleChange">
            <option value="band">分级色带（经典等值面）</option>
            <option value="smooth">连续渐变</option>
          </select>
        </label>
        <label>
          <span>等值级数 <b>{{ levelCount }}</b><em class="hint">间隔 {{ intervalText }}</em></span>
          <input v-model.number="levelCount" type="range" min="4" max="20" step="1" @change="onLevelCountChange" />
        </label>
        <label>
          <span>等值线宽 <b>{{ lineWidth.toFixed(1) }} px</b></span>
          <input v-model.number="lineWidth" type="range" min="0.5" max="3" step="0.5" @change="onLineWidthChange" />
        </label>
        <label>
          <span>等值线颜色</span>
          <select v-model="lineColor" @change="onLineColorChange">
            <option value="#ffffff">白色</option>
            <option value="#37474f">深灰</option>
            <option value="#000000">黑色</option>
          </select>
        </label>
        <label class="row">
          <input v-model="showLabels" type="checkbox" @change="onLabelChange" />
          <span>沿线标注数值</span>
        </label>
        <label>
          <span>图层不透明度 <b>{{ (opacity * 100).toFixed(0) }}%</b></span>
          <input v-model.number="opacity" type="range" min="0.2" max="1" step="0.05" @input="onOpacityChange" />
        </label>
        <div class="legend">
          <span class="legend__title">气温等值面（°C）</span>
          <div class="legend__rows">
            <div v-for="band in legend" :key="`${band.from}-${band.to}`" class="legend__row">
              <i :style="{ background: band.color }" />
              <span>{{ formatValue(band.from) }} ~ {{ formatValue(band.to) }}</span>
            </div>
          </div>
        </div>

        <div class="section">
          <label class="row section__title">
            <input v-model="barbVisible" type="checkbox" @change="onBarbVisibleChange" />
            <span>叠加风羽（影像瓦片）</span>
          </label>
          <template v-if="barbVisible">
            <label>
              <span>风羽尺寸 <b>{{ barbSize.toFixed(0) }} px</b></span>
              <input v-model.number="barbSize" type="range" min="16" max="56" step="2" @input="onBarbSizeChange" />
            </label>
            <label>
              <span>风羽间距 <b>{{ barbSpacing.toFixed(0) }} px</b></span>
              <input v-model.number="barbSpacing" type="range" min="32" max="140" step="4" @input="onBarbSpacingChange" />
            </label>
            <label>
              <span>风羽颜色</span>
              <select v-model="barbColor" @change="onBarbColorChange">
                <option value="#263238">深灰</option>
                <option value="#000000">黑色</option>
                <option value="#ffffff">白色</option>
                <option value="">风速色标</option>
              </select>
            </label>
            <output class="status">{{ barbStatus }}</output>
          </template>
        </div>

        <output class="status">{{ status }}</output>
        <p class="note">
          标量场烘焙成地球皮肤：真正贴地（含地形），缩放由 Cesium 换级；
          层内等值线随缩放像图片一样放大，切级恢复标准粗细。
          风羽独立成另一张影像瓦片，压在等值面之上（同一套 LOD 机制）。
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  WmcsViewer,
  ContourImageryLayer,
  WindBarbImageryLayer,
  scalarFieldFromFunction,
  type ContourRenderMode,
  type WindFieldGrid
} from '@wmcs/cesium';
import { Cartesian3, Math as CesiumMath } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const mode = ref<ContourRenderMode>('both');
const smoothFill = ref(false);
const levelCount = ref(10);
const lineWidth = ref(1.5);
const lineColor = ref('#37474f');
const showLabels = ref(true);
const opacity = ref(1);
const panelCollapsed = ref(false);
const status = ref('准备生成标量场网格');
const intervalText = ref('-');
const legend = ref<Array<{ from: number; to: number; color: string }>>([]);

/** 叠加的风羽（影像瓦片）——与等值面同一套金字塔，只是叠在它上面一层 */
const barbVisible = ref(true);
const barbSize = ref(28);
const barbSpacing = ref(72);
const barbColor = ref('#263238');
const barbStatus = ref('风羽准备中');

let map: WmcsViewer | undefined;
let contourLayer: ContourImageryLayer | undefined;
let barbLayer: WindBarbImageryLayer | undefined;
let removeMoveEnd: (() => void) | undefined;

/** 演示标量场：气温（°C）。纬度递减 + 青藏高原冷中心 + 东西向暖脊/冷槽。
 * 数值范围刻意拉宽（约 -12~45°C），让默认色带的深蓝/红端也出现在画面里，
 * 否则大部分区域落在色带最浅的中段，在明亮底图上几乎看不出填充。 */
function createDemoTemperatureField() {
  return scalarFieldFromFunction({
    width: 260,
    height: 180,
    bounds: { west: 73, south: 15, east: 135, north: 55 },
    fn: (lon, lat) => {
      const base = 38 - 1.1 * (lat - 15);
      const plateau = 16 * Math.exp(-(((lon - 88) / 9) ** 2 + ((lat - 33) / 6) ** 2));
      const wave = 7 * Math.sin((lon - 73) / 9) * Math.cos((lat - 20) / 10);
      return base - plateau + wave;
    }
  });
}

/**
 * 演示风场：与温度场同范围（73~135°E, 15~55°N），
 * 背景西风随纬度增强 + 中心约 (110°E, 33°N) 的气旋式涡旋。
 */
function createDemoWindGrid(): WindFieldGrid {
  const width = 260;
  const height = 180;
  const bounds = { west: 73, south: 15, east: 135, north: 55 };
  const u = new Float32Array(width * height);
  const v = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const lat = bounds.north - (y / (height - 1)) * (bounds.north - bounds.south);
    for (let x = 0; x < width; x += 1) {
      const lon = bounds.west + (x / (width - 1)) * (bounds.east - bounds.west);
      const dl = lon - 110;
      const dp = lat - 33;
      const swirl = Math.exp(-(dl * dl + dp * dp) / 90);
      const index = y * width + x;
      u[index] = 5 + 0.22 * (lat - 15) + 9 * dp * swirl + 2 * Math.cos(lat / 9);
      v[index] = -9 * dl * swirl + 3 * Math.sin(lon / 11) * Math.cos(lat / 12);
    }
  }
  return { width, height, bounds, u, v };
}

/** 等值面重建后会把新图层抬到最顶层，风羽需要重新抬上去 */
function bringBarbsToTop(): void {
  const layer = barbLayer?.imageryLayer;
  if (layer) map?.viewer.imageryLayers.raiseToTop(layer);
}

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  // 近垂直俯视数据区中心，保证打开页面就能看到完整的等值面与风羽
  map.viewer.camera.setView({
    destination: Cartesian3.fromDegrees(104, 33, 2_400_000),
    orientation: { heading: 0, pitch: -CesiumMath.toRadians(85), roll: 0 }
  });

  contourLayer = new ContourImageryLayer(map.viewer, {
    data: createDemoTemperatureField(),
    mode: mode.value,
    smoothFill: smoothFill.value,
    levelCount: levelCount.value,
    lineWidth: lineWidth.value,
    lineColor: lineColor.value,
    showLabels: showLabels.value,
    unit: '°C',
    opacity: opacity.value
  });

  // 风羽叠在等值面之上：先建等值面再建风羽，风羽自然处于顶层
  barbLayer = new WindBarbImageryLayer(map.viewer, {
    data: createDemoWindGrid(),
    size: barbSize.value,
    spacing: barbSpacing.value,
    color: barbColor.value || undefined,
    opacity: 0.95,
    visible: barbVisible.value
  });

  // 瓦片层级由 Cesium 依据相机自动选择，相机停止后回读一次状态
  const onMoveEnd = (): void => {
    window.setTimeout(updateStatus, 350);
  };
  map.viewer.camera.moveEnd.addEventListener(onMoveEnd);
  removeMoveEnd = () => map?.viewer.camera.moveEnd.removeEventListener(onMoveEnd);

  updateStatus();
  window.setTimeout(updateStatus, 800);
  console.log('[ContourImageryExample] 等值面元数据：', contourLayer.metadata);
  console.log('[ContourImageryExample] 风羽元数据：', barbLayer.metadata);
});

function formatValue(value: number): string {
  return Math.abs(value) >= 10 ? value.toFixed(0) : value.toFixed(1);
}

function onModeChange(event: Event): void {
  mode.value = (event.target as HTMLSelectElement).value as ContourRenderMode;
  contourLayer?.setMode(mode.value);
  bringBarbsToTop();
  updateStatus();
}

function onFillStyleChange(event: Event): void {
  smoothFill.value = (event.target as HTMLSelectElement).value === 'smooth';
  contourLayer?.setSmoothFill(smoothFill.value);
  bringBarbsToTop();
  updateStatus();
}

function onLevelCountChange(): void {
  contourLayer?.setLevelCount(levelCount.value);
  bringBarbsToTop();
  updateStatus();
}

function onLineWidthChange(): void {
  contourLayer?.setLineWidth(lineWidth.value);
  bringBarbsToTop();
}

function onLineColorChange(): void {
  contourLayer?.setLineColor(lineColor.value);
  bringBarbsToTop();
}

function onLabelChange(): void {
  contourLayer?.setShowLabels(showLabels.value);
  bringBarbsToTop();
}

function onOpacityChange(): void {
  contourLayer?.setOpacity(opacity.value);
  bringBarbsToTop();
}

function onBarbVisibleChange(): void {
  barbLayer?.setVisible(barbVisible.value);
  bringBarbsToTop();
  updateStatus();
}

function onBarbSizeChange(): void {
  barbSpacing.value = Math.max(barbSpacing.value, barbSize.value);
  barbLayer?.setSize(barbSize.value);
  barbLayer?.setSpacing(barbSpacing.value);
  bringBarbsToTop();
  updateStatus();
}

function onBarbSpacingChange(): void {
  barbLayer?.setSpacing(Math.max(barbSpacing.value, barbSize.value));
  bringBarbsToTop();
  updateStatus();
}

function onBarbColorChange(): void {
  barbLayer?.setColor(barbColor.value || undefined);
  bringBarbsToTop();
  updateStatus();
}

function updateStatus(): void {
  updateBarbStatus();
  const metadata = contourLayer?.metadata;
  if (!metadata) {
    status.value = '等值面未渲染';
    return;
  }
  const interval = metadata.interval;
  intervalText.value = interval >= 0.1 ? interval.toFixed(interval >= 1 ? 0 : 1) : interval.toExponential(1);
  legend.value = contourLayer?.getLegendBands() ?? [];
  const level = metadata.lastLevel > 0 ? metadata.lastLevel : metadata.minLevel;
  status.value =
    `当前瓦片 L${level} · 等值 ${metadata.levelCount} 级（间隔 ${intervalText.value}）· ` +
    `范围 ${formatValue(metadata.minValue)}~${formatValue(metadata.maxValue)}°C · ` +
    `${metadata.tileCount} 瓦片`;
}

function updateBarbStatus(): void {
  const metadata = barbLayer?.metadata;
  if (!barbVisible.value) {
    barbStatus.value = '风羽已隐藏（瓦片缓存保留）';
    return;
  }
  if (!metadata) {
    barbStatus.value = '风羽未渲染';
    return;
  }
  const level = barbLayer?.imageryProvider?.lastLevel ?? metadata.maxLevel;
  const spacing = metadata.spacingDegrees;
  const spacingText = spacing >= 0.01 ? `${spacing.toFixed(3)}°` : `${spacing.toExponential(2)}°`;
  barbStatus.value =
    `风羽瓦片 L${level}（${metadata.barbsPerTile}×${metadata.barbsPerTile}/瓦片）· ` +
    `间距 ${spacingText} · 约 ${metadata.estimatedBarbs.toLocaleString('zh-CN')} 根`;
}

function togglePanel(): void {
  panelCollapsed.value = !panelCollapsed.value;
}

onBeforeUnmount(() => {
  removeMoveEnd?.();
  removeMoveEnd = undefined;
  barbLayer?.destroy();
  barbLayer = undefined;
  contourLayer?.destroy();
  contourLayer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<style scoped>
.contour-imagery-example,
.contour-imagery-example__map {
  width: 100%;
  height: 100%;
}
.contour-imagery-example {
  position: relative;
  overflow: hidden;
  background: #d9edf0;
}
.contour-panel {
  position: absolute;
  z-index: 2;
  top: 12px;
  left: 12px;
  display: flex;
  align-items: stretch;
  border: 1px solid rgb(255 255 255 / 35%);
  border-radius: 6px;
  color: #17333a;
  background: rgb(255 255 255 / 88%);
  box-shadow: 0 5px 18px rgb(0 0 0 / 16%);
  backdrop-filter: blur(7px);
  font-size: 11px;
}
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
  gap: 11px;
  padding: 10px 12px;
  min-width: 240px;
  max-height: calc(100vh - 60px);
  overflow-y: auto;
}
.panel-title {
  display: grid;
  gap: 2px;
  padding-bottom: 2px;
  border-bottom: 1px solid rgb(12 131 168 / 18%);
}
.panel-title span { color: #0c83a8; font-size: 12px; font-weight: 600; }
.panel-title em { color: #7c9aa2; font-size: 9px; font-style: normal; }
.contour-panel label { display: grid; gap: 5px; }
.contour-panel label.row { display: flex; align-items: center; gap: 6px; }
.contour-panel label > span { display: flex; align-items: baseline; gap: 4px; }
.contour-panel label b { color: #0c83a8; font-weight: 600; }
.contour-panel .hint { margin-left: auto; color: #7c9aa2; font-size: 9px; font-style: normal; }
.contour-panel input[type='range'] { width: 200px; accent-color: #0c83a8; }
.contour-panel input[type='checkbox'] { accent-color: #0c83a8; }
.contour-panel select {
  width: 200px;
  padding: 4px 8px;
  border: 1px solid #0c83a8;
  border-radius: 4px;
  background: white;
  color: #17333a;
  font-size: 11px;
}
.legend { display: grid; gap: 4px; padding-top: 2px; border-top: 1px dashed rgb(12 131 168 / 22%); }
.legend__title { color: #7c9aa2; font-size: 9px; }
.legend__rows { display: grid; grid-template-columns: repeat(2, 1fr); gap: 2px 8px; }
.legend__row { display: flex; align-items: center; gap: 4px; font-size: 9px; color: #35616b; }
.legend__row i { width: 12px; height: 8px; border-radius: 1px; }
.section {
  display: grid;
  gap: 9px;
  padding-top: 8px;
  border-top: 1px dashed rgb(12 131 168 / 22%);
}
.contour-panel .section__title { color: #0c83a8; font-size: 11px; font-weight: 600; }
.contour-panel .status { color: #35616b; font-size: 10px; line-height: 1.5; }
.contour-panel .note { margin: 0; color: #7c9aa2; font-size: 9px; line-height: 1.5; }
</style>
