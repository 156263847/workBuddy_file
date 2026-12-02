<script setup lang="ts">
import { RainLayer, WmcsViewer } from '@wmcs/cesium';
import { Cartesian3, HeadingPitchRoll, Math as CesiumMath } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const visible = ref(true);
const intensity = ref(0.6);
const density = ref(0.5);
const speed = ref(700);
const streakLength = ref(20);
const wind = ref(0);
const color = ref('rgba(174, 194, 224, 0.75)');

let map: WmcsViewer | undefined;
let rain: RainLayer | undefined;

const overviewView = {
  destination: Cartesian3.fromDegrees(114.17, 22.3, 8_000),
  orientation: new HeadingPitchRoll(0, -CesiumMath.toRadians(25), 0)
};
const closeView = {
  destination: Cartesian3.fromDegrees(114.17, 22.3, 2_500),
  orientation: new HeadingPitchRoll(0, -CesiumMath.toRadians(18), 0)
};

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });

  // 阴天氛围：压低天空与雾，贴合降雨场景
  const atmosphere = map.viewer.scene.skyAtmosphere!;
  atmosphere.hueShift = -0.05;
  atmosphere.saturationShift = -0.25;
  atmosphere.brightnessShift = -0.2;
  map.viewer.scene.fog.enabled = true;
  map.viewer.scene.fog.density = 0.0006;
  map.viewer.scene.fog.minimumBrightness = 0.35;

  map.viewer.camera.setView(overviewView);

  rain = map.createRainLayer({
    intensity: intensity.value,
    density: density.value,
    speed: speed.value,
    streakLength: streakLength.value,
    wind: wind.value,
    color: color.value
  });
});

function applyVisibility(): void {
  rain?.setVisible(visible.value);
}

function updateIntensity(): void {
  rain?.setIntensity(intensity.value);
}

function updateDensity(): void {
  rain?.setDensity(density.value);
}

function updateSpeed(): void {
  rain?.setSpeed(speed.value);
}

function updateStreakLength(): void {
  rain?.setStreakLength(streakLength.value);
}

function updateWind(): void {
  rain?.setWind(wind.value);
}

function updateColor(): void {
  rain?.setColor(color.value);
}

function reset(): void {
  rain?.reset();
  const state = rain?.options;
  if (state) {
    intensity.value = state.intensity;
    density.value = state.density;
    speed.value = state.speed;
    streakLength.value = state.streakLength;
    wind.value = state.wind;
    color.value = state.color;
  }
}

function flyTo(view: { destination: Cartesian3; orientation: HeadingPitchRoll }): void {
  map?.viewer.camera.flyTo({ destination: view.destination, orientation: view.orientation, duration: 2 });
}

onBeforeUnmount(() => {
  rain = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="rain-example">
    <div ref="mapElement" class="rain-example__map" />

    <div class="rain-toolbar" aria-label="全屏降雨控制">
      <div class="rain-toolbar__views" role="group" aria-label="相机视角">
        <button type="button" @click="flyTo(overviewView)">远景视角</button>
        <button type="button" @click="flyTo(closeView)">近景视角</button>
        <button type="button" @click="reset()">恢复默认</button>
      </div>

      <label class="toggle"><span>显示</span><input v-model="visible" type="checkbox" @change="applyVisibility" /></label>
      <label class="color"><span>雨色</span><input v-model="color" type="color" @change="updateColor" /></label>

      <label><span>强度 {{ intensity.toFixed(2) }}</span><input v-model.number="intensity" type="range" min="0" max="1" step="0.05" @input="updateIntensity" /></label>
      <label><span>密度 {{ density.toFixed(2) }}</span><input v-model.number="density" type="range" min="0" max="1" step="0.05" @input="updateDensity" /></label>
      <label><span>落速 {{ Math.round(speed) }} px/s</span><input v-model.number="speed" type="range" min="100" max="1600" step="50" @input="updateSpeed" /></label>
      <label><span>雨丝长 {{ Math.round(streakLength) }} px</span><input v-model.number="streakLength" type="range" min="4" max="60" step="2" @input="updateStreakLength" /></label>
      <label><span>风偏 {{ Math.round(wind) }} px/s</span><input v-model.number="wind" type="range" min="-400" max="400" step="10" @input="updateWind" /></label>
    </div>
  </div>
</template>

<style scoped>
.rain-example, .rain-example__map { width: 100%; height: 100%; }
.rain-example { position: relative; overflow: hidden; background: #000; }
.rain-toolbar { position: absolute; z-index: 2; top: 12px; right: 12px; left: 12px; display: flex; flex-wrap: wrap; align-items: end; gap: 12px; padding: 10px 12px; border: 1px solid rgb(255 255 255 / 45%); border-radius: 6px; color: #17333a; background: rgb(255 255 255 / 88%); box-shadow: 0 5px 18px rgb(0 0 0 / 16%); backdrop-filter: blur(7px); font-size: 11px; }
.rain-toolbar__views { display: flex; gap: 6px; }
.rain-toolbar__views button { padding: 5px 10px; border: 1px solid #b9cdd8; border-radius: 4px; color: #35616b; background: #fff; cursor: pointer; }
.rain-toolbar__views button:hover { border-color: #0c83a8; color: #0c83a8; }
.rain-toolbar label { display: grid; gap: 5px; min-width: 130px; }
.rain-toolbar .toggle, .rain-toolbar .color { display: flex; align-items: center; gap: 7px; min-width: auto; }
.rain-toolbar input[type='range'] { width: 130px; accent-color: #0c83a8; }
.rain-toolbar input[type='color'] { width: 36px; height: 24px; padding: 0; border: 1px solid #b9cdd8; border-radius: 4px; background: #fff; }
</style>
