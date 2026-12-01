<script setup lang="ts">
import {
  WmcsViewer,
  type LightConeData,
  type LightConeEvent,
  type LightConeLayer
} from '@wmcs/cesium';
import {
  Cartesian3,
  Color,
  Math as CesiumMath,
} from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const mapElement = ref<HTMLElement>();
const fileInput = ref<HTMLInputElement>();
const items = ref<LightConeData[]>([]);
const selectedId = ref<string>();
const layerVisible = ref(true);
const hoverTooltipEnabled = ref(true);
const contextMenuEnabled = ref(true);
const layerOpacity = ref(0.9);
const generateCount = ref(100);
const drawing = ref(false);
const message = ref('就绪');
const editDraft = ref({ name: '', color: '#00ffff', radius: 5_000, height: 80_000 });
const popup = ref<{ data: LightConeData; x: number; y: number }>();
const tooltip = ref<{ name: string; x: number; y: number }>();
const contextMenu = ref<{ data: LightConeData; x: number; y: number }>();
const history = ref<LightConeData[][]>([]);

let map: WmcsViewer | undefined;
let coneLayer: LightConeLayer | undefined;
let canvas: HTMLCanvasElement | undefined;
let disposed = false;

const selected = computed(() => items.value.find((item) => item.id === selectedId.value));

const DEMO_DATA: LightConeData[] = [
  {
    id: 'hefei-main',
    name: '合肥主监测站',
    position: { longitude: 117.29, latitude: 32.0581, height: 118 },
    style: {
      color: '#ff3030', opacity: 0.92, radius: 8_000, height: 150_000,
      highlight: { event: 'click', color: '#ffd43b' }
    },
    properties: { category: '中心站', status: '运行中' }
  },
  ...[
    ['六安市', 116.3123, 31.8329], ['安庆市', 116.7517, 30.5255],
    ['滁州市', 118.1909, 32.536], ['宣城市', 118.8062, 30.6244],
    ['阜阳市', 115.7629, 32.9919], ['宿州市', 117.5208, 33.6841],
    ['黄山市', 118.0481, 29.9542], ['巢湖市', 117.7734, 31.4978],
    ['亳州市', 116.1914, 33.4698], ['池州市', 117.3889, 30.2014],
    ['蚌埠市', 117.4109, 33.1073], ['芜湖市', 118.3557, 31.0858],
    ['淮北市', 116.6968, 33.6896], ['淮南市', 116.7847, 32.7722],
    ['马鞍山市', 118.6304, 31.5363], ['铜陵市', 117.9382, 30.9375]
  ].map(([name, longitude, latitude], index) => ({
    id: `city-${index + 1}`,
    name: String(name),
    position: { longitude: Number(longitude), latitude: Number(latitude) },
    style: {
      color: '#14d9d2', opacity: 0.82, radius: 5_000, height: 80_000,
      distanceDisplayCondition: { near: 80_000, far: 3_010_000 },
      highlight: { event: 'click' as const, color: '#ffff00' }
    },
    properties: { category: '区域站', status: '在线' }
  }))
];

onMounted(async () => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  configureScene(map);
  if (disposed || !map) return;

  coneLayer = map.createLightConeLayer({
    onClick: handleClick,
    onHoverChange: handleHover,
    onContextMenu: handleContextMenu
  });
  coneLayer.setData(DEMO_DATA);
  syncItems();

  canvas = map.viewer.scene.canvas;
  canvas.addEventListener('contextmenu', preventContextMenu);
  void coneLayer.flyTo(0);
});

watch(layerVisible, (value) => coneLayer?.setShow(value));
watch(layerOpacity, (value) => coneLayer?.setOpacity(value));

function configureScene(instance: WmcsViewer): void {
  const scene = instance.viewer.scene;
  scene.backgroundColor = Color.fromCssColorString('#02070b');
  scene.globe.baseColor = Color.fromCssColorString('#102b25');
  scene.globe.enableLighting = false;
  scene.fog.enabled = true;
  scene.postProcessStages.fxaa.enabled = true;
}

function handleClick(event: LightConeEvent | undefined): void {
  contextMenu.value = undefined;
  if (!event) {
    popup.value = undefined;
    selectedId.value = undefined;
    return;
  }
  selectedId.value = event.data.id;
  loadDraft(event.data);
  popup.value = { data: event.data, x: event.screenPosition.x + 14, y: event.screenPosition.y + 14 };
}

