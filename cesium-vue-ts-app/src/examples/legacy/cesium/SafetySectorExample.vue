<script setup lang="ts">
import { SafetySectorLayer, WmcsViewer } from '@wmcs/cesium';
import {
  Cartesian2,
  Cartesian3,
  Color,
  Entity,
  LabelStyle,
  VerticalOrigin,
} from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  safetySectorDemoPoints,
  type SafetySectorEquipmentType,
} from './safetySectorDemoData';

const mapElement = ref<HTMLElement>();
const selectedPointId = ref(safetySectorDemoPoints[0]!.id);
const activeEquipment = ref<SafetySectorEquipmentType>('火箭');
const sectorVisible = ref(true);
const sectorOpacity = ref(0.55);

const currentPoint = computed(() => (
  safetySectorDemoPoints.find((point) => point.id === selectedPointId.value)
  ?? safetySectorDemoPoints[0]!
));
const currentEquipmentData = computed(() => currentPoint.value.equipment[activeEquipment.value]);

let map: WmcsViewer | undefined;
let sectorLayer: SafetySectorLayer | undefined;
let pointEntity: Entity | undefined;

function addPointMarker(): void {
  if (!map) return;
  if (pointEntity) map.viewer.entities.remove(pointEntity);
  const point = currentPoint.value;
  pointEntity = map.viewer.entities.add({
    id: `safety-sector-point-${point.id}`,
    position: Cartesian3.fromDegrees(point.longitude, point.latitude, point.altitude + 4),
    point: {
      pixelSize: 12,
      color: Color.fromCssColorString('#ffd166'),
      outlineColor: Color.WHITE,
      outlineWidth: 2,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
    label: {
      text: point.name,
      font: '600 15px Microsoft YaHei, sans-serif',
      fillColor: Color.WHITE,
      outlineColor: Color.fromCssColorString('#10242f'),
      outlineWidth: 4,
      style: LabelStyle.FILL_AND_OUTLINE,
      verticalOrigin: VerticalOrigin.BOTTOM,
      pixelOffset: new Cartesian2(0, -15),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
  });
}

function renderSafetySector(flyTo = false): void {
  if (!sectorLayer) return;
  const point = currentPoint.value;
  const equipment = currentEquipmentData.value;
  sectorLayer.setData({
    center: point,
    equipmentType: activeEquipment.value,
    sectors: equipment.sectors,
    rocketTrace: activeEquipment.value === '火箭' ? equipment.trace : undefined,
    cannonTrace: activeEquipment.value === '高炮' ? equipment.trace : undefined,
  });
  sectorLayer.setStyle({ sectorOpacity: sectorOpacity.value });
  sectorLayer.setShow(sectorVisible.value);
  addPointMarker();
  if (flyTo) flyToCurrentPoint();
}

function flyToCurrentPoint(): void {
  const point = currentPoint.value;
  map?.viewer.camera.flyTo({
    destination: Cartesian3.fromDegrees(point.longitude, point.latitude, 42_000),
    duration: 0.8,
  });
}

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  map.viewer.scene.globe.baseColor = Color.fromCssColorString('#183c4b');
  sectorLayer = new SafetySectorLayer(map.viewer, {
    fallbackRadius: 10_000,
    scaleDistances: [2_000, 5_000, 8_000, 10_000],
    sectorColor: '#20d98b',
    sectorOutlineColor: '#83ffc4',
  });
  renderSafetySector(true);
});

watch([selectedPointId, activeEquipment], () => renderSafetySector(true));
watch(sectorVisible, (value) => sectorLayer?.setShow(value));
watch(sectorOpacity, (value) => sectorLayer?.setStyle({ sectorOpacity: value }));

