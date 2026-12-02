<script setup lang="ts">
import { CloudLayer, WmcsViewer } from '@wmcs/cesium';
import { Cartesian3, HeadingPitchRoll, Math as CesiumMath } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const visible = ref(true);
const cloudBottom = ref(1500);
const cloudTop = ref(6000);
const coverage = ref(0.5);
const density = ref(1);
const detail = ref(40);
const windEast = ref(0);
const windNorth = ref(0);
const opacity = ref(1);
const seed = ref(1);
const color = ref('#ffffff');

interface CloudPreset {
  name: string;
  coverage: number;
  density: number;
}

// 云量等级预设：多云与图层默认参数一致，恢复默认即回到多云。
const CLOUD_PRESETS: CloudPreset[] = [
  { name: '少云', coverage: 0.28, density: 0.8 },
  { name: '多云', coverage: 0.5, density: 1 },
  { name: '阴天', coverage: 0.78, density: 1.25 }
];
const activePreset = ref('多云');

let map: WmcsViewer | undefined;
let layer: CloudLayer | undefined;

// 地面视角：站在云底下方抬头看天空云层。
const groundView = {
  destination: Cartesian3.fromDegrees(116.39, 39.9, 600),
  orientation: new HeadingPitchRoll(0, CesiumMath.toRadians(20), 0)
};

// 云海视角：贴近云层平视，看云体的纵深层次。
const cloudSeaView = {
  destination: Cartesian3.fromDegrees(116.39, 39.78, 3200),
  orientation: new HeadingPitchRoll(0, CesiumMath.toRadians(-6), 0)
};

// 俯视视角：从高空俯瞰云顶，看云层分布。
const overviewView = {
  destination: Cartesian3.fromDegrees(116.39, 39.9, 12000),
  orientation: new HeadingPitchRoll(0, -CesiumMath.toRadians(72), 0)
};

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });

  // 蓝天氛围：轻微提亮天空，让云层更通透。
  const atmosphere = map.viewer.scene.skyAtmosphere!;
  atmosphere.hueShift = -0.04;
  atmosphere.saturationShift = 0.05;
  atmosphere.brightnessShift = 0.06;
  map.viewer.scene.fog.enabled = false;

  map.viewer.camera.setView(groundView);

  layer = map.createCloudLayer({
    cloudBottom: cloudBottom.value,
    cloudTop: cloudTop.value,
    coverage: coverage.value,
    density: density.value,
    detail: detail.value,
    wind: { east: windEast.value, north: windNorth.value },
    opacity: opacity.value,
    seed: seed.value,
    color: color.value
  });
});

function applyVisibility(): void {
  layer?.setVisible(visible.value);
}

function updateCloudBottom(): void {
  layer?.setCloudBottom(cloudBottom.value);
}

function updateCloudTop(): void {
  layer?.setCloudTop(cloudTop.value);
}

function updateCoverage(): void {
  activePreset.value = '';
  layer?.setCoverage(coverage.value);
}

function updateDensity(): void {
  activePreset.value = '';
  layer?.setDensity(density.value);
}

function updateDetail(): void {
  layer?.setDetail(detail.value);
}

function updateWind(): void {
  layer?.setWind(windEast.value, windNorth.value);
}

function updateOpacity(): void {
  layer?.setOpacity(opacity.value);
}

function updateColor(): void {
  layer?.setColor(color.value);
}

function applySeed(): void {
  layer?.setSeed(seed.value);
}

function applyPreset(preset: CloudPreset): void {
  activePreset.value = preset.name;
  coverage.value = preset.coverage;
  density.value = preset.density;
  layer?.setCoverage(coverage.value);
  layer?.setDensity(density.value);
}

function reset(): void {
  layer?.reset();
  const state = layer?.options;
  if (state) {
    cloudBottom.value = state.cloudBottom;
    cloudTop.value = state.cloudTop;
    coverage.value = state.coverage;
    density.value = state.density;
    detail.value = state.detail;
    windEast.value = state.windEast;
    windNorth.value = state.windNorth;
    opacity.value = state.opacity;
    seed.value = state.seed;
  }
  activePreset.value = '多云';
}

function flyTo(view: { destination: Cartesian3; orientation: HeadingPitchRoll }): void {
  map?.viewer.camera.flyTo({ destination: view.destination, orientation: view.orientation, duration: 2 });
}

