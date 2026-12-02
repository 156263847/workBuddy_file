<script setup lang="ts">
import { ParticleSnowLayer, WmcsViewer, type ParticleSnowRegion } from '@wmcs/cesium';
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
const fallSpeed = ref(80);
const flakeSize = ref(6);
const swayAmplitude = ref(8);
const swayFrequency = ref(1.2);
const windEast = ref(0);
const windNorth = ref(0);
const opacity = ref(0.85);
const fadeDistance = ref(50000);
const color = ref('#ffffff');

interface SnowLevel {
  name: string;
  particleCount: number;
  fallSpeed: number;
  flakeSize: number;
  swayAmplitude: number;
  swayFrequency: number;
  opacity: number;
  windEast: number;
  windNorth: number;
}

// 雪量等级预设：中雪与图层默认参数一致，恢复默认即回到中雪。
const SNOW_LEVELS: SnowLevel[] = [
  { name: '小雪', particleCount: 12000, fallSpeed: 55, flakeSize: 4, swayAmplitude: 10, swayFrequency: 0.9, opacity: 0.55, windEast: 0, windNorth: 0 },
  { name: '中雪', particleCount: 30000, fallSpeed: 80, flakeSize: 6, swayAmplitude: 8, swayFrequency: 1.2, opacity: 0.85, windEast: 0, windNorth: 0 },
  { name: '大雪', particleCount: 60000, fallSpeed: 110, flakeSize: 9, swayAmplitude: 14, swayFrequency: 1.5, opacity: 0.92, windEast: 0, windNorth: 0 },
  { name: '暴雪', particleCount: 100000, fallSpeed: 150, flakeSize: 12, swayAmplitude: 18, swayFrequency: 1.8, opacity: 0.96, windEast: 0, windNorth: 0 }
];
const activeLevel = ref('中雪');

let map: WmcsViewer | undefined;
let snow: ParticleSnowLayer | undefined;
let regionEntity: Entity | undefined;

// 俯视：从高空斜上方看降雪区域（雪花呈高低错落的雪柱）
const overviewView = {
  destination: Cartesian3.fromDegrees(116.39, 39.9, 6_000),
  orientation: new HeadingPitchRoll(0, -CesiumMath.toRadians(70), 0)
};

// 观察：从侧面平视雪柱，便于看清雪花缓慢飘落与横向摆动
const observeView = {
  destination: Cartesian3.fromDegrees(116.39, 39.965, 1_800),
  orientation: new HeadingPitchRoll(CesiumMath.toRadians(180), -CesiumMath.toRadians(20), 0)
};

function currentRegion(): ParticleSnowRegion {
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

  // 阴雪氛围：更亮的阴天
  const atmosphere = map.viewer.scene.skyAtmosphere!;
  atmosphere.hueShift = -0.02;
  atmosphere.saturationShift = -0.35;
  atmosphere.brightnessShift = -0.12;
  map.viewer.scene.fog.enabled = true;
  map.viewer.scene.fog.density = 0.00035;
  map.viewer.scene.fog.minimumBrightness = 0.55;

  map.viewer.camera.setView(observeView);

  snow = map.createParticleSnowLayer({
    region: currentRegion(),
    height: height.value,
    minHeight: minHeight.value,
    particleCount: particleCount.value,
    fallSpeed: fallSpeed.value,
    flakeSize: flakeSize.value,
    swayAmplitude: swayAmplitude.value,
    swayFrequency: swayFrequency.value,
    wind: { east: windEast.value, north: windNorth.value },
    opacity: opacity.value,
    fadeDistance: fadeDistance.value,
    color: color.value
  });
  syncRegionEntity();
});

function applyVisibility(): void {
  snow?.setVisible(visible.value);
}

function applyRegion(): void {
  snow?.setRegion(currentRegion());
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
        material: Color.fromCssColorString('#bfd9ff').withAlpha(0.1),
        outline: true,
        outlineColor: Color.fromCssColorString('#bfd9ff').withAlpha(0.85)
      }
    });
  } else {
    regionEntity = map.viewer.entities.add({
      rectangle: {
        coordinates: CesiumRectangle.fromDegrees(bboxMinLon.value, bboxMinLat.value, bboxMaxLon.value, bboxMaxLat.value),
        material: Color.fromCssColorString('#bfd9ff').withAlpha(0.1),
        outline: true,
        outlineColor: Color.fromCssColorString('#bfd9ff').withAlpha(0.85)
      }
    });
  }
}