onBeforeUnmount(() => {
  sectorLayer?.destroy();
  sectorLayer = undefined;
  if (map && pointEntity) map.viewer.entities.remove(pointEntity);
  pointEntity = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="safety-sector-example">
    <div ref="mapElement" class="safety-sector-example__map" />

    <section class="safety-sector-panel" aria-label="作业点射界控制">
      <header class="safety-sector-panel__header">
        <div>
          <strong>作业点射界</strong>
          <span>{{ currentPoint.code }}</span>
        </div>
        <span class="safety-sector-panel__count">{{ currentEquipmentData.sectors.length }}</span>
      </header>

      <label class="safety-sector-field">
        <span>作业点</span>
        <select v-model="selectedPointId" aria-label="选择作业点">
          <option v-for="point in safetySectorDemoPoints" :key="point.id" :value="point.id">
            {{ point.name }}
          </option>
        </select>
      </label>

      <div class="safety-sector-field">
        <span>装备类型</span>
        <div class="safety-sector-segmented" role="group" aria-label="选择装备类型">
          <button
            v-for="equipment in (['火箭', '高炮'] as SafetySectorEquipmentType[])"
            :key="equipment"
            type="button"
            :class="{ 'is-active': activeEquipment === equipment }"
            @click="activeEquipment = equipment"
          >
            {{ equipment }}
          </button>
        </div>
      </div>

      <label class="safety-sector-field safety-sector-field--range">
        <span>区域透明度</span>
        <output>{{ sectorOpacity.toFixed(2) }}</output>
        <input v-model.number="sectorOpacity" type="range" min="0.1" max="0.8" step="0.05">
      </label>

      <div class="safety-sector-actions">
        <label>
          <input v-model="sectorVisible" type="checkbox" role="switch">
          <span>显示射界</span>
        </label>
        <button type="button" title="定位到当前作业点" @click="flyToCurrentPoint">定位</button>
      </div>

      <div class="safety-sector-table" role="table" aria-label="射界参数">
        <div class="safety-sector-table__head" role="row">
          <span role="columnheader">编号</span>
          <span role="columnheader">方位角</span>
          <span role="columnheader">仰角</span>
        </div>
        <div v-for="sector in currentEquipmentData.sectors" :key="String(sector.id)" role="row">
          <strong role="cell">{{ sector.areaCode }}</strong>
          <span role="cell">{{ sector.startAzimuth }}°–{{ sector.endAzimuth }}°</span>
          <span role="cell">{{ sector.minElevation }}°–{{ sector.maxElevation }}°</span>
        </div>
      </div>
    </section>

    <div class="safety-sector-status" role="status">
      <span>{{ currentPoint.name }}</span>
      <b>{{ activeEquipment }}</b>
      <span>海拔 {{ currentPoint.altitude }} m</span>
    </div>
  </div>
</template>

<style scoped>
.safety-sector-example,
.safety-sector-example__map {
  width: 100%;
  height: 100%;
}

.safety-sector-example {
  position: relative;
  overflow: hidden;
  color: #e9f7f9;
  background: #0d2028;
}

.safety-sector-panel {
  position: absolute;
  z-index: 3;
  top: 14px;
  left: 14px;
  display: grid;
  width: min(312px, calc(100% - 28px));
  max-height: calc(100% - 72px);
  padding: 14px;
  gap: 13px;
  overflow: auto;
  border: 1px solid rgb(105 184 194 / 46%);
  border-radius: 6px;
  background: rgb(10 32 40 / 92%);
  box-shadow: 0 12px 28px rgb(0 0 0 / 36%);
  backdrop-filter: blur(8px);
  font-size: 12px;
}

.safety-sector-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 11px;
  border-bottom: 1px solid rgb(128 197 205 / 20%);
}

.safety-sector-panel__header div {
  display: grid;
  gap: 3px;
}

.safety-sector-panel__header strong { font-size: 15px; }
.safety-sector-panel__header span { color: #8cb1b8; font: 11px Consolas, monospace; }

.safety-sector-panel__count {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border: 1px solid rgb(55 221 155 / 48%);
  border-radius: 50%;
  color: #70f0b6 !important;
  background: rgb(23 113 79 / 32%);
  font-weight: 700 !important;
}

.safety-sector-field {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
}

.safety-sector-field > span { color: #9db9be; }

.safety-sector-field select,
.safety-sector-actions button {
  min-height: 31px;
  border: 1px solid #365f69;
  border-radius: 4px;
  color: #e8f7f9;
  background: #153943;
}

.safety-sector-field select { width: 100%; padding: 0 8px; }

.safety-sector-segmented {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  overflow: hidden;
  border: 1px solid #365f69;
  border-radius: 4px;
}

.safety-sector-segmented button {
  min-height: 30px;
  border: 0;
  color: #9db9be;
  background: #122f38;
  cursor: pointer;
}

.safety-sector-segmented button + button { border-left: 1px solid #365f69; }
.safety-sector-segmented button.is-active { color: #071f1a; background: #54dca2; font-weight: 700; }

.safety-sector-field--range {
  grid-template-columns: 72px minmax(0, 1fr) 34px;
}

.safety-sector-field--range input { grid-column: 2; width: 100%; accent-color: #54dca2; }
.safety-sector-field--range output { grid-column: 3; grid-row: 1 / 3; color: #69e4ad; text-align: right; font: 11px Consolas, monospace; }

.safety-sector-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 2px;
}

.safety-sector-actions label { display: flex; align-items: center; gap: 7px; color: #b9cdd1; }
.safety-sector-actions input { accent-color: #54dca2; }
.safety-sector-actions button { min-width: 72px; padding: 0 12px; cursor: pointer; }
.safety-sector-actions button:hover { border-color: #69e4ad; background: #1c4c4c; }

.safety-sector-table {
  min-width: 0;
  border-top: 1px solid rgb(128 197 205 / 20%);
}

.safety-sector-table > div {
  display: grid;
  grid-template-columns: 54px minmax(92px, 1fr) minmax(82px, .9fr);
  gap: 8px;
  min-height: 30px;
  align-items: center;
  border-bottom: 1px solid rgb(128 197 205 / 12%);
  color: #bfd3d7;
  font: 11px Consolas, monospace;
}

.safety-sector-table__head { color: #769ba3 !important; font-family: inherit !important; }
.safety-sector-table strong { color: #73e6b1; font-size: 11px; }

.safety-sector-status {
  position: absolute;
  z-index: 2;
  right: 14px;
  bottom: 14px;
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 32px;
  padding: 0 11px;
  border: 1px solid rgb(105 184 194 / 34%);
  border-radius: 4px;
  color: #a8c3c8;
  background: rgb(10 32 40 / 86%);
  font-size: 11px;
  pointer-events: none;
}

.safety-sector-status b { color: #65e1aa; }

@media (max-width: 640px) {
  .safety-sector-panel { top: 8px; left: 8px; width: min(300px, calc(100% - 16px)); max-height: calc(100% - 56px); }
  .safety-sector-status { right: 8px; bottom: 8px; }
}
</style>
