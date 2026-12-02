<template>
  <div class="wind-barb-imagery-example">
    <div ref="mapElement" class="wind-barb-imagery-example__map" />
    <div class="barb-panel" :class="{ collapsed: panelCollapsed }">
      <button class="panel-toggle" @click="togglePanel">
        {{ panelCollapsed ? '▶' : '◀' }}
      </button>
      <div class="panel-content" v-show="!panelCollapsed">
        <div class="panel-title">
          <span>风羽图 · 影像瓦片</span>
          <em>ImageryProvider + 金字塔 LOD</em>
        </div>
        <label>
          <span>符号尺寸 <b>{{ barbSize.toFixed(0) }} px</b></span>
          <input v-model.number="barbSize" type="range" min="16" max="64" step="2" @input="onSizeChange" />
        </label>
        <label>
          <span>符号间距 <b>{{ barbSpacing.toFixed(0) }} px</b><em class="hint">每瓦片 {{ barbsPerTile }}×{{ barbsPerTile }}</em></span>
          <input v-model.number="barbSpacing" type="range" min="24" max="160" step="4" @input="onSpacingChange" />
        </label>
        <label>
          <span>风速标准</span>
          <select :value="barbStandard" @change="onStandardChange">
            <option value="cn">中国规范（2/4/20 m/s）</option>
            <option value="wmo">WMO（5/10/50 kn）</option>
          </select>
        </label>
        <label>
          <span>风羽颜色</span>
          <select v-model="barbColor" @change="onColorChange">
            <option value="">风速色标</option>
            <option value="#333333">深灰</option>
            <option value="#000000">黑色</option>
            <option value="#1e88e5">蓝色</option>
            <option value="#d32f2f">红色</option>
          </select>
        </label>
        <label>
          <span>不透明度 <b>{{ (barbOpacity * 100).toFixed(0) }}%</b></span>
          <input v-model.number="barbOpacity" type="range" min="0.2" max="1" step="0.05" @input="onOpacityChange" />
        </label>
        <output class="status">{{ status }}</output>
        <p class="note">
          风羽烘焙成地球皮肤：真正贴地（含地形），缩放由 Cesium 换级；
          层内符号像图片一样随缩放变大，切级恢复标准大小。
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  WmcsViewer,
  WindBarbImageryLayer,
  type WindBarbStandard,
  type WindFieldGrid
} from '@wmcs/cesium';
import { Cartesian3, Math as CesiumMath } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const barbSize = ref(32);
const barbSpacing = ref(64);
const barbColor = ref('');
const barbOpacity = ref(1);
const barbStandard = ref<WindBarbStandard>('cn');
const barbsPerTile = ref(4);
const panelCollapsed = ref(false);
const status = ref('准备生成风场示例网格');

let map: WmcsViewer | undefined;
let imageryLayer: WindBarbImageryLayer | undefined;
let removeMoveEnd: (() => void) | undefined;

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

  const grid = createDemoWindGrid();
  imageryLayer = new WindBarbImageryLayer(map.viewer, {
    data: grid,
    size: barbSize.value,
    spacing: barbSpacing.value,
    color: barbColor.value || undefined,
    windBarbStandard: barbStandard.value,
    opacity: barbOpacity.value
  });

  // 瓦片层级由 Cesium 依据相机自动选择，相机停止后回读一次状态
  const onMoveEnd = (): void => {
    window.setTimeout(updateStatus, 350);
  };
  map.viewer.camera.moveEnd.addEventListener(onMoveEnd);
  removeMoveEnd = () => map?.viewer.camera.moveEnd.removeEventListener(onMoveEnd);

  updateStatus();
  // 首帧瓦片请求是异步的，稍后再回读一次层级
  window.setTimeout(updateStatus, 800);
  console.log('[WindBarbImageryExample] 图层元数据：', imageryLayer.metadata);
});

function onSizeChange(): void {
  // 间距不应小于符号尺寸：放大符号时同步抬高间距下限
  barbSpacing.value = Math.max(barbSpacing.value, barbSize.value);
  imageryLayer?.setSize(barbSize.value);
  imageryLayer?.setSpacing(barbSpacing.value);
  updateStatus();
}

function onSpacingChange(): void {
  imageryLayer?.setSpacing(Math.max(barbSpacing.value, barbSize.value));
  updateStatus();
}

function onStandardChange(event: Event): void {
  barbStandard.value = (event.target as HTMLSelectElement).value as WindBarbStandard;
  imageryLayer?.setWindBarbStandard(barbStandard.value);
  updateStatus();
}

function onColorChange(): void {
  imageryLayer?.setColor(barbColor.value || undefined);
  updateStatus();
}

function onOpacityChange(): void {
  imageryLayer?.setOpacity(barbOpacity.value);
}

function updateStatus(): void {
  const metadata = imageryLayer?.metadata;
  if (!metadata) {
    status.value = '风羽未渲染';
    return;
  }
  const provider = imageryLayer?.imageryProvider;
  const level = provider?.lastLevel ?? metadata.maxLevel;
  const spacing = metadata.spacingDegrees;
  const spacingText = spacing >= 0.01 ? `${spacing.toFixed(3)}°` : `${spacing.toExponential(2)}°`;
  barbsPerTile.value = metadata.barbsPerTile;
  status.value =
    `当前瓦片 L${level}（${metadata.barbsPerTile}×${metadata.barbsPerTile}/瓦片）· ` +
    `最细 L${metadata.maxLevel}，间距 ${spacingText}，` +
    `约 ${metadata.estimatedBarbs.toLocaleString('zh-CN')} 根 / ${metadata.tileCount} 瓦片`;
}

function togglePanel(): void {
  panelCollapsed.value = !panelCollapsed.value;
}

onBeforeUnmount(() => {
  removeMoveEnd?.();
  removeMoveEnd = undefined;
  imageryLayer?.destroy();
  imageryLayer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<style scoped>
.wind-barb-imagery-example,
.wind-barb-imagery-example__map {
  width: 100%;
  height: 100%;
}
.wind-barb-imagery-example {
  position: relative;
  overflow: hidden;
  background: #d9edf0;
}
.barb-panel {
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
  gap: 12px;
  padding: 10px 12px;
  min-width: 240px;
}
.panel-title {
  display: grid;
  gap: 2px;
  padding-bottom: 2px;
  border-bottom: 1px solid rgb(12 131 168 / 18%);
}
.panel-title span { color: #0c83a8; font-size: 12px; font-weight: 600; }
.panel-title em { color: #7c9aa2; font-size: 9px; font-style: normal; }
.barb-panel label { display: grid; gap: 5px; }
.barb-panel label > span { display: flex; align-items: baseline; gap: 4px; }
.barb-panel label b { color: #0c83a8; font-weight: 600; }
.barb-panel .hint { margin-left: auto; color: #7c9aa2; font-size: 9px; font-style: normal; }
.barb-panel input[type='range'] { width: 200px; accent-color: #0c83a8; }
.barb-panel select {
  width: 200px;
  padding: 4px 8px;
  border: 1px solid #0c83a8;
  border-radius: 4px;
  background: white;
  color: #17333a;
  font-size: 11px;
}
.barb-panel .status { color: #35616b; font-size: 10px; line-height: 1.5; }
.barb-panel .note { margin: 0; color: #7c9aa2; font-size: 9px; line-height: 1.5; }
</style>
