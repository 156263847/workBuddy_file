<template>
  <div class="wind-barb-example">
    <div ref="mapElement" class="wind-barb-example__map" />
    <div class="wind-barb-panel" :class="{ collapsed: panelCollapsed }">
      <button class="panel-toggle" @click="togglePanel">
        {{ panelCollapsed ? '▶' : '◀' }}
      </button>
      <div class="panel-content" v-show="!panelCollapsed">
        <label>
          <span>相机高度 <b>{{ heightText }}</b><em class="hint">拖动调整视点高度</em></span>
          <input type="range" min="0" max="1000" step="1" :value="heightSlider" @input="onHeightSlide" />
        </label>
        <label>
          <span>风羽密集程度 <b>×{{ barbDensity.toFixed(1) }}</b><em class="hint">目标间距 {{ spacingPx }} px</em></span>
          <input v-model.number="barbDensity" type="range" min="0.5" max="3" step="0.1" @input="updateDensity" />
        </label>
        <label>
          <span>风羽尺寸 {{ barbSize.toFixed(0) }} px</span>
          <input v-model.number="barbSize" type="range" min="20" max="80" step="5" @input="updateBarbSize" />
        </label>
        <label>
          <span>风羽颜色</span>
          <select v-model="barbColor" @change="updateBarbColor">
            <option value="">风速色标</option>
            <option value="#333333">深灰</option>
            <option value="#000000">黑色</option>
            <option value="#1e88e5">蓝色</option>
            <option value="#d32f2f">红色</option>
          </select>
        </label>
        <label>
          <span>风速标准</span>
          <select :value="barbStandard" @change="onStandardChange">
            <option value="cn">中国规范（2/4/20 m/s）</option>
            <option value="wmo">WMO（5/10/50 kn）</option>
          </select>
        </label>
        <div class="legend">
          <span class="legend__title">风羽图例（风速 → 符号，随标准联动）</span>
          <div class="legend__items">
            <div class="legend__item">
              <svg width="32" height="32" viewBox="0 0 32 32">
                <circle cx="16" cy="16" r="3" fill="currentColor"/>
              </svg>
              <span>{{ calmLabel }}</span>
            </div>
            <div class="legend__item" v-for="item in legendItems" :key="item.label">
              <svg width="32" height="32" viewBox="0 0 32 32">
                <g>
                  <path :d="item.shaft" stroke="currentColor" stroke-width="2" fill="none"/>
                  <path v-for="(d, i) in item.featherLines" :key="i" :d="d" stroke="currentColor" stroke-width="2" fill="none"/>
                  <polygon v-if="item.pennant" :points="item.pennant" fill="currentColor"/>
                </g>
              </svg>
              <span>{{ item.label }}</span>
            </div>
          </div>
        </div>
        <output>{{ status }}</output>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { WmcsViewer, WindBarbLayer, windBarbFeathers, type WindFieldGrid, type WindBarbStandard, type WindBarbFeathers } from '@wmcs/cesium';
import { Cartesian3, Math as CesiumMath } from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const barbSize = ref(40);
const barbColor = ref('#333333');
/** 风羽密集程度：1 = 默认屏幕间距（size × 1.8），越大越密 */
const barbDensity = ref(1);
/** 风速分解标准：cn 中国填图规范（2/4/20 m/s）、wmo WMO（5/10/50 kn） */
const barbStandard = ref<WindBarbStandard>('cn');
const panelCollapsed = ref(false);
const status = ref('准备生成风场示例网格');

/** 相机高度（km），由 preRender 实时同步 */
const cameraHeightKm = ref(800);
/** 高度滑块的归一化位置（0–1000，对应 10 m – 5000 km 的对数刻度） */
const heightSlider = ref(0);

const MIN_HEIGHT_KM = 0.01;
const MAX_HEIGHT_KM = 5000;

let map: WmcsViewer | undefined;
let barbLayer: WindBarbLayer | undefined;
let removePreRenderListener: (() => void) | undefined;
let heightRefreshTimer: number | null = null;
let densityRefreshTimer: number | null = null;

/** 与图层内部基准间距系数保持一致（size × 1.8 ÷ density 即屏幕像素间距） */
const BASE_SPACING_FACTOR = 1.8;
const spacingPx = computed(() => Math.round((barbSize.value * BASE_SPACING_FACTOR) / barbDensity.value));
const heightText = computed(() => formatHeight(cameraHeightKm.value));

/* ---------- 图例：用与图元相同的分解函数动态生成，保证图例与实际绘制永远一致 ---------- */

interface LegendItem {
  calm: boolean;
  /** 杆 path（模板坐标缩放到 32×32 视图） */
  shaft: string;
  /** 羽片线段 path 列表 */
  featherLines: string[];
  /** 三角旗 polygon points */
  pennant: string | null;
  label: string;
}

