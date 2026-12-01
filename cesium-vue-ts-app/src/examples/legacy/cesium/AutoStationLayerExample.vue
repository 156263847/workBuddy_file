<script setup lang="ts">
import { AutoStationLayer, WmcsViewer, type AutoStationApiResponse, type AutoStationLegend } from '@wmcs/cesium';
import { Cartesian3, HeadingPitchRoll, Math as CesiumMath } from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import stationResponseRaw from '@/assets/data/json/rainfall-stations.json?raw';

const mapElement = ref<HTMLElement>();
const panelOpen = ref(true);
const visible = ref(true);
const switchDistance = ref(25_000);
const nameDistance = ref(90_000);
const maxDistance = ref(540_000);
const valueField = ref('PRE_1h');
const minValue = ref(0);
const styleOpen = ref(false);
const pillFontSize = ref(13);
const pillColorAuto = ref(true);
const pillColor = ref('#111827');
const pillColorOpacity = ref(1);
const farNameFontSize = ref(12);
const farNameColor = ref('#ffffff');
const farNameColorOpacity = ref(1);
const farNameOutlineColor = ref('#1f2937');
const farNameOutlineOpacity = ref(1);
const farNameOutlineWidth = ref(2);
const nearValueFontSize = ref(14);
const nearValueColor = ref('#ffffff');
const nearValueColorOpacity = ref(1);
const nearValueOutlineColor = ref('#1f2937');
const nearValueOutlineOpacity = ref(1);
const nearValueOutlineWidth = ref(2);
const nearNameFontSize = ref(12);
const nearNameColor = ref('#ffffff');
const nearNameColorOpacity = ref(1);
const nearNameOutlineColor = ref('#1f2937');
const nearNameOutlineOpacity = ref(1);
const nearNameOutlineWidth = ref(2);
const status = ref('正在加载自动站数据');

const legend: AutoStationLegend = {
  value: [1, 10, 25, 50, 100],
  colors: ['#b6f7a5', '#6bd76a', '#39ba39', '#64b6ff', '#0000fe']
};

let map: WmcsViewer | undefined;
let layer: AutoStationLayer | undefined;

const farView = {
  destination: Cartesian3.fromDegrees(116.4, 40.05, 260_000),
  orientation: new HeadingPitchRoll(0, -CesiumMath.toRadians(82), 0)
};
const nearView = {
  destination: Cartesian3.fromDegrees(116.4, 39.95, 9_000),
  orientation: new HeadingPitchRoll(0, -CesiumMath.toRadians(78), 0)
};

/** 直接调用本地 JSON（src/assets/data/json/rainfall-stations.json），数值过滤参数由外部传入。 */
function loadLocalData(): void {
  if (!layer) return;
  try {
    const payload = JSON.parse(stationResponseRaw) as AutoStationApiResponse;

    layer.setData(payload, { valueField: valueField.value, minValue: minValue.value });
    status.value = `${layer.pointCount} 个有效自动站`;
  } catch (error) {
    status.value = `解析本地数据失败：${error instanceof Error ? error.message : String(error)}`;
  }
}

const legendLabels = computed(() => {
  const values = legend.value;
  return [
    `< ${values[0]}`,
    ...values.slice(1, -1).map((v, i) => `${values[i]} ~ ${v}`),
    `≥ ${values[values.length - 2]}`
  ];
});

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  map.viewer.camera.setView(farView);

  layer = map.createAutoStationLayer();
  loadLocalData();
});

function applyVisibility(): void {
  layer?.setVisible(visible.value);
}

function updateSwitchDistance(): void {
  layer?.setSwitchDistance(switchDistance.value);
}

function updateNameDistance(): void {
  layer?.setNameDistance(nameDistance.value);
}

function updateMaxDistance(): void {
  layer?.setMaxDistance(maxDistance.value);
}