function updateHeight(): void {
  snow?.setHeight(height.value);
}

function updateMinHeight(): void {
  snow?.setMinHeight(minHeight.value);
}

function updateParticleCount(): void {
  activeLevel.value = '';
  snow?.setParticleCount(particleCount.value);
}

function updateFallSpeed(): void {
  activeLevel.value = '';
  snow?.setFallSpeed(fallSpeed.value);
}

function updateFlakeSize(): void {
  activeLevel.value = '';
  snow?.setFlakeSize(flakeSize.value);
}

function updateSway(): void {
  activeLevel.value = '';
  snow?.setSway(swayAmplitude.value, swayFrequency.value);
}

function updateWind(): void {
  activeLevel.value = '';
  snow?.setWind(windEast.value, windNorth.value);
}

function updateOpacity(): void {
  activeLevel.value = '';
  snow?.setOpacity(opacity.value);
}

function updateFadeDistance(): void {
  snow?.setFadeDistance(fadeDistance.value);
}

function updateColor(): void {
  snow?.setColor(color.value);
}

function applyLevel(level: SnowLevel): void {
  activeLevel.value = level.name;
  particleCount.value = level.particleCount;
  fallSpeed.value = level.fallSpeed;
  flakeSize.value = level.flakeSize;
  swayAmplitude.value = level.swayAmplitude;
  swayFrequency.value = level.swayFrequency;
  opacity.value = level.opacity;
  windEast.value = level.windEast;
  windNorth.value = level.windNorth;
  snow?.setParticleCount(particleCount.value);
  snow?.setFallSpeed(fallSpeed.value);
  snow?.setFlakeSize(flakeSize.value);
  snow?.setSway(swayAmplitude.value, swayFrequency.value);
  snow?.setOpacity(opacity.value);
  snow?.setWind(windEast.value, windNorth.value);
}

function reset(): void {
  snow?.reset();
  const state = snow?.options;
  if (state) {
    height.value = state.height;
    minHeight.value = state.minHeight;
    particleCount.value = state.particleCount;
    fallSpeed.value = state.fallSpeed;
    flakeSize.value = state.flakeSize;
    swayAmplitude.value = state.swayAmplitude;
    swayFrequency.value = state.swayFrequency;
    windEast.value = state.windEast;
    windNorth.value = state.windNorth;
    opacity.value = state.opacity;
    fadeDistance.value = state.fadeDistance;
  }
  activeLevel.value = '中雪';
}

function flyTo(view: { destination: Cartesian3; orientation: HeadingPitchRoll }): void {
  map?.viewer.camera.flyTo({ destination: view.destination, orientation: view.orientation, duration: 2 });
}