function describeFeathers(f: WindBarbFeathers): string {
  const parts: string[] = [];
  if (f.pennants) parts.push(`${f.pennants}旗`);
  if (f.longs) parts.push(`${f.longs}长`);
  if (f.shorts) parts.push(`${f.shorts}短`);
  return parts.join('+') || '仅杆';
}

function legendItem(speed: number, standard: WindBarbStandard): LegendItem {
  const f = windBarbFeathers(speed, standard);
  // 模板 38px 杆长缩放到 24px，杆从 (16,28) 指向上（+X 沿来向）；+Y（杆左侧）映射到屏幕左
  const scale = 24 / 38;
  const x0 = 16;
  const y0 = 28;
  const P = (px: number, py: number): string =>
    `${(x0 - py * scale).toFixed(1)},${(y0 - px * scale).toFixed(1)}`;
  const shaft = `M${P(0, 0)} L${P(38, 0)}`;
  const featherLines: string[] = [];
  let pennant: string | null = null;
  const slots = f.pennants + f.longs + f.shorts;
  if (slots > 0) {
    const step = Math.max(3.6, Math.min(6, 31 / slots));
    let cursor = 36;
    for (let i = 0; i < f.pennants; i += 1) {
      const x = cursor;
      pennant = `${P(x, 0)} ${P(x - 8, 0)} ${P(x - 8, 9)}`;
      cursor -= step;
    }
    for (let i = 0; i < f.longs; i += 1) {
      const x = cursor;
      featherLines.push(`M${P(x, 0)} L${P(x - 10.5 * 0.33, 10.5)}`);
      cursor -= step;
    }
    if (f.shorts > 0) {
      const x = cursor;
      featherLines.push(`M${P(x, 0)} L${P(x - 6.2 * 0.33, 6.2)}`);
    }
  }
  return { calm: f.calm, shaft, featherLines, pennant, label: `${speed} m/s → ${describeFeathers(f)}` };
}

const legendItems = computed(() => [2, 4, 6, 8, 20].map((speed) => legendItem(speed, barbStandard.value)));
const calmLabel = computed(() =>
  barbStandard.value === 'cn' ? '<1 m/s 静风圈' : '<1.3 m/s 静风圈（<2.5kn）'
);

function heightToSlider(km: number): number {
  const clamped = Math.min(MAX_HEIGHT_KM, Math.max(MIN_HEIGHT_KM, km));
  const ratio = Math.log10(clamped / MIN_HEIGHT_KM) / Math.log10(MAX_HEIGHT_KM / MIN_HEIGHT_KM);
  return Math.round(Math.min(1, Math.max(0, ratio)) * 1000);
}

function sliderToHeightKm(position: number): number {
  return MIN_HEIGHT_KM * Math.pow(MAX_HEIGHT_KM / MIN_HEIGHT_KM, position / 1000);
}

function formatHeight(km: number): string {
  if (!Number.isFinite(km) || km <= 0) return '-';
  if (km < 1) return `${Math.round(km * 1000)} m`;
  if (km < 100) return `${km.toFixed(1)} km`;
  return `${Math.round(km).toLocaleString('zh-CN')} km`;
}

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
  cameraHeightKm.value = 800;
  heightSlider.value = heightToSlider(800);

  // 相机高度实时同步到面板（拖动 / 缩放 / 切片飞行都会更新）
  removePreRenderListener = map.viewer.scene.preRender.addEventListener(() => {
    if (!map) return;
    const km = map.viewer.camera.positionCartographic.height / 1000;
    if (!Number.isFinite(km)) return;
    if (Math.abs(km - cameraHeightKm.value) <= Math.max(0.002, cameraHeightKm.value * 0.01)) return;
    cameraHeightKm.value = km;
    // 避免拖动滑块时被回写抖动：只有差异明显时才重置滑块位置
    const fromSlider = sliderToHeightKm(heightSlider.value);
    if (Math.abs(km - fromSlider) > Math.max(0.01, fromSlider * 0.05)) {
      heightSlider.value = heightToSlider(km);
    }
  });

  // 等待 scene 和 globe 初始化完成后再创建风羽图层
  const initWindBarb = () => {
    if (!map?.viewer?.scene?.globe) {
      setTimeout(initWindBarb, 100);
      return;
    }
    barbLayer = new WindBarbLayer(map.viewer, {
      size: barbSize.value,
      color: barbColor.value || undefined,
      density: barbDensity.value,
      windBarbStandard: barbStandard.value,
      clampToGround: true,
      height: 0,
      autoRefresh: true,
      debounceMs: 300
    });
    const grid = createDemoWindGrid();
    barbLayer.setData(grid);
    status.value = `风羽已渲染：${barbLayer.metadata?.count ?? 0} 个平面风羽符号（贴地）`;

    // 相机停止移动后同步状态栏（图层重采样有 300ms 防抖）
    map.viewer.camera.moveEnd.addEventListener(() => {
      setTimeout(updateStatus, 400);
    });
    console.log('[WindBarbExample] 原始风场网格：', grid);
    console.log('[WindBarbExample] 图层元数据：', barbLayer.metadata);
  };
  initWindBarb();
});

