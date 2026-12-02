<script setup lang="ts">
import { ParticleRainLayer, WmcsViewer, type ParticleRainRegion } from '@wmcs/cesium';
import { Cartesian3, Color, HeadingPitchRoll, Math as CesiumMath, Rectangle as CesiumRectangle, type Entity } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const visible = ref(true);
const regionType = ref<'circle' | 'bbox'>('bbox');
const circleLon = ref(116.39);
const circleLat = ref(39.9);
const circleRadius = ref(3000);
const bboxMinLon = ref(116.2);
const bboxMinLat = ref(39.75);
const bboxMaxLon = ref(116.6);
const bboxMaxLat = ref(40.05);
const height = ref(2000);
const minHeight = ref(0);
const particleCount = ref(30000);
const fallSpeed = ref(1000);
const dropSize = ref(20);
const windEast = ref(0);
const windNorth = ref(0);
const opacity = ref(0.9);
const fadeDistance = ref(50000);
const color = ref('#0062ff');

interface RainLevel {
  name: string;
  particleCount: number;
  fallSpeed: number;
  dropSize: number;
  opacity: number;
  windEast: number;
  windNorth: number;
}

// 雨量等级预设：中雨与图层默认参数一致，恢复默认即回到中雨。
const RAIN_LEVELS: RainLevel[] = [
  { name: '小雨', particleCount: 12000, fallSpeed: 600, dropSize: 10, opacity: 0.5, windEast: 0, windNorth: 0 },
  { name: '中雨', particleCount: 30000, fallSpeed: 1000, dropSize: 20, opacity: 0.9, windEast: 0, windNorth: 0 },
  { name: '大雨', particleCount: 60000, fallSpeed: 1400, dropSize: 28, opacity: 0.95, windEast: 0, windNorth: 0 },
  { name: '暴雨', particleCount: 100000, fallSpeed: 1800, dropSize: 36, opacity: 1, windEast: 0, windNorth: 0 },
  { name: '特大暴雨', particleCount: 160000, fallSpeed: 2200, dropSize: 45, opacity: 1, windEast: 0, windNorth: 0 }
];
const activeLevel = ref('中雨');

let map: WmcsViewer | undefined;
let rain: ParticleRainLayer | undefined;
let regionEntity: Entity | undefined;

// 俯视：从高空斜上方看降雨区域（雨滴呈高低错落的雨柱）
const overviewView = {
  destination: Cartesian3.fromDegrees(116.39, 39.9, 6_000),
  orientation: new HeadingPitchRoll(0, -CesiumMath.toRadians(70), 0)
};

// 观察：从侧面平视雨柱，便于看清雨滴垂直下落
const observeView = {
  destination: Cartesian3.fromDegrees(116.39, 39.965, 1_800),
  orientation: new HeadingPitchRoll(CesiumMath.toRadians(180), -CesiumMath.toRadians(20), 0)
};

function currentRegion(): ParticleRainRegion {
  if (regionType.value === 'circle') {
    return { type: 'circle', lon: circleLon.value, lat: circleLat.value, radius: circleRadius.value };
  }
  return {
    type: 'bbox',
    minLon: bboxMinLon.value,
    minLat: bboxMinLat.value,
    maxLon: bboxMaxLon.value,
    maxLat: bboxMaxLat.value
  };
}

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });

  // 阴天氛围
  const atmosphere = map.viewer.scene.skyAtmosphere!;
  atmosphere.hueShift = -0.05;
  atmosphere.saturationShift = -0.25;
  atmosphere.brightnessShift = -0.2;
  map.viewer.scene.fog.enabled = true;
  map.viewer.scene.fog.density = 0.0006;
  map.viewer.scene.fog.minimumBrightness = 0.35;

  map.viewer.camera.setView(observeView);

  rain = map.createParticleRainLayer({
    region: currentRegion(),
    height: height.value,
    minHeight: minHeight.value,
    particleCount: particleCount.value,
    fallSpeed: fallSpeed.value,
    dropSize: dropSize.value,
    wind: { east: windEast.value, north: windNorth.value },
    opacity: opacity.value,
    fadeDistance: fadeDistance.value,
    color: color.value
  });
  syncRegionEntity();
});

function applyVisibility(): void {
  rain?.setVisible(visible.value);
}

function applyRegion(): void {
  rain?.setRegion(currentRegion());
  syncRegionEntity();
}

function syncRegionEntity(): void {
  if (!map) return;
  if (regionEntity) {
    map.viewer.entities.remove(regionEntity);
    regionEntity = undefined;
  }
  if (regionType.value === 'circle') {
    regionEntity = map.viewer.entities.add({
      position: Cartesian3.fromDegrees(circleLon.value, circleLat.value),
      ellipse: {
        semiMajorAxis: circleRadius.value,
        semiMinorAxis: circleRadius.value,
        material: Color.fromCssColorString('#5f95ff').withAlpha(0.1),
        outline: true,
        outlineColor: Color.fromCssColorString('#5f95ff').withAlpha(0.85)
      }
    });
  } else {
    regionEntity = map.viewer.entities.add({
      rectangle: {
        coordinates: CesiumRectangle.fromDegrees(bboxMinLon.value, bboxMinLat.value, bboxMaxLon.value, bboxMaxLat.value),
        material: Color.fromCssColorString('#5f95ff').withAlpha(0.1),
        outline: true,
        outlineColor: Color.fromCssColorString('#5f95ff').withAlpha(0.85)
      }
    });
  }
}