function applyStyle(): void {
  layer?.setStyle({
    pillText: { fontSize: pillFontSize.value, color: pillColorAuto.value ? undefined : pillColor.value, colorOpacity: pillColorOpacity.value },
    farName: {
      fontSize: farNameFontSize.value,
      color: farNameColor.value,
      colorOpacity: farNameColorOpacity.value,
      outlineColor: farNameOutlineColor.value,
      outlineOpacity: farNameOutlineOpacity.value,
      outlineWidth: farNameOutlineWidth.value
    },
    nearValue: {
      fontSize: nearValueFontSize.value,
      color: nearValueColor.value,
      colorOpacity: nearValueColorOpacity.value,
      outlineColor: nearValueOutlineColor.value,
      outlineOpacity: nearValueOutlineOpacity.value,
      outlineWidth: nearValueOutlineWidth.value
    },
    nearName: {
      fontSize: nearNameFontSize.value,
      color: nearNameColor.value,
      colorOpacity: nearNameColorOpacity.value,
      outlineColor: nearNameOutlineColor.value,
      outlineOpacity: nearNameOutlineOpacity.value,
      outlineWidth: nearNameOutlineWidth.value
    }
  });
}

function flyTo(view: { destination: Cartesian3; orientation: HeadingPitchRoll }): void {
  map?.viewer.camera.flyTo({ destination: view.destination, orientation: view.orientation, duration: 1.8 });
}

