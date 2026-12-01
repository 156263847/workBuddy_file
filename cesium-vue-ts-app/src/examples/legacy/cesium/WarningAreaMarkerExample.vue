<script setup lang="ts">
import { WarningAreaLayer, WmcsViewer, type WarningAreaFeatureCollection } from '@wmcs/cesium';
import { Rectangle } from 'cesium';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

const mapElement = ref<HTMLElement>();
const fillColor = ref('#ef476f');
const borderColor = ref('#ffb3c1');
const borderStyle = ref<'solid' | 'dashed'>('solid');
const borderDashLength = ref(24);
const fillOpacity = ref(0.28);
const areaTextColor = ref('#ffffff');
const areaTextBackgroundColor = ref('#8f1722');
const areaTextBackgroundVisible = ref(true);
const areasVisible = ref(true);
const areaTextVisible = ref(true);
const areaCount = ref(0);

let map: WmcsViewer | undefined;
let warningLayer: WarningAreaLayer | undefined;

const areaData: WarningAreaFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'northern-warning',
      properties: { text: '强对流预警' },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [114.9, 40.05], [116.0, 40.55], [117.25, 40.35],
          [117.85, 39.65], [116.35, 39.45], [114.9, 40.05],
        ]],
      },
    },
    {
      type: 'Feature',
      id: 'eastern-warning',
      properties: { text: '雷暴大风', fillColor: '#f77f00', borderColor: '#ffca7a', borderStyle: 'dashed' },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [116.7, 39.45], [117.55, 39.55], [118.05, 38.75],
          [117.1, 38.8], [116.7, 39.45],
        ]],
      },
    },
  ],
};

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  warningLayer = new WarningAreaLayer(map.viewer, {
    fillColor: fillColor.value,
    fillOpacity: fillOpacity.value,
    borderColor: borderColor.value,
    borderStyle: borderStyle.value,
    borderDashLength: borderDashLength.value,
    borderWidth: 2,
    textColor: areaTextColor.value,
    textShowBackground: areaTextBackgroundVisible.value,
    textBackgroundColor: areaTextBackgroundColor.value,
    geoJSON: areaData,
  });
  areaCount.value = warningLayer.areaCount;
  map.viewer.camera.flyTo({ destination: Rectangle.fromDegrees(114.3, 38.35, 118.6, 41.0), duration: 0.8 });
});

watch(
  [fillColor, borderColor, fillOpacity, borderStyle, borderDashLength, areaTextColor, areaTextBackgroundColor, areaTextBackgroundVisible],
  () => warningLayer?.setStyle({
    fillColor: fillColor.value,
    borderColor: borderColor.value,
    fillOpacity: fillOpacity.value,
    borderStyle: borderStyle.value,
    borderDashLength: borderDashLength.value,
    textColor: areaTextColor.value,
    textShowBackground: areaTextBackgroundVisible.value,
    textBackgroundColor: areaTextBackgroundColor.value,
  })
);
watch(areasVisible, (value) => warningLayer?.setShow(value));
watch(areaTextVisible, (value) => warningLayer?.setTextShow(value));

onBeforeUnmount(() => {
  warningLayer?.destroy();
  warningLayer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="warning-area-example">
    <div ref="mapElement" class="warning-area-example__map" />
    <div class="warning-area-toolbar" aria-label="预警区域控制">
      <div class="warning-area-toolbar__title">预警区域</div>
      <label class="warning-area-control warning-area-control--color">
        <span>预警面颜色</span>
        <input v-model="fillColor" type="color" aria-label="预警面颜色">
      </label>
      <label class="warning-area-control warning-area-control--color">
        <span>边框颜色</span>
        <input v-model="borderColor" type="color" aria-label="预警面边框颜色">
      </label>
      <label class="warning-area-control">
        <span>边框线型</span>
        <select v-model="borderStyle" aria-label="预警面边框线型">
          <option value="solid">实线</option>
          <option value="dashed">虚线</option>
        </select>
      </label>
      <label class="warning-area-control">
        <span>虚线密度 {{ borderDashLength }}</span>
        <input v-model.number="borderDashLength" type="range" min="4" max="48" step="2">
      </label>
      <label class="warning-area-control">
        <span>面透明度 {{ fillOpacity.toFixed(2) }}</span>
        <input v-model.number="fillOpacity" type="range" min="0.05" max="0.8" step="0.05">
      </label>
      <label class="warning-area-control warning-area-control--toggle">
        <span>显示预警面</span>
        <input v-model="areasVisible" type="checkbox" role="switch" aria-label="显示预警面">
      </label>
      <label class="warning-area-control warning-area-control--toggle">
        <span>显示中心文字</span>
        <input v-model="areaTextVisible" type="checkbox" role="switch" aria-label="显示预警面中心文字">
      </label>
      <label class="warning-area-control warning-area-control--color">
        <span>中心文字颜色</span>
        <input v-model="areaTextColor" type="color" aria-label="预警面中心文字颜色">
      </label>
      <label class="warning-area-control warning-area-control--toggle">
        <span>显示文字背景</span>
        <input v-model="areaTextBackgroundVisible" type="checkbox" role="switch" aria-label="显示预警面中心文字背景">
      </label>
      <label class="warning-area-control warning-area-control--color" :class="{ 'is-disabled': !areaTextBackgroundVisible }">
        <span>文字背景颜色</span>
        <input
          v-model="areaTextBackgroundColor"
          type="color"
          aria-label="预警面中心文字背景颜色"
          :disabled="!areaTextBackgroundVisible"
        >
      </label>
      <div class="warning-area-toolbar__stats">
        <span>预警面 <strong>{{ areaCount }}</strong></span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.warning-area-example,
.warning-area-example__map {
  width: 100%;
}

.warning-area-example {
  position: relative;
  height: 100%;
  overflow: hidden;
  background: #101820;
}

.warning-area-example__map { height: 100%; }

.warning-area-toolbar {
  position: absolute;
  z-index: 2;
  top: 12px;
  left: 12px;
  display: grid;
  gap: 9px;
  width: 220px;
  padding: 12px;
  border: 1px solid rgb(255 255 255 / 18%);
  border-radius: 6px;
  background: rgb(12 19 24 / 88%);
  box-shadow: 0 4px 16px rgb(0 0 0 / 35%);
  color: #d7e6ef;
  font-size: 12px;
}

.warning-area-toolbar__title {
  padding-bottom: 3px;
  border-bottom: 1px solid rgb(255 255 255 / 12%);
  color: #ffffff;
  font-size: 13px;
  font-weight: 600;
}

.warning-area-control { display: flex; align-items: center; gap: 8px; }
.warning-area-control > span { flex: 1; color: #9fb8c6; }
.warning-area-control input[type='range'],
.warning-area-control--toggle input { accent-color: #4dd0ff; }
.warning-area-control--color input[type='color'] { width: 28px; height: 22px; padding: 0; border: none; background: none; }
.warning-area-control.is-disabled { opacity: 0.48; }
.warning-area-control select { min-width: 72px; border: 1px solid rgb(255 255 255 / 18%); border-radius: 3px; background: #1c2a33; color: #d7e6ef; }

.warning-area-toolbar__stats {
  display: flex;
  justify-content: space-between;
  padding-top: 6px;
  border-top: 1px solid rgb(255 255 255 / 12%);
  color: #9fb8c6;
}

.warning-area-toolbar__stats strong { color: #67d5ff; font-family: Consolas, Menlo, monospace; }
</style>