function updateHeight(): void {
  rain?.setHeight(height.value);
}

function updateMinHeight(): void {
  rain?.setMinHeight(minHeight.value);
}

function updateParticleCount(): void {
  activeLevel.value = '';
  rain?.setParticleCount(particleCount.value);
}

function updateFallSpeed(): void {
  activeLevel.value = '';
  rain?.setFallSpeed(fallSpeed.value);
}

function updateDropSize(): void {
  activeLevel.value = '';
  rain?.setDropSize(dropSize.value);
}

function updateWind(): void {
  activeLevel.value = '';
  rain?.setWind(windEast.value, windNorth.value);
}

function updateOpacity(): void {
  activeLevel.value = '';
  rain?.setOpacity(opacity.value);
}

function updateFadeDistance(): void {
  rain?.setFadeDistance(fadeDistance.value);
}

function updateColor(): void {
  rain?.setColor(color.value);
}

function applyLevel(level: RainLevel): void {
  activeLevel.value = level.name;
  particleCount.value = level.particleCount;
  fallSpeed.value = level.fallSpeed;
  dropSize.value = level.dropSize;
  opacity.value = level.opacity;
  windEast.value = level.windEast;
  windNorth.value = level.windNorth;
  rain?.setParticleCount(particleCount.value);
  rain?.setFallSpeed(fallSpeed.value);
  rain?.setDropSize(dropSize.value);
  rain?.setOpacity(opacity.value);
  rain?.setWind(windEast.value, windNorth.value);
}

function reset(): void {
  rain?.reset();
  const state = rain?.options;
  if (state) {
    height.value = state.height;
    minHeight.value = state.minHeight;
    particleCount.value = state.particleCount;
    fallSpeed.value = state.fallSpeed;
    dropSize.value = state.dropSize;
    windEast.value = state.windEast;
    windNorth.value = state.windNorth;
    opacity.value = state.opacity;
    fadeDistance.value = state.fadeDistance;
  }
  activeLevel.value = '中雨';
}

function flyTo(view: { destination: Cartesian3; orientation: HeadingPitchRoll }): void {
  map?.viewer.camera.flyTo({ destination: view.destination, orientation: view.orientation, duration: 2 });
}