function handleHover(event: LightConeEvent | undefined): void {
  if (!hoverTooltipEnabled.value || !event) {
    tooltip.value = undefined;
    return;
  }
  tooltip.value = {
    name: event.data.name ?? event.data.id,
    x: event.screenPosition.x + 12,
    y: event.screenPosition.y + 12
  };
}

function handleContextMenu(event: LightConeEvent | undefined): void {
  popup.value = undefined;
  if (!contextMenuEnabled.value || !event) {
    contextMenu.value = undefined;
    return;
  }
  selectedId.value = event.data.id;
  loadDraft(event.data);
  contextMenu.value = { data: event.data, x: event.screenPosition.x, y: event.screenPosition.y };
}

function syncItems(): void {
  items.value = coneLayer?.getData() ?? [];
}

function snapshot(): LightConeData[] {
  return coneLayer?.getData() ?? [];
}

function remember(data = snapshot()): void {
  history.value = [...history.value.slice(-19), data];
}

function undo(): void {
  const previous = history.value.at(-1);
  if (!previous || !coneLayer) return;
  history.value = history.value.slice(0, -1);
  coneLayer.setData(previous);
  closeTransientUi();
  syncItems();
  message.value = '已撤销';
}

function selectItem(data: LightConeData): void {
  selectedId.value = data.id;
  coneLayer?.select(data.id);
  loadDraft(data);
  popup.value = undefined;
  contextMenu.value = undefined;
}

function loadDraft(data: LightConeData): void {
  editDraft.value = {
    name: data.name ?? '',
    color: data.style?.color ?? '#00ffff',
    radius: data.style?.radius ?? 100,
    height: data.style?.height ?? 1_000
  };
}

function saveEdit(): void {
  if (!selectedId.value || !coneLayer) return;
  remember();
  const updated = coneLayer.update(selectedId.value, {
    name: editDraft.value.name.trim() || '未命名光锥',
    style: {
      color: editDraft.value.color,
      radius: Number(editDraft.value.radius),
      height: Number(editDraft.value.height)
    }
  });
  if (updated) {
    syncItems();
    popup.value = undefined;
    message.value = '样式已更新';
  }
}

function toggleItem(data: LightConeData, event: Event): void {
  remember();
  coneLayer?.setItemShow(data.id, (event.target as HTMLInputElement).checked);
  syncItems();
}

function removeItem(id: string): void {
  if (!coneLayer?.get(id)) return;
  remember();
  coneLayer.remove(id);
  if (selectedId.value === id) selectedId.value = undefined;
  closeTransientUi();
  syncItems();
  message.value = '已删除';
}

function duplicateSelected(): void {
  if (!selected.value || !coneLayer) return;
  remember();
  const source = selected.value;
  const copy = coneLayer.upsert({
    ...source,
    id: `${source.id}-copy-${Date.now()}`,
    name: `${source.name ?? '光锥'} 副本`,
    position: {
      ...source.position,
      longitude: source.position.longitude + 0.08,
      latitude: source.position.latitude + 0.05
    },
    properties: { ...source.properties }
  });
  syncItems();
  selectItem(copy);
  message.value = '已复制';
}

async function toggleDraw(): Promise<void> {
  if (!coneLayer) return;
  if (drawing.value) {
    coneLayer.cancelDraw();
    drawing.value = false;
    message.value = '已取消标绘';
    return;
  }
  const previous = snapshot();
  drawing.value = true;
  message.value = '标绘中';
  closeTransientUi();
  const created = await coneLayer.startDraw({
    name: `光锥 ${items.value.length + 1}`,
    style: {
      color: '#14d9d2', opacity: 0.85, radius: 5_000, height: 80_000,
      highlight: { event: 'click', color: '#ffff00' }
    }
  });
  drawing.value = false;
  if (!created) {
    message.value = '已取消标绘';
    return;
  }
  remember(previous);
  syncItems();
  selectItem(created);
  message.value = '标绘完成';
}

function generateGrid(): void {
  if (!coneLayer) return;
  remember();
  const count = Math.min(1_000, Math.max(1, Math.round(generateCount.value || 1)));
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const west = 116.98;
  const east = 117.49;
  const south = 31.62;
  const north = 32.03;
  const generated: LightConeData[] = Array.from({ length: count }, (_, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      id: `grid-${index + 1}`,
      name: `测试光锥 ${index + 1}`,
      position: {
        longitude: west + (east - west) * (column + 0.5) / columns,
        latitude: south + (north - south) * (row + 0.5) / rows
      },
      style: {
        color: index % 7 === 0 ? '#ffd166' : '#14d9d2',
        opacity: 0.74,
        radius: 1_600,
        height: 18_000,
        highlight: { event: 'hover', color: '#ffffff' }
      },
      properties: { index: index + 1 }
    };
  });
  coneLayer.setData(generated);
  closeTransientUi();
  syncItems();
  void coneLayer.flyTo(0.5);
  message.value = `已生成 ${count} 个`;
}

