<script setup lang="ts">
import {
  BasicPanel,
  type BasicPanelLayer,
  WmcsViewer
} from '@wmcs/cesium';
import {
  Cartesian3,
  Color,
  HorizontalOrigin,
  Math as CesiumMath,
  VerticalOrigin,
} from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const layerVisible = ref(true);
const panelCount = ref(0);
const lastAction = ref('点击或悬停地图面板');
let map: WmcsViewer | undefined;
let panelLayer: BasicPanelLayer | undefined;
let metricPanel: BasicPanel | undefined;
let lastMetricSecond = -1;
let disposed = false;

function toggleLayer(): void {
  if (!panelLayer) return;
  layerVisible.value = !layerVisible.value;
  panelLayer.setShow(layerVisible.value);
}

function resetPanels(): void {
  if (!panelLayer) return;
  panelLayer.clear();
  addDemoPanels(panelLayer);
  layerVisible.value = true;
  panelLayer.setShow(true);
  panelCount.value = panelLayer.panelCount;
  lastAction.value = '已恢复基础面板';
}

function addGridPanels(): void {
  if (!panelLayer) return;
  panelLayer.clear();
  metricPanel = undefined;
  const columns = 8;
  const rows = 5;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const index = row * columns + column + 1;
      panelLayer.add({
        id: `grid-panel-${index}`,
        position: [116.1 + column * 0.12, 30.88 + row * 0.12],
        html: `<span class="bp-grid-label">${String(index).padStart(2, '0')}</span>`,
        horizontalOrigin: HorizontalOrigin.CENTER,
        verticalOrigin: VerticalOrigin.BOTTOM,
        pointerEvents: false,
        distanceDisplayCondition: { near: 0, far: 300_000 },
        scaleByDistance: { near: 20_000, nearValue: 1, far: 260_000, farValue: 0.45 }
      });
    }
  }
  panelCount.value = panelLayer.panelCount;
  lastAction.value = `单 postRender 监听器渲染 ${panelCount.value} 个面板`;
}

function addDemoPanels(layer: BasicPanelLayer): void {
  layer.add({
    id: 'city-slogan',
    position: [116.86, 31.32, 75],
    html: '<div class="bp-black-panel"><span>大湖名城 · 创新高地</span></div>',
    offset: { x: -196, y: -48 },
    horizontalOrigin: HorizontalOrigin.LEFT,
    verticalOrigin: VerticalOrigin.CENTER,
    clampToGround: true,
    distanceDisplayCondition: { near: 0, far: 400_000 },
    connector: {
      color: '#ffd54f',
      width: 1.5,
      attach: 'bottom-right',
      anchorPoint: { show: true, size: 5, color: '#ffd54f', outlineWidth: 0 }
    },
    highlight: { className: 'is-highlighted' },
    attributes: { remark: '黑色指向面板' }
  });

  layer.add({
    id: 'district-label',
    position: [116.48, 31.38, 176],
    html: '<div class="bp-gradient-panel">安徽省合肥市蜀山区</div>',
    offset: { y: -64 },
    horizontalOrigin: HorizontalOrigin.CENTER,
    verticalOrigin: VerticalOrigin.BOTTOM,
    distanceDisplayCondition: { near: 0, far: 400_000 },
    connector: {
      color: '#43e8ef',
      width: 2,
      attach: 'bottom',
      anchorPoint: { show: true, size: 5, color: '#43e8ef', outlineWidth: 0 }
    },
    highlight: { className: 'is-highlighted', event: 'click' },
    attributes: { remark: '渐变文本面板' }
  });

  layer.add({
    id: 'warning-point',
    position: [116.64, 31.14],
    html: '<span class="bp-light-point" aria-label="告警点"></span>',
    horizontalOrigin: HorizontalOrigin.CENTER,
    verticalOrigin: VerticalOrigin.CENTER,
    pointerEvents: false,
    clampToGround: true,
    distanceDisplayCondition: { near: 0, far: 250_000 }
  });

  layer.add({
    id: 'vertical-label',
    position: [116.28, 31.05, 300],
    html: '<div class="bp-up-label"><strong>监测站 A07</strong><span></span></div>',
    horizontalOrigin: HorizontalOrigin.CENTER,
    verticalOrigin: VerticalOrigin.BOTTOM,
    pointerEvents: false,
    distanceDisplayCondition: { near: 0, far: 180_000 }
  });

  metricPanel = layer.add(new BasicPanel({
    id: 'water-plant',
    position: [116.22, 31.26, 120],
    html: `<article class="bp-metric-panel">
      <header><span>WATER PLANT</span><strong>大别山水厂</strong></header>
      <dl>
        <div><dt>实时流量</dt><dd><b data-flow>39</b> m³/s</dd></div>
        <div><dt>水池液位</dt><dd><b data-level>10.22</b> m</dd></div>
        <div><dt>水泵状态</dt><dd><button type="button" data-pump>1号运行</button></dd></div>
      </dl>
    </article>`,
    horizontalOrigin: HorizontalOrigin.LEFT,
    verticalOrigin: VerticalOrigin.BOTTOM,
    pointerEvents: true,
    zIndex: 5,
    distanceDisplayCondition: { near: 0, far: 260_000 },
    scaleByDistance: { near: 15_000, nearValue: 1, far: 260_000, farValue: 0.42 },
    attributes: { remark: '实时数据面板' },
    onRender: ({ panel }) => updateMetricValues(panel)
  }));
  metricPanel.querySelector<HTMLButtonElement>('[data-pump]')?.addEventListener('click', (event) => {
    event.stopPropagation();
    lastAction.value = '点击了大别山水厂 1 号水泵';
  });
}