function onHeightSlide(event: Event): void {
  const position = Number((event.target as HTMLInputElement).value);
  heightSlider.value = position;
  const km = sliderToHeightKm(position);
  cameraHeightKm.value = km;
  if (!map) return;
  const camera = map.viewer.camera;
  const carto = camera.positionCartographic;
  // 保持当前经纬度与俯仰，只改高度；不做 flyTo，拖动滑块时跟手
  camera.setView({
    destination: Cartesian3.fromRadians(carto.longitude, carto.latitude, km * 1000),
    orientation: { heading: camera.heading, pitch: camera.pitch, roll: 0 }
  });
  // 高度连续变化时图层自身「变化 > 10% 才刷新」的判断会漏掉小幅调整，这里节流强制重采样
  scheduleHeightRefresh();
}

function scheduleHeightRefresh(): void {
  if (heightRefreshTimer !== null) return;
  heightRefreshTimer = window.setTimeout(() => {
    heightRefreshTimer = null;
    barbLayer?.refreshByCamera(true);
    updateStatus();
  }, 120);
}

function onStandardChange(event: Event): void {
  barbStandard.value = (event.target as HTMLSelectElement).value as WindBarbStandard;
  barbLayer?.setWindBarbStandard(barbStandard.value);
}

function updateDensity(): void {
  if (densityRefreshTimer !== null) return;
  densityRefreshTimer = window.setTimeout(() => {
    densityRefreshTimer = null;
    barbLayer?.setDensity(barbDensity.value);
    updateStatus();
  }, 120);
}

function updateBarbSize(): void {
  barbLayer?.setSize(barbSize.value);
  updateStatus();
}

function updateBarbColor(): void {
  barbLayer?.setColor(barbColor.value || undefined);
  updateStatus();
}

function updateStatus(): void {
  const metadata = barbLayer?.metadata;
  if (!metadata) {
    status.value = '风羽未渲染';
    return;
  }
  const step = metadata.stepLat
    ? `${metadata.stepLat >= 0.01 ? metadata.stepLat.toFixed(3) : metadata.stepLat.toExponential(2)}°`
    : '-';
  const mode = metadata.sampleModeUsed === 'viewport' ? '视口' : '全网格';
  status.value = `风羽 ${metadata.count} 个（${mode}采样，步长 ${step}）`;
}

function togglePanel(): void { panelCollapsed.value = !panelCollapsed.value; }

onBeforeUnmount(() => {
  if (heightRefreshTimer !== null) {
    clearTimeout(heightRefreshTimer);
    heightRefreshTimer = null;
  }
  if (densityRefreshTimer !== null) {
    clearTimeout(densityRefreshTimer);
    densityRefreshTimer = null;
  }
  removePreRenderListener?.();
  removePreRenderListener = undefined;
  barbLayer?.destroy();
  barbLayer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<style scoped>
.wind-barb-example, .wind-barb-example__map { width: 100%; height: 100%; }
.wind-barb-example { position: relative; overflow: hidden; background: #d9edf0; }
.wind-barb-panel {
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
.wind-barb-panel.collapsed { width: auto; }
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
  min-width: 214px;
}
.wind-barb-panel label { display: grid; gap: 5px; }
.wind-barb-panel label > span { display: flex; align-items: baseline; gap: 4px; }
.wind-barb-panel label b { color: #0c83a8; font-weight: 600; }
.wind-barb-panel .hint { margin-left: auto; color: #7c9aa2; font-size: 9px; font-style: normal; }
.wind-barb-panel input[type='range'] { width: 200px; accent-color: #0c83a8; }
.wind-barb-panel select { 
  width: 200px; 
  padding: 4px 8px; 
  border: 1px solid #0c83a8; 
  border-radius: 4px; 
  background: white;
  color: #17333a;
  font-size: 11px;
}
.wind-barb-panel output { color: #35616b; white-space: nowrap; font-size: 10px; }
.legend { display: grid; gap: 5px; }
.legend__title { color: #35616b; font-weight: 500; }
.legend__items { display: flex; flex-direction: column; gap: 6px; }
.legend__item { display: flex; align-items: center; gap: 8px; color: #35616b; }
.legend__item svg { color: #333333; }
</style>