onBeforeUnmount(() => {
  regionEntity = undefined;
  rain = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="particle-rain-example">
    <div ref="mapElement" class="particle-rain-example__map" />

    <div class="particle-rain-toolbar" aria-label="粒子降雨控制">
      <div class="particle-rain-toolbar__views" role="group" aria-label="相机视角">
        <button type="button" @click="flyTo(observeView)">观察视角</button>
        <button type="button" @click="flyTo(overviewView)">俯视视角</button>
        <button type="button" @click="reset()">恢复默认</button>
      </div>

      <div class="levels" role="group" aria-label="雨量等级">
        <button
          v-for="lvl in RAIN_LEVELS"
          :key="lvl.name"
          type="button"
          :class="{ active: activeLevel === lvl.name }"
          @click="applyLevel(lvl)"
        >{{ lvl.name }}</button>
      </div>

      <div class="row">
        <label class="toggle"><span>显示</span><input v-model="visible" type="checkbox" @change="applyVisibility" /></label>
        <label class="color"><span>雨色</span><input v-model="color" type="color" @change="updateColor" /></label>
      </div>

      <details class="group" aria-label="区域设置">
        <summary>区域设置</summary>
        <div class="group__body">
          <label class="toggle"><span>矩形区域</span><input v-model="regionType" type="checkbox" true-value="bbox" false-value="circle" @change="applyRegion" /></label>
          <template v-if="regionType === 'circle'">
            <label><span>经度 {{ circleLon.toFixed(3) }}°</span><input v-model.number="circleLon" type="range" min="-180" max="180" step="0.01" @input="applyRegion" /></label>
            <label><span>纬度 {{ circleLat.toFixed(3) }}°</span><input v-model.number="circleLat" type="range" min="-90" max="90" step="0.01" @input="applyRegion" /></label>
            <label><span>半径 {{ Math.round(circleRadius) }} m</span><input v-model.number="circleRadius" type="range" min="500" max="20000" step="500" @input="applyRegion" /></label>
          </template>
          <template v-else>
            <label><span>西 {{ bboxMinLon.toFixed(2) }}°</span><input v-model.number="bboxMinLon" type="range" min="-180" max="180" step="0.05" @input="applyRegion" /></label>
            <label><span>南 {{ bboxMinLat.toFixed(2) }}°</span><input v-model.number="bboxMinLat" type="range" min="-90" max="90" step="0.05" @input="applyRegion" /></label>
            <label><span>东 {{ bboxMaxLon.toFixed(2) }}°</span><input v-model.number="bboxMaxLon" type="range" min="-180" max="180" step="0.05" @input="applyRegion" /></label>
            <label><span>北 {{ bboxMaxLat.toFixed(2) }}°</span><input v-model.number="bboxMaxLat" type="range" min="-90" max="90" step="0.05" @input="applyRegion" /></label>
          </template>
        </div>
      </details>

      <details class="group" aria-label="雨滴参数">
        <summary>雨滴参数</summary>
        <div class="group__body">
          <label><span>雨顶高度 {{ Math.round(height) }} m</span><input v-model.number="height" type="range" min="200" max="8000" step="100" @input="updateHeight" /></label>
          <label><span>雨底高度 {{ Math.round(minHeight) }} m</span><input v-model.number="minHeight" type="range" min="0" max="4000" step="50" @input="updateMinHeight" /></label>
          <label><span>粒子数 {{ Math.round(particleCount) }}</span><input v-model.number="particleCount" type="range" min="10000" max="200000" step="10000" @input="updateParticleCount" /></label>
          <label><span>下落速度 {{ Math.round(fallSpeed) }} m/s</span><input v-model.number="fallSpeed" type="range" min="100" max="3000" step="50" @input="updateFallSpeed" /></label>
          <label><span>雨滴长度 {{ Math.round(dropSize) }} m</span><input v-model.number="dropSize" type="range" min="2" max="120" step="2" @input="updateDropSize" /></label>
          <label><span>东偏移 {{ Math.round(windEast) }} m</span><input v-model.number="windEast" type="range" min="-20000" max="20000" step="500" @input="updateWind" /></label>
          <label><span>北偏移 {{ Math.round(windNorth) }} m</span><input v-model.number="windNorth" type="range" min="-20000" max="20000" step="500" @input="updateWind" /></label>
          <label><span>不透明度 {{ opacity.toFixed(2) }}</span><input v-model.number="opacity" type="range" min="0" max="1" step="0.05" @input="updateOpacity" /></label>
          <label><span>渐隐距离 {{ Math.round(fadeDistance) }} m</span><input v-model.number="fadeDistance" type="range" min="5000" max="200000" step="1000" @input="updateFadeDistance" /></label>
        </div>
      </details>
    </div>
  </div>
</template>

<style scoped>
.particle-rain-example, .particle-rain-example__map { width: 100%; height: 100%; }
.particle-rain-example { position: relative; overflow: hidden; background: #000; }
.particle-rain-toolbar { position: absolute; z-index: 2; top: 12px; left: 12px; bottom: 12px; width: 248px; display: flex; flex-direction: column; gap: 7px; padding: 8px; border: 1px solid rgb(255 255 255 / 45%); border-radius: 6px; color: #17333a; background: rgb(255 255 255 / 90%); box-shadow: 0 5px 18px rgb(0 0 0 / 16%); backdrop-filter: blur(7px); font-size: 11px; overflow-y: auto; }
.particle-rain-toolbar__views { display: flex; gap: 5px; flex-wrap: wrap; }
.particle-rain-toolbar__views button { padding: 4px 8px; border: 1px solid #b9cdd8; border-radius: 4px; color: #35616b; background: #fff; cursor: pointer; }
.particle-rain-toolbar__views button:hover { border-color: #0c83a8; color: #0c83a8; }
.particle-rain-toolbar .levels { display: flex; gap: 4px; flex-wrap: wrap; }
.particle-rain-toolbar .levels button { flex: 1 1 auto; min-width: 40px; padding: 4px 6px; border: 1px solid #b9cdd8; border-radius: 4px; color: #35616b; background: #fff; cursor: pointer; }
.particle-rain-toolbar .levels button:hover { border-color: #0c83a8; color: #0c83a8; }
.particle-rain-toolbar .levels button.active { border-color: #0c83a8; color: #fff; background: #0c83a8; }
.particle-rain-toolbar .row { display: flex; align-items: center; gap: 10px; }
.particle-rain-toolbar .group { padding: 0; border: 1px dashed #b9cdd8; border-radius: 6px; }
.particle-rain-toolbar .group summary { padding: 5px 8px; color: #35616b; font-weight: 600; cursor: pointer; user-select: none; }
.particle-rain-toolbar .group[open] summary { border-bottom: 1px dashed #dbe7ec; }
.particle-rain-toolbar .group__body { display: flex; flex-direction: column; gap: 5px; padding: 6px 8px; }
.particle-rain-toolbar label { display: grid; gap: 2px; }
.particle-rain-toolbar .toggle, .particle-rain-toolbar .color { display: flex; align-items: center; gap: 6px; }
.particle-rain-toolbar input[type='range'] { width: 100%; accent-color: #0c83a8; }
.particle-rain-toolbar input[type='color'] { width: 32px; height: 22px; padding: 0; border: 1px solid #b9cdd8; border-radius: 4px; background: #fff; }
</style>
