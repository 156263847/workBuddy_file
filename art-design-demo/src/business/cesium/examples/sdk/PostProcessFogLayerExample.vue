<script setup lang="ts">
import { PostProcessFogLayer, WmcsViewer, type PostProcessFogModel } from '@wmcs/cesium';
import { Cartesian3, HeadingPitchRoll, Math as CesiumMath } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const enabled = ref(true);
const color = ref('#dce9f5');
const opacity = ref(0.8);
const fogModel = ref<PostProcessFogModel>('linear');
const fogBottom = ref(0);
const fogTop = ref(800);
const density = ref(0.002);
const falloff = ref(3);
const fogStartDistance = ref(0);
const maxCameraHeight = ref(500000);
const disableSceneFog = ref(true);

let map: WmcsViewer | undefined;
let fog: PostProcessFogLayer | undefined;

const highAltitudeView = {
  destination: Cartesian3.fromDegrees(108, 33, 300_000),
  orientation: new HeadingPitchRoll(0, -CesiumMath.toRadians(30), 0)
};
const lowAltitudeView = {
  destination: Cartesian3.fromDegrees(108, 33, 12_000),
  orientation: new HeadingPitchRoll(0, -CesiumMath.toRadians(12), 0)
};
const insideFogView = {
  destination: Cartesian3.fromDegrees(108, 33, 500),
  orientation: new HeadingPitchRoll(0, -CesiumMath.toRadians(4), 0)
};

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  map.viewer.scene.globe.depthTestAgainstTerrain = true;
  map.viewer.camera.setView(lowAltitudeView);
  fog = map.createPostProcessFogLayer({
    color: color.value,
    opacity: opacity.value,
    fogModel: fogModel.value,
    fogBottom: fogBottom.value,
    fogTop: fogTop.value,
    density: density.value,
    falloff: falloff.value,
    fogStartDistance: fogStartDistance.value,
    maxCameraHeight: maxCameraHeight.value,
    disableSceneFog: disableSceneFog.value
  });
});

function applyEnabled(): void {
  fog?.setVisible(enabled.value);
}

function updateOpacity(): void {
  fog?.setOpacity(opacity.value);
}

function updateColor(): void {
  fog?.setColor(color.value);
}

function updateFogModel(): void {
  fog?.setFogModel(fogModel.value);
}

function updateFogBottom(): void {
  fog?.setFogBottom(fogBottom.value);
}

function updateFogTop(): void {
  fog?.setFogTop(fogTop.value);
}

function updateDensity(): void {
  fog?.setDensity(density.value);
}

function updateFalloff(): void {
  fog?.setFalloff(falloff.value);
}

function updateFogStartDistance(): void {
  fog?.setFogStartDistance(fogStartDistance.value);
}

function updateMaxCameraHeight(): void {
  fog?.setMaxCameraHeight(maxCameraHeight.value);
}

function updateDisableSceneFog(): void {
  fog?.setDisableSceneFog(disableSceneFog.value);
}

function reset(): void {
  fog?.reset();
  const state = fog?.options;
  if (state) {
    opacity.value = state.opacity;
    fogBottom.value = state.fogBottom;
    fogTop.value = state.fogTop;
    fogModel.value = state.fogModel;
    density.value = state.density;
    falloff.value = state.falloff;
    fogStartDistance.value = state.fogStartDistance;
    maxCameraHeight.value = state.maxCameraHeight;
  }
}

function flyTo(view: { destination: Cartesian3; orientation: HeadingPitchRoll }): void {
  map?.viewer.camera.flyTo({ destination: view.destination, orientation: view.orientation, duration: 2 });
}