onBeforeUnmount(() => {
  layer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="station-example">
    <div ref="mapElement" class="station-example__map" />

    <button v-if="!panelOpen" type="button" class="station-panel-toggle" aria-label="展开参数设置"
      @click="panelOpen = true">参数</button>

    <div v-else class="station-panel" aria-label="自动站图层参数设置">
      <div class="station-panel__head">
        <span>参数设置</span>
        <button type="button" aria-label="收起参数设置" @click="panelOpen = false">收起</button>
      </div>

      <div class="station-panel__body">
        <div class="row">
          <button type="button" @click="flyTo(farView)">远景视角</button>
          <button type="button" @click="flyTo(nearView)">近景视角</button>
        </div>

        <label class="toggle"><input v-model="visible" type="checkbox"
            @change="applyVisibility" /><span>显示图层</span></label>

        <label><span>点样式距离 {{ Math.round(switchDistance / 1000) }} km</span><input v-model.number="switchDistance"
            type="range" min="5000" max="180000" step="5000" @input="updateSwitchDistance" /></label>
        <label><span>站名显示距离 {{ Math.round(nameDistance / 1000) }} km</span><input v-model.number="nameDistance"
            type="range" min="30000" max="400000" step="10000" @input="updateNameDistance" /></label>
        <label><span>全部隐藏距离 {{ Math.round(maxDistance / 1000) }} km</span><input v-model.number="maxDistance"
            type="range" min="120000" max="800000" step="10000" @input="updateMaxDistance" /></label>

        <section class="style-card">
          <h4>数据过滤</h4>
          <div class="style-row"><span>数值字段</span><select v-model="valueField" @change="loadLocalData">
              <option value="PRE_1h">PRE_1h</option>
              <option value="PRE_3h">PRE_3h</option>
              <option value="PRE_6h">PRE_6h</option>
              <option value="PRE_12h">PRE_12h</option>
              <option value="PRE_24h">PRE_24h</option>
            </select></div>
          <div class="style-row"><span>过滤最小值</span><input v-model.number="minValue" type="number" step="0.1"
              @change="loadLocalData" /></div>
        </section>

        <button type="button" class="style-toggle" @click="styleOpen = !styleOpen">字体样式设置</button>

        <div v-if="styleOpen" class="style">
          <section class="style-card">
            <h4>圆角标签</h4>
            <div class="style-row"><span>字号</span><input v-model.number="pillFontSize" type="number" min="8" max="30"
                @change="applyStyle" /></div>
            <div class="style-row"><span>颜色</span><span class="controls"><input v-model="pillColor" type="color"
                  @change="applyStyle" /><label class="mini"><input v-model="pillColorAuto" type="checkbox"
                    @change="applyStyle" />自动</label></span></div>
            <div class="style-row"><span>透明度</span><input v-model.number="pillColorOpacity" class="alpha" type="range"
                min="0" max="1" step="0.05" @input="applyStyle" /><em class="value">{{ Math.round(pillColorOpacity *
                  100) }}%</em></div>
          </section>

          <section class="style-card">
            <h4>站名</h4>
            <div class="style-row"><span>字号</span><input v-model.number="farNameFontSize" type="number" min="8" max="30"
                @change="applyStyle" /></div>
            <div class="style-row"><span>填充</span><input v-model="farNameColor" type="color" @change="applyStyle" />
            </div>
            <div class="style-row"><span>填充透明度</span><input v-model.number="farNameColorOpacity" class="alpha"
                type="range" min="0" max="1" step="0.05" @input="applyStyle" /><em class="value">{{
                  Math.round(farNameColorOpacity * 100) }}%</em></div>
            <div class="style-row"><span>边框色</span><input v-model="farNameOutlineColor" type="color"
                @change="applyStyle" /></div>
            <div class="style-row"><span>边框大小</span><input v-model.number="farNameOutlineWidth" type="number" min="0"
                max="10" @change="applyStyle" /></div>
            <div class="style-row"><span>边框透明度</span><input v-model.number="farNameOutlineOpacity" class="alpha"
                type="range" min="0" max="1" step="0.05" @input="applyStyle" /><em class="value">{{
                  Math.round(farNameOutlineOpacity * 100) }}%</em></div>
          </section>

          <section class="style-card">
            <h4>近景值</h4>
            <div class="style-row"><span>字号</span><input v-model.number="nearValueFontSize" type="number" min="8"
                max="30" @change="applyStyle" /></div>
            <div class="style-row"><span>填充</span><input v-model="nearValueColor" type="color" @change="applyStyle" />
            </div>
            <div class="style-row"><span>填充透明度</span><input v-model.number="nearValueColorOpacity" class="alpha"
                type="range" min="0" max="1" step="0.05" @input="applyStyle" /><em class="value">{{
                  Math.round(nearValueColorOpacity * 100) }}%</em></div>
            <div class="style-row"><span>边框色</span><input v-model="nearValueOutlineColor" type="color"
                @change="applyStyle" /></div>
            <div class="style-row"><span>边框大小</span><input v-model.number="nearValueOutlineWidth" type="number" min="0"
                max="10" @change="applyStyle" /></div>
            <div class="style-row"><span>边框透明度</span><input v-model.number="nearValueOutlineOpacity" class="alpha"
                type="range" min="0" max="1" step="0.05" @input="applyStyle" /><em class="value">{{
                  Math.round(nearValueOutlineOpacity * 100) }}%</em></div>
          </section>

          <section class="style-card">
            <h4>近景站名</h4>
            <div class="style-row"><span>字号</span><input v-model.number="nearNameFontSize" type="number" min="8"
                max="30" @change="applyStyle" /></div>
            <div class="style-row"><span>填充</span><input v-model="nearNameColor" type="color" @change="applyStyle" />
            </div>
            <div class="style-row"><span>填充透明度</span><input v-model.number="nearNameColorOpacity" class="alpha"
                type="range" min="0" max="1" step="0.05" @input="applyStyle" /><em class="value">{{
                  Math.round(nearNameColorOpacity * 100) }}%</em></div>
            <div class="style-row"><span>边框色</span><input v-model="nearNameOutlineColor" type="color"
                @change="applyStyle" /></div>
            <div class="style-row"><span>边框大小</span><input v-model.number="nearNameOutlineWidth" type="number" min="0"
                max="10" @change="applyStyle" /></div>
            <div class="style-row"><span>边框透明度</span><input v-model.number="nearNameOutlineOpacity" class="alpha"
                type="range" min="0" max="1" step="0.05" @input="applyStyle" /><em class="value">{{
                  Math.round(nearNameOutlineOpacity * 100) }}%</em></div>
          </section>
        </div>

        <div class="legend">
          <span v-for="(color, index) in legend.colors" :key="color" class="legend-item">
            <i :style="{ backgroundColor: color }" />
            <em>{{ legendLabels[index] }}</em>
          </span>
        </div>

        <output>{{ status }}</output>
      </div>
    </div>
  </div>
</template>

<style scoped>
.station-example,
.station-example__map {
  width: 100%;
  height: 100%;
}

.station-example {
  position: relative;
  overflow: hidden;
  background: #d9edf0;
}

.station-panel-toggle {
  position: absolute;
  z-index: 2;
  top: 12px;
  left: 12px;
  padding: 5px 10px;
  border: 1px solid #b9cdd8;
  border-radius: 4px;
  color: #35616b;
  background: rgb(255 255 255 / 92%);
  box-shadow: 0 3px 10px rgb(0 0 0 / 14%);
  font-size: 12px;
  cursor: pointer;
}

.station-panel {
  position: absolute;
  z-index: 2;
  top: 12px;
  left: 12px;
  width: 252px;
  border: 1px solid rgb(255 255 255 / 35%);
  border-radius: 6px;
  color: #17333a;
  background: rgb(255 255 255 / 92%);
  box-shadow: 0 5px 18px rgb(0 0 0 / 16%);
  backdrop-filter: blur(7px);
  font-size: 11px;
}

.station-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 8px;
  border-bottom: 1px solid rgb(0 0 0 / 8%);
  font-weight: 600;
}

.station-panel__head button {
  padding: 2px 7px;
  border: 1px solid #b9cdd8;
  border-radius: 3px;
  color: #35616b;
  background: #fff;
  font-size: 11px;
  cursor: pointer;
}

.station-panel__head button:hover {
  border-color: #0c83a8;
  color: #0c83a8;
}

.station-panel__body {
  display: grid;
  gap: 5px;
  padding: 6px 8px 8px;
}

.row {
  display: flex;
  gap: 4px;
}

.row button {
  flex: 1;
  padding: 3px 0;
  border: 1px solid #b9cdd8;
  border-radius: 4px;
  color: #35616b;
  background: #fff;
  cursor: pointer;
}

.row button:hover {
  border-color: #0c83a8;
  color: #0c83a8;
}

.station-panel label {
  display: grid;
  gap: 3px;
}

.station-panel label>span {
  color: #35616b;
}

.station-panel .toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-direction: row;
}