function updateMetricValues(panel: BasicPanel): void {
  const second = Math.floor(Date.now() / 1000);
  if (second === lastMetricSecond) return;
  lastMetricSecond = second;
  const flow = panel.querySelector<HTMLElement>('[data-flow]');
  const level = panel.querySelector<HTMLElement>('[data-level]');
  if (flow) flow.textContent = String(35 + second % 18);
  if (level) level.textContent = (9.8 + (second % 15) / 10).toFixed(2);
}

onMounted(async () => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  const scene = map.viewer.scene;
  scene.backgroundColor = Color.fromCssColorString('#040a10');
  scene.globe.baseColor = Color.fromCssColorString('#122b34');
  scene.globe.enableLighting = false;

  panelLayer = map.createBasicPanelLayer({
    onClick: ({ panel }) => {
      lastAction.value = `点击：${String(panel.attributes.remark ?? panel.id)}`;
    }
  });
  addDemoPanels(panelLayer);
  panelCount.value = panelLayer.panelCount;
  map.viewer.camera.setView({
    // 从面板区域南侧斜视，保证地理锚点与面板连线区域完整落入首屏。
    destination: Cartesian3.fromDegrees(116.5, 30.47, 68_000),
    orientation: { heading: 0, pitch: CesiumMath.toRadians(-45), roll: 0 }
  });
});