onBeforeUnmount(() => {
  fog = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="post-process-fog-example">
    <div ref="mapElement" class="post-process-fog-example__map" />

    <div class="post-process-fog-toolbar" aria-label="高度雾控制">
      <div class="post-process-fog-toolbar__views" role="group" aria-label="相机视角">
        <button type="button" @click="flyTo(highAltitudeView)">高空视角</button>
        <button type="button" @click="flyTo(lowAltitudeView)">低空视角</button>
        <button type="button" @click="flyTo(insideFogView)">雾中视角</button>
        <button type="button" @click="reset()">恢复默认</button>
      </div>

      <label class="toggle"><span>显示</span><input v-model="enabled" type="checkbox" @change="applyEnabled" /></label>
      <label class="toggle"><span>关闭内置雾</span><input v-model="disableSceneFog" type="checkbox" @change="updateDisableSceneFog" /></label>
      <label class="color"><span>雾色</span><input v-model="color" type="color" @change="updateColor" /></label>

      <div class="fog-model" role="group" aria-label="雾模型">
        <button type="button" :class="{ 'is-active': fogModel === 'linear' }" :aria-pressed="fogModel === 'linear'" @click="fogModel = 'linear'; updateFogModel()">线性</button>
        <button type="button" :class="{ 'is-active': fogModel === 'exponential' }" :aria-pressed="fogModel === 'exponential'" @click="fogModel = 'exponential'; updateFogModel()">指数</button>
      </div>

      <label><span>强度 {{ opacity.toFixed(2) }}</span><input v-model.number="opacity" type="range" min="0" max="1" step="0.05" @input="updateOpacity" /></label>
      <label><span>雾顶高度 {{ fogTop }} m</span><input v-model.number="fogTop" type="range" min="0" max="3000" step="50" @input="updateFogTop" /></label>
      <label><span>雾底高度 {{ fogBottom }} m</span><input v-model.number="fogBottom" type="range" min="0" max="2000" step="50" @input="updateFogBottom" /></label>
      <label><span>浓度 {{ density.toFixed(4) }}</span><input v-model.number="density" type="range" min="0" max="0.02" step="0.0005" @input="updateDensity" /></label>
      <label v-if="fogModel === 'exponential'"><span>衰减系数 {{ falloff.toFixed(1) }}</span><input v-model.number="falloff" type="range" min="0" max="12" step="0.5" @input="updateFalloff" /></label>
      <label><span>起雾距离 {{ fogStartDistance }} m</span><input v-model.number="fogStartDistance" type="range" min="0" max="20000" step="500" @input="updateFogStartDistance" /></label>
      <label><span>相机高度阈值 {{ Math.round(maxCameraHeight) }} m</span><input v-model.number="maxCameraHeight" type="range" min="1000" max="1000000" step="1000" @input="updateMaxCameraHeight" /></label>
    </div>
  </div>
</template>

<style scoped>
.post-process-fog-example, .post-process-fog-example__map { width: 100%; height: 100%; }
.post-process-fog-example { position: relative; overflow: hidden; background: #e7edf3; }
.post-process-fog-toolbar { position: absolute; z-index: 2; top: 12px; right: 12px; left: 12px; display: flex; flex-wrap: wrap; align-items: end; gap: 12px; padding: 10px 12px; border: 1px solid rgb(255 255 255 / 45%); border-radius: 6px; color: #17333a; background: rgb(255 255 255 / 88%); box-shadow: 0 5px 18px rgb(0 0 0 / 16%); backdrop-filter: blur(7px); font-size: 11px; }
.post-process-fog-toolbar__views { display: flex; gap: 6px; }
.post-process-fog-toolbar__views button, .fog-model button { padding: 5px 10px; border: 1px solid #b9cdd8; border-radius: 4px; color: #35616b; background: #fff; cursor: pointer; }
.post-process-fog-toolbar__views button:hover { border-color: #0c83a8; color: #0c83a8; }
.fog-model { display: flex; gap: 6px; }
.fog-model button.is-active { color: #fff; background: #0c83a8; border-color: #0c83a8; }
.post-process-fog-toolbar label { display: grid; gap: 5px; min-width: 150px; }
.post-process-fog-toolbar .toggle, .post-process-fog-toolbar .color { display: flex; align-items: center; gap: 7px; min-width: auto; }
.post-process-fog-toolbar input[type='range'] { width: 150px; accent-color: #0c83a8; }
.post-process-fog-toolbar input[type='color'] { width: 36px; height: 24px; padding: 0; border: 1px solid #b9cdd8; border-radius: 4px; background: #fff; }
</style>