onBeforeUnmount(() => {
  regionEntity = undefined;
  snow = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="particle-snow-example">
    <div ref="mapElement" class="particle-snow-example__map" />

    <div class="particle-snow-toolbar" aria-label="粒子降雪控制">
      <div class="particle-snow-toolbar__views" role="group" aria-label="相机视角">
        <button type="button" @click="flyTo(observeView)">观察视角</button>
        <button type="button" @click="flyTo(overviewView)">俯视视角</button>
        <button type="button" @click="reset()">恢复默认</button>
      </div>

      <div class="levels" role="group" aria-label="雪量等级">
        <button
          v-for="lvl in SNOW_LEVELS"
          :key="lvl.name"
          type="button"
          :class="{ active: activeLevel === lvl.name }"
          @click="applyLevel(lvl)"
        >{{ lvl.name }}</button>
      </div>

      <div class="row">
        <label class="toggle"><span>显示</span><input v-model="visible" type="checkbox" @change="applyVisibility" /></label>
        <label class="color"><span>雪色</span><input v-model="color" type="color" @change="updateColor" /></label>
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

      <details class="group" aria-label="雪花参数">
        <summary>雪花参数</summary>
        <div class="group__body">
          <label><span>雪顶高度 {{ Math.round(height) }} m</span><input v-model.number="height" type="range" min="200" max="8000" step="100" @input="updateHeight" /></label>
          <label><span>雪底高度 {{ Math.round(minHeight) }} m</span><input v-model.number="minHeight" type="range" min="0" max="4000" step="50" @input="updateMinHeight" /></label>
          <label><span>粒子数 {{ Math.round(particleCount) }}</span><input v-model.number="particleCount" type="range" min="10000" max="200000" step="10000" @input="updateParticleCount" /></label>
          <label><span>下落速度 {{ Math.round(fallSpeed) }} m/s</span><input v-model.number="fallSpeed" type="range" min="10" max="500" step="10" @input="updateFallSpeed" /></label>
          <label><span>雪花直径 {{ Math.round(flakeSize) }} m</span><input v-model.number="flakeSize" type="range" min="1" max="40" step="1" @input="updateFlakeSize" /></label>
          <label><span>摆动幅度 {{ Math.round(swayAmplitude) }} m</span><input v-model.number="swayAmplitude" type="range" min="0" max="60" step="1" @input="updateSway" /></label>
          <label><span>摆动频率 {{ swayFrequency.toFixed(2) }} rad/s</span><input v-model.number="swayFrequency" type="range" min="0" max="5" step="0.05" @input="updateSway" /></label>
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
.particle-snow-example, .particle-snow-example__map { width: 100%; height: 100%; }
.particle-snow-example { position: relative; overflow: hidden; background: #000; }
.particle-snow-toolbar { position: absolute; z-index: 2; top: 12px; left: 12px; bottom: 12px; width: 248px; display: flex; flex-direction: column; gap: 7px; padding: 8px; border: 1px solid rgb(255 255 255 / 45%); border-radius: 6px; color: #17333a; background: rgb(255 255 255 / 90%); box-shadow: 0 5px 18px rgb(0 0 0 / 16%); backdrop-filter: blur(7px); font-size: 11px; overflow-y: auto; }
.particle-snow-toolbar__views { display: flex; gap: 5px; flex-wrap: wrap; }
.particle-snow-toolbar__views button { padding: 4px 8px; border: 1px solid #b9cdd8; border-radius: 4px; color: #35616b; background: #fff; cursor: pointer; }
.particle-snow-toolbar__views button:hover { border-color: #0c83a8; color: #0c83a8; }
.particle-snow-toolbar .levels { display: flex; gap: 4px; flex-wrap: wrap; }
.particle-snow-toolbar .levels button { flex: 1 1 auto; min-width: 40px; padding: 4px 6px; border: 1px solid #b9cdd8; border-radius: 4px; color: #35616b; background: #fff; cursor: pointer; }
.particle-snow-toolbar .levels button:hover { border-color: #0c83a8; color: #0c83a8; }
.particle-snow-toolbar .levels button.active { border-color: #0c83a8; color: #fff; background: #0c83a8; }
.particle-snow-toolbar .row { display: flex; align-items: center; gap: 10px; }
.particle-snow-toolbar .group { padding: 0; border: 1px dashed #b9cdd8; border-radius: 6px; }
.particle-snow-toolbar .group summary { padding: 5px 8px; color: #35616b; font-weight: 600; cursor: pointer; user-select: none; }
.particle-snow-toolbar .group[open] summary { border-bottom: 1px dashed #dbe7ec; }
.particle-snow-toolbar .group__body { display: flex; flex-direction: column; gap: 5px; padding: 6px 8px; }
.particle-snow-toolbar label { display: grid; gap: 2px; }
.particle-snow-toolbar .toggle, .particle-snow-toolbar .color { display: flex; align-items: center; gap: 6px; }
.particle-snow-toolbar input[type='range'] { width: 100%; accent-color: #0c83a8; }
.particle-snow-toolbar input[type='color'] { width: 32px; height: 22px; padding: 0; border: 1px solid #b9cdd8; border-radius: 4px; background: #fff; }
</style>