onBeforeUnmount(() => {
  disposed = true;
  metricPanel = undefined;
  panelLayer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="basic-panel-example">
    <div ref="mapElement" class="basic-panel-example__map" />
    <section class="basic-panel-toolbar" aria-label="基础面板控制">
      <div class="basic-panel-toolbar__status">
        <span>HTML PANELS</span>
        <strong>{{ panelCount }}</strong>
      </div>
      <div class="basic-panel-toolbar__actions">
        <button type="button" @click="toggleLayer">{{ layerVisible ? '隐藏图层' : '显示图层' }}</button>
        <button type="button" @click="resetPanels">基础示例</button>
        <button type="button" @click="addGridPanels">批量面板</button>
      </div>
      <p>{{ lastAction }}</p>
    </section>
  </div>
</template>

<style scoped>
.basic-panel-example,
.basic-panel-example__map { width: 100%; height: 100%; }
.basic-panel-example { position: relative; overflow: hidden; background: #040a10; }
.basic-panel-toolbar { position: absolute; z-index: 1100; top: 14px; left: 14px; width: min(248px, calc(100% - 28px)); padding: 12px; border: 1px solid rgb(92 208 220 / 38%); border-radius: 4px; color: #dffaff; background: rgb(6 24 31 / 90%); box-shadow: 0 8px 24px rgb(0 0 0 / 34%); }
.basic-panel-toolbar__status { display: flex; align-items: center; justify-content: space-between; }
.basic-panel-toolbar__status span { color: #6ccbd3; font: 600 10px/1.2 monospace; }
.basic-panel-toolbar__status strong { color: #fff; font: 700 18px/1 monospace; }
.basic-panel-toolbar__actions { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-top: 10px; }
.basic-panel-toolbar button { min-height: 30px; padding: 0 7px; border: 1px solid rgb(90 210 219 / 44%); border-radius: 3px; color: #dcfbff; background: rgb(13 92 106 / 72%); cursor: pointer; font-size: 11px; }
.basic-panel-toolbar button:hover { background: rgb(18 126 139 / 88%); }
.basic-panel-toolbar p { min-height: 16px; margin: 8px 0 0; color: #9bbbc1; font-size: 11px; line-height: 1.45; }

.basic-panel-example :deep(.bp-black-panel) { position: relative; min-width: 176px; padding: 10px 16px; border: 1px solid rgb(255 204 55 / 72%); color: #fff3bd; background: rgb(7 13 17 / 88%); box-shadow: inset 0 0 16px rgb(255 190 36 / 10%), 0 5px 14px rgb(0 0 0 / 35%); transition: border-color 160ms, background 160ms; }
.basic-panel-example :deep(.is-highlighted .bp-black-panel) { border-color: #50f1f5; color: #fff; background: rgb(9 65 72 / 94%); }
.basic-panel-example :deep(.bp-gradient-panel) { min-width: 190px; padding: 10px 18px; border-bottom: 2px solid #43e8ef; color: #e9fdff; background: linear-gradient(90deg, rgb(4 43 62 / 12%), rgb(8 136 169 / 86%), rgb(4 43 62 / 12%)); text-align: center; text-shadow: 0 1px 3px #00151b; }
.basic-panel-example :deep(.is-highlighted .bp-gradient-panel) { border-color: #ffe36b; color: #fff5b0; }
.basic-panel-example :deep(.bp-light-point) { display: block; width: 13px; height: 13px; border: 2px solid #fff; border-radius: 50%; background: #f03c52; box-shadow: 0 0 0 6px rgb(240 60 82 / 22%), 0 0 18px #f03c52; animation: bp-pulse 1.8s ease-out infinite; }
.basic-panel-example :deep(.bp-up-label) { display: grid; justify-items: center; color: #fff; filter: drop-shadow(0 2px 4px #000); }
.basic-panel-example :deep(.bp-up-label strong) { padding: 5px 9px; border: 1px solid #42dbe1; color: #fff; background: rgb(5 49 61 / 90%); font-size: 12px; white-space: nowrap; }
.basic-panel-example :deep(.bp-up-label span) { width: 1px; height: 56px; background: linear-gradient(#43e5eb, #43e5eb 78%, transparent); }
.basic-panel-example :deep(.bp-up-label span::after) { display: block; width: 7px; height: 7px; margin: 50px 0 0 -3px; border: 1px solid #9cffff; border-radius: 50%; background: #0fa5b0; content: ''; }
.basic-panel-example :deep(.bp-metric-panel) { position: relative; width: 224px; overflow: visible; border: 1px solid #3bc9d4; clip-path: polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 14px 100%, 0 calc(100% - 14px)); color: #dffcff; background: rgb(5 28 38 / 94%); box-shadow: 0 10px 25px rgb(0 0 0 / 38%); }
.basic-panel-example :deep(.bp-metric-panel::after) { position: absolute; bottom: -48px; left: -1px; width: 1px; height: 48px; background: #45e7ed; content: ''; }
.basic-panel-example :deep(.bp-metric-panel header) { display: flex; align-items: center; justify-content: space-between; padding: 9px 11px; border-bottom: 1px solid rgb(69 231 237 / 28%); background: rgb(10 88 105 / 48%); }
.basic-panel-example :deep(.bp-metric-panel header span) { color: #4ddce4; font: 600 9px/1 monospace; }
.basic-panel-example :deep(.bp-metric-panel header strong) { font-size: 13px; }
.basic-panel-example :deep(.bp-metric-panel dl) { display: grid; gap: 6px; margin: 0; padding: 10px 11px 12px; }
.basic-panel-example :deep(.bp-metric-panel dl div) { display: flex; align-items: center; justify-content: space-between; }
.basic-panel-example :deep(.bp-metric-panel dt) { color: #8fb7be; font-size: 10px; }
.basic-panel-example :deep(.bp-metric-panel dd) { margin: 0; color: #d9f7f9; font: 11px/1.3 monospace; }
.basic-panel-example :deep(.bp-metric-panel b) { color: #fff26c; font-size: 14px; }
.basic-panel-example :deep(.bp-metric-panel button) { min-height: 23px; padding: 0 7px; border: 1px solid #3ce29d; border-radius: 2px; color: #b9ffdf; background: rgb(18 116 75 / 58%); cursor: pointer; font-size: 10px; }
.basic-panel-example :deep(.bp-grid-label) { display: grid; width: 28px; height: 24px; place-items: center; border: 1px solid rgb(80 223 230 / 72%); color: #e3fdff; background: rgb(4 63 75 / 85%); box-shadow: 0 3px 9px rgb(0 0 0 / 30%); font: 10px/1 monospace; }
@keyframes bp-pulse { 0%, 100% { box-shadow: 0 0 0 4px rgb(240 60 82 / 28%), 0 0 14px #f03c52; } 50% { box-shadow: 0 0 0 10px rgb(240 60 82 / 4%), 0 0 22px #f03c52; } }
@media (max-width: 680px) { .basic-panel-toolbar { top: 10px; right: 10px; left: 10px; width: auto; } }
</style>