.station-panel input[type='range'] {
  width: 100%;
  accent-color: #0c83a8;
}

.style-toggle {
  padding: 2px 0;
  border: 1px solid #b9cdd8;
  border-radius: 4px;
  color: #35616b;
  background: #fff;
  font-size: 11px;
  cursor: pointer;
}

.style-toggle:hover {
  border-color: #0c83a8;
  color: #0c83a8;
}

.style {
  display: grid;
  gap: 6px;
  max-height: 240px;
  overflow-y: auto;
  padding: 6px;
  border: 1px solid rgb(0 0 0 / 12%);
  border-radius: 5px;
  background: rgb(255 255 255 / 55%);
  scrollbar-width: thin;
  scrollbar-color: #cbd5e1 transparent;
}

.style::-webkit-scrollbar {
  width: 6px;
}

.style::-webkit-scrollbar-track {
  background: transparent;
}

.style::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: #cbd5e1;
}

.style::-webkit-scrollbar-thumb:hover {
  background: #94a3b8;
}

.style-card {
  display: grid;
  gap: 3px;
  padding: 5px 6px;
  border: 1px solid rgb(0 0 0 / 10%);
  border-radius: 5px;
  background: rgb(255 255 255 / 65%);
}

.style-card h4 {
  margin: 0 0 2px;
  font-size: 11px;
  font-weight: 600;
  color: #000;
  border-bottom: 1px solid rgb(0 0 0 / 8%);
  padding-bottom: 3px;
  white-space: nowrap;
}

.style-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
}

.style-row>span {
  flex: none;
  width: 58px;
  color: #35616b;
  white-space: nowrap;
}

.style-row input[type='number'] {
  width: 52px;
  padding: 2px 4px;
  border: 1px solid #b9cdd8;
  border-radius: 3px;
  color: #17333a;
  background: #fff;
}

.style-row select {
  width: 96px;
  padding: 2px 4px;
  border: 1px solid #b9cdd8;
  border-radius: 3px;
  color: #17333a;
  background: #fff;
}

.style-row .color {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.style-row .controls {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.style-row .mini {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 10px;
  color: #35616b;
}

.style-row input[type='range'] {
  flex: 1;
  min-width: 0;
}

.style-row .value {
  flex: none;
  min-width: 32px;
  margin-left: 6px;
  font-style: normal;
  font-size: 10px;
  color: #35616b;
  text-align: right;
  white-space: nowrap;
}

.style-row input[type='color'] {
  width: 26px;
  height: 20px;
  padding: 0;
  border: 1px solid #b9cdd8;
  border-radius: 3px;
  background: #fff;
}

.legend {
  display: grid;
  gap: 3px;
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.legend-item i {
  width: 14px;
  height: 10px;
  border: 1px solid rgb(0 0 0 / 30%);
  border-radius: 2px;
}

.legend-item em {
  font-style: normal;
  color: #35616b;
}

.station-panel output {
  color: #35616b;
  white-space: normal;
  line-height: 1.4;
}
</style>