function restoreDemo(): void {
  if (!coneLayer) return;
  remember();
  coneLayer.setData(DEMO_DATA);
  closeTransientUi();
  syncItems();
  void coneLayer.flyTo(0.5);
  message.value = '已恢复示例';
}

function clearAll(): void {
  if (!coneLayer?.count) return;
  remember();
  coneLayer.clear();
  closeTransientUi();
  syncItems();
  message.value = '已清空';
}

function locateAll(): void {
  void coneLayer?.flyTo();
}

function locateSelected(): void {
  const data = selected.value;
  if (!data || !map) return;
  const coneHeight = data.style?.height ?? 80_000;
  map.viewer.camera.flyTo({
    destination: Cartesian3.fromDegrees(
      data.position.longitude,
      data.position.latitude - 0.15,
      Math.max(80_000, coneHeight * 2.2)
    ),
    orientation: { heading: 0, pitch: CesiumMath.toRadians(-48), roll: 0 },
    duration: 0.8
  });
  contextMenu.value = undefined;
}

function exportData(): void {
  if (!coneLayer) return;
  const blob = new Blob([JSON.stringify(coneLayer.toJSON(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `light-cones-${Date.now()}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
  message.value = '已导出 JSON';
}

async function importData(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !coneLayer) return;
  try {
    const previous = snapshot();
    coneLayer.loadJSON(await file.text());
    remember(previous);
    closeTransientUi();
    syncItems();
    void coneLayer.flyTo(0.5);
    message.value = `已导入 ${coneLayer.count} 个`;
  } catch (error) {
    message.value = error instanceof Error ? error.message : '导入失败';
  }
}

function closeTransientUi(): void {
  selectedId.value = undefined;
  popup.value = undefined;
  tooltip.value = undefined;
  contextMenu.value = undefined;
  coneLayer?.select();
}

function preventContextMenu(event: Event): void { event.preventDefault(); }

onBeforeUnmount(() => {
  disposed = true;
  canvas?.removeEventListener('contextmenu', preventContextMenu);
  canvas = undefined;
  coneLayer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="light-cone-example" @click.self="contextMenu = undefined">
    <div ref="mapElement" class="light-cone-example__map" />

    <header class="light-cone-heading">
      <strong>光锥监测态势</strong>
      <span>{{ items.length }} OBJECTS</span>
    </header>

    <aside class="light-cone-panel" aria-label="光锥图层控制">
      <div class="panel-title">
        <div>
          <strong>LightConeLayer</strong>
          <span>{{ message }}</span>
        </div>
        <button type="button" title="定位全部光锥" @click="locateAll">◎</button>
      </div>

      <div class="control-row control-row--toggle">
        <span>图层显示</span>
        <input v-model="layerVisible" type="checkbox" role="switch" aria-label="图层显示">
      </div>
      <label class="control-row">
        <span>透明度 {{ layerOpacity.toFixed(2) }}</span>
        <input v-model.number="layerOpacity" type="range" min="0" max="1" step="0.05">
      </label>
      <div class="interaction-row">
        <label><input v-model="hoverTooltipEnabled" type="checkbox"> 悬浮提示</label>
        <label><input v-model="contextMenuEnabled" type="checkbox"> 右键菜单</label>
      </div>

      <div class="action-grid">
        <button type="button" :class="{ 'is-active': drawing }" @click="toggleDraw">
          {{ drawing ? '取消标绘' : '图上标绘' }}
        </button>
        <button type="button" :disabled="!history.length" @click="undo">撤销</button>
        <button type="button" @click="restoreDemo">恢复示例</button>
        <button type="button" class="danger" @click="clearAll">清空</button>
      </div>

      <div class="generate-row">
        <input v-model.number="generateCount" type="number" min="1" max="1000" aria-label="生成数量">
        <span>条</span>
        <button type="button" @click="generateGrid">批量生成</button>
      </div>

      <div class="file-row">
        <button type="button" @click="exportData">导出 JSON</button>
        <button type="button" @click="fileInput?.click()">导入 JSON</button>
        <input ref="fileInput" type="file" accept="application/json,.json" hidden @change="importData">
      </div>

      <div v-if="selected" class="editor-section">
        <div class="section-title">
          <strong>编辑对象</strong>
          <button type="button" title="定位当前光锥" @click="locateSelected">◎</button>
        </div>
        <label><span>名称</span><input v-model="editDraft.name" type="text"></label>
        <label><span>颜色</span><input v-model="editDraft.color" type="color"></label>
        <label><span>半径</span><input v-model.number="editDraft.radius" type="number" min="1"></label>
        <label><span>高度</span><input v-model.number="editDraft.height" type="number" min="1"></label>
        <button type="button" class="primary" @click="saveEdit">应用修改</button>
      </div>

      <div class="object-list" aria-label="光锥对象列表">
        <div v-for="item in items" :key="item.id" class="object-row" :class="{ 'is-selected': item.id === selectedId }">
          <input :checked="item.show !== false" type="checkbox" :aria-label="`显示${item.name ?? item.id}`"
            @change="toggleItem(item, $event)">
          <button type="button" class="object-name" @click="selectItem(item)">
            <span class="color-swatch" :style="{ background: item.style?.color ?? '#00ffff' }" />
            <span>{{ item.name ?? item.id }}</span>
          </button>
          <button type="button" class="icon-button danger-text" :aria-label="`删除${item.name ?? item.id}`"
            title="删除" @click="removeItem(item.id)">×</button>
        </div>
        <div v-if="!items.length" class="empty-state">暂无光锥数据</div>
      </div>
    </aside>

    <div v-if="popup" class="cone-popup" :style="{ left: `${popup.x}px`, top: `${popup.y}px` }">
      <button type="button" aria-label="关闭" @click="popup = undefined">×</button>
      <strong>{{ popup.data.name ?? popup.data.id }}</strong>
      <dl>
        <dt>类型</dt><dd>{{ popup.data.properties?.category ?? '光锥' }}</dd>
        <dt>半径</dt><dd>{{ (popup.data.style?.radius ?? 100).toLocaleString() }} m</dd>
        <dt>高度</dt><dd>{{ (popup.data.style?.height ?? 1000).toLocaleString() }} m</dd>
        <dt>状态</dt><dd>{{ popup.data.properties?.status ?? '正常' }}</dd>
      </dl>
    </div>

    <div v-if="tooltip" class="cone-tooltip" :style="{ left: `${tooltip.x}px`, top: `${tooltip.y}px` }">
      {{ tooltip.name }}
    </div>

    <div v-if="contextMenu" class="cone-context-menu"
      :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }">
      <button type="button" @click="locateSelected">定位对象</button>
      <button type="button" @click="contextMenu = undefined">编辑样式</button>
      <button type="button" @click="duplicateSelected">复制对象</button>
      <button type="button" class="danger-text" @click="removeItem(contextMenu.data.id)">删除对象</button>
    </div>
  </div>
</template>

<style scoped>
.light-cone-example,
.light-cone-example__map {
  width: 100%;
  height: 100%;
}

.light-cone-example {
  position: relative;
  overflow: hidden;
  background: #02070b;
  color: #e7f4f3;
}

.light-cone-heading {
  position: absolute;
  z-index: 2;
  top: 14px;
  left: 16px;
  display: flex;
  height: 36px;
  align-items: center;
  gap: 12px;
  padding: 0 12px;
  border-left: 3px solid #14d9d2;
  background: rgb(6 20 24 / 84%);
  box-shadow: 0 4px 14px rgb(0 0 0 / 28%);
}

.light-cone-heading strong { font-size: 14px; }
.light-cone-heading span { color: #ffd166; font: 11px Consolas, monospace; }

.light-cone-panel {
  position: absolute;
  z-index: 3;
  top: 12px;
  right: 12px;
  display: grid;
  width: min(330px, calc(100% - 24px));
  max-height: calc(100% - 76px);
  gap: 9px;
  padding: 12px;
  overflow: auto;
  border: 1px solid rgb(128 172 177 / 34%);
  border-radius: 6px;
  background: rgb(11 24 29 / 92%);
  box-shadow: 0 10px 30px rgb(0 0 0 / 38%);
  backdrop-filter: blur(8px);
  font-size: 12px;
}

.panel-title,
.section-title,
.control-row,
.interaction-row,
.generate-row,
.file-row,
.object-row {
  display: flex;
  align-items: center;
}

.panel-title { justify-content: space-between; padding-bottom: 8px; border-bottom: 1px solid rgb(255 255 255 / 12%); }
.panel-title > div { display: grid; gap: 2px; }
.panel-title strong { font-size: 14px; }
.panel-title span { color: #7faaa8; font-size: 10px; }
.panel-title button,
.section-title button,
.icon-button { width: 28px; height: 28px; padding: 0; font-size: 18px; }

.control-row { justify-content: space-between; gap: 10px; color: #b6c9c8; }
.control-row input[type='range'] { width: 150px; accent-color: #14d9d2; }
.control-row--toggle input,
.interaction-row input { accent-color: #14d9d2; }
.interaction-row { gap: 18px; color: #9fb4b3; }

button,
input {
  font: inherit;
}

button {
  min-height: 30px;
  border: 1px solid rgb(130 169 171 / 34%);
  border-radius: 4px;
  color: #dcebea;
  background: #1c3439;
  cursor: pointer;
}

button:hover:not(:disabled),
button.is-active { border-color: #14d9d2; color: #ffffff; background: #17545a; }
button:disabled { cursor: default; opacity: 0.42; }
button.primary { border-color: #19bcb6; background: #147c79; }
button.danger { border-color: rgb(242 111 111 / 50%); background: #4a292c; }
.danger-text { color: #ff9292; }

.action-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.generate-row { gap: 7px; }
.generate-row input { width: 74px; }
.generate-row button { flex: 1; }
.file-row { gap: 6px; }
.file-row button { flex: 1; }

input[type='number'],
input[type='text'] {
  min-width: 0;
  height: 28px;
  padding: 0 7px;
  border: 1px solid rgb(130 169 171 / 30%);
  border-radius: 3px;
  color: #e7f4f3;
  background: #0d2025;
}

.editor-section {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
  padding: 10px 0;
  border-top: 1px solid rgb(255 255 255 / 12%);
  border-bottom: 1px solid rgb(255 255 255 / 12%);
}

.section-title { grid-column: 1 / -1; justify-content: space-between; }
.editor-section label { display: grid; gap: 4px; color: #91aaa8; }
.editor-section label:first-of-type { grid-column: 1 / -1; }
.editor-section input[type='color'] { width: 100%; height: 28px; padding: 2px; border: 1px solid rgb(130 169 171 / 30%); background: #0d2025; }
.editor-section .primary { grid-column: 1 / -1; }

.object-list { min-height: 74px; max-height: 210px; overflow: auto; border-top: 1px solid rgb(255 255 255 / 10%); }
.object-row { min-height: 38px; gap: 7px; border-bottom: 1px solid rgb(255 255 255 / 8%); }
.object-row.is-selected { background: rgb(20 217 210 / 10%); }
.object-row > input { accent-color: #14d9d2; }
.object-name { display: flex; min-width: 0; flex: 1; align-items: center; gap: 8px; border: 0; background: transparent; text-align: left; }
.object-name > span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.color-swatch { width: 8px; height: 18px; flex: 0 0 8px; border-radius: 2px; }
.empty-state { padding: 22px 0; color: #718987; text-align: center; }

.cone-popup,
.cone-tooltip,
.cone-context-menu {
  position: absolute;
  z-index: 4;
  border: 1px solid rgb(75 220 212 / 44%);
  border-radius: 4px;
  background: rgb(7 25 30 / 94%);
  box-shadow: 0 8px 24px rgb(0 0 0 / 36%);
}

.cone-popup { width: 220px; padding: 12px; }
.cone-popup > button { position: absolute; top: 4px; right: 5px; width: 24px; min-height: 24px; padding: 0; border: 0; background: transparent; font-size: 18px; }
.cone-popup > strong { display: block; padding-right: 20px; color: #61e9e2; }
.cone-popup dl { display: grid; grid-template-columns: 52px 1fr; gap: 6px; margin: 10px 0 0; font-size: 11px; }
.cone-popup dt { color: #789492; }
.cone-popup dd { margin: 0; color: #dcebea; }
.cone-tooltip { padding: 5px 8px; color: #ffffff; font-size: 11px; pointer-events: none; }
.cone-context-menu { display: grid; width: 120px; padding: 5px; }
.cone-context-menu button { justify-content: flex-start; border: 0; background: transparent; text-align: left; }

@media (max-width: 720px) {
  .light-cone-heading { right: 12px; left: 12px; }
  .light-cone-panel { top: auto; bottom: 56px; left: 8px; width: calc(100% - 16px); max-height: 48%; }
  .object-list { max-height: 120px; }
  .cone-popup { max-width: calc(100% - 24px); }
}
</style>