onBeforeUnmount(() => {
  layer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="cloud-layer-example">
    <div ref="mapElement" class="cloud-layer-example__map" />

    <div class="cloud-layer-toolbar" aria-label="天气云层控制">
      <div class="cloud-layer-toolbar__views" role="group" aria-label="相机视角">
        <button type="button" @click="flyTo(groundView)">地面视角</button>
        <button type="button" @click="flyTo(cloudSeaView)">云海视角</button>
        <button type="button" @click="flyTo(overviewView)">俯视视角</button>
        <button type="button" @click="reset()">恢复默认</button>
      </div>

      <div class="levels" role="group" aria-label="云量等级">
        <button
          v-for="preset in CLOUD_PRESETS"
          :key="preset.name"
          type="button"
          :class="{ active: activePreset === preset.name }"
          @click="applyPreset(preset)"
        >{{ preset.name }}</button>
      </div>

      <div class="row">
        <label class="toggle"><span>显示</span><input v-model="visible" type="checkbox" @change="applyVisibility" /></label>
        <label class="color"><span>云色</span><input v-model="color" type="color" @change="updateColor" /></label>
      </div>

      <details class="group" aria-label="云层参数">
        <summary>云层参数</summary>
        <div class="group__body">
          <label><span>云底高度 {{ Math.round(cloudBottom) }} m</span><input v-model.number="cloudBottom" type="range" min="200" max="8000" step="100" @input="updateCloudBottom" /></label>
          <label><span>云顶高度 {{ Math.round(cloudTop) }} m</span><input v-model.number="cloudTop" type="range" min="1000" max="20000" step="100" @input="updateCloudTop" /></label>
          <label><span>覆盖率 {{ coverage.toFixed(2) }}</span><input v-model.number="coverage" type="range" min="0" max="1" step="0.01" @input="updateCoverage" /></label>
          <label><span>密度 {{ density.toFixed(2) }}</span><input v-model.number="density" type="range" min="0" max="3" step="0.05" @input="updateDensity" /></label>
          <label><span>采样数 {{ Math.round(detail) }}</span><input v-model.number="detail" type="range" min="8" max="64" step="1" @input="updateDetail" /></label>
          <label><span>东飘移 {{ Math.round(windEast) }} m/s</span><input v-model.number="windEast" type="range" min="-300" max="300" step="5" @input="updateWind" /></label>
          <label><span>北飘移 {{ Math.round(windNorth) }} m/s</span><input v-model.number="windNorth" type="range" min="-300" max="300" step="5" @input="updateWind" /></label>
          <label><span>不透明度 {{ opacity.toFixed(2) }}</span><input v-model.number="opacity" type="range" min="0" max="1" step="0.05" @input="updateOpacity" /></label>
          <label class="seed"><span>随机种子</span><input v-model.number="seed" type="number" min="0" step="1" @change="applySeed" /></label>
        </div>
      </details>
    </div>
  </div>
</template>

<style scoped>
.cloud-layer-example,
.cloud-layer-example__map {
  width: 100%;
  height: 100%;
}
.cloud-layer-example {
  position: relative;
  overflow: hidden;
  background: #000;
}
.cloud-layer-toolbar {
  position: absolute;
  z-index: 2;
  top: 12px;
  left: 12px;
  bottom: 12px;
  width: 248px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 8px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 10px;
  color: #e7edf5;
  background: rgba(10, 18, 30, 0.78);
  font-size: 12px;
  backdrop-filter: blur(6px);
  overflow-y: auto;
}
.cloud-layer-toolbar__views,
.levels {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.cloud-layer-toolbar button {
  flex: 1 1 auto;
  min-width: 56px;
  padding: 5px 8px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 6px;
  color: #dce5f0;
  background: rgba(255, 255, 255, 0.06);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
}
.cloud-layer-toolbar button:hover {
  background: rgba(255, 255, 255, 0.14);
}
.cloud-layer-toolbar button.active {
  border-color: #4f8cff;
  color: #fff;
  background: rgba(79, 140, 255, 0.4);
}
.row {
  display: flex;
  align-items: center;
  gap: 14px;
}
.group {
  border-top: 1px solid rgba(255, 255, 255, 0.14);
}
.group summary {
  padding: 7px 2px 3px;
  color: #aebfd4;
  font-size: 11px;
  cursor: pointer;
  user-select: none;
}
.group__body {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 4px 2px 6px;
}
.group__body label {
  display: grid;
  grid-template-columns: 118px 1fr;
  align-items: center;
  gap: 8px;
  min-height: 22px;
}
.group__body label.seed {
  grid-template-columns: 118px 74px;
}
.group__body input[type='range'] {
  width: 100%;
  accent-color: #4f8cff;
}
.group__body input[type='number'] {
  width: 100%;
  padding: 3px 6px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 5px;
  color: #e7edf5;
  background: rgba(255, 255, 255, 0.08);
}
.toggle,
.color {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.toggle input,
.color input {
  cursor: pointer;
}
.color input[type='color'] {
  width: 26px;
  height: 20px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: 4px;
  background: transparent;
}
</style>
