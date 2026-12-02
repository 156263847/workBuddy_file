<script setup lang="ts">
import { LightningLayer, WmcsViewer, type LightningRegion, type LightningStrikeInfo } from '@wmcs/cesium';
import { Cartesian3, Color, HeadingPitchRoll, Math as CesiumMath } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const visible = ref(true);
const cloudBaseHeight = ref(1500);
const groundHeight = ref(0);
const boltCount = ref(2);
const segments = ref(96);
const jitter = ref(0.35);
const branchDepth = ref(1);
const branches = ref(3);
const thickness = ref(1.8);
const glowWidth = ref(26);
const intensity = ref(1);
const frequency = ref(0.25);
const returnStrokes = ref(3);
const strikeDuration = ref(0.16);
const screenFlash = ref(0.4);
const screenFlashNear = ref(2000);
const screenFlashFar = ref(9000);
const fadeDistance = ref(40000);
const color = ref('#f2f7ff');
const glowColor = ref('#005eff');

const lastStrike = ref<{ distance: number; delay: number }>();

interface LightningPreset {
  name: string;
  cloudBaseHeight: number;
  boltCount: number;
  branchDepth: number;
  branches: number;
  intensity: number;
  frequency: number;
  returnStrokes: number;
  screenFlash: number;
  screenFlashNear: number;
  screenFlashFar: number;
}

// 预设：近距离雷暴与远处闷雷的观感差异主要由云底高度、条数与补光强度决定。
const PRESETS: LightningPreset[] = [
  { name: '远雷', cloudBaseHeight: 2800, boltCount: 1, branchDepth: 1, branches: 2, intensity: 0.75, frequency: 0.12, returnStrokes: 2, screenFlash: 0.3, screenFlashNear: 800, screenFlashFar: 3500 },
  { name: '近雷', cloudBaseHeight: 1200, boltCount: 2, branchDepth: 1, branches: 3, intensity: 1, frequency: 0.28, returnStrokes: 3, screenFlash: 0.45, screenFlashNear: 2000, screenFlashFar: 9000 },
  { name: '强雷暴', cloudBaseHeight: 1500, boltCount: 3, branchDepth: 2, branches: 4, intensity: 1, frequency: 0.55, returnStrokes: 4, screenFlash: 0.6, screenFlashNear: 2500, screenFlashFar: 12000 }
];
const activePreset = ref('近雷');

let map: WmcsViewer | undefined;
let lightning: LightningLayer | undefined;

const observeView = {
  destination: Cartesian3.fromDegrees(116.39, 39.94, 3200),
  orientation: new HeadingPitchRoll(CesiumMath.toRadians(180), CesiumMath.toRadians(-12), 0)
};

const overviewView = {
  destination: Cartesian3.fromDegrees(116.39, 39.9, 9000),
  orientation: new HeadingPitchRoll(0, CesiumMath.toRadians(-65), 0)
};

function currentRegion(): LightningRegion {
  return { type: 'bbox', minLon: 116.2, minLat: 39.72, maxLon: 116.6, maxLat: 40.06 };
}

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });

  // 雷雨氛围：压暗天空、加浓雾、降低影像亮度
  const scene = map.viewer.scene;
  scene.skyAtmosphere!.hueShift = -0.05;
  scene.skyAtmosphere!.saturationShift = -0.32;
  scene.skyAtmosphere!.brightnessShift = -0.28;
  scene.fog.enabled = true;
  scene.fog.density = 0.00032;
  scene.fog.minimumBrightness = 0.28;
  for (let index = 0; index < scene.imageryLayers.length; index += 1) {
    const layer = scene.imageryLayers.get(index);
    if (!layer) continue;
    layer.brightness = 0.62;
    layer.saturation = 0.4;
    layer.contrast = 1.08;
  }

  map.viewer.camera.setView(observeView);

  lightning = map.createLightningLayer({
    region: currentRegion(),
    cloudBaseHeight: cloudBaseHeight.value,
    groundHeight: groundHeight.value,
    boltCount: boltCount.value,
    segments: segments.value,
    jitter: jitter.value,
    branchDepth: branchDepth.value,
    branches: branches.value,
    thickness: thickness.value,
    glowWidth: glowWidth.value,
    color: color.value,
    glowColor: glowColor.value,
    intensity: intensity.value,
    frequency: frequency.value,
    returnStrokes: returnStrokes.value,
    strikeDuration: strikeDuration.value,
    screenFlash: screenFlash.value,
    screenFlashNear: screenFlashNear.value,
    screenFlashFar: screenFlashFar.value,
    fadeDistance: fadeDistance.value,
    onStrike: (info: LightningStrikeInfo) => {
      // 雷声按声速延迟：先见闪、后闻雷
      lastStrike.value = { distance: info.distance, delay: info.distance / 343 };
    }
  });
});

function applyVisibility(): void {
  lightning?.setVisible(visible.value);
}

function updateHeights(): void {
  lightning?.setCloudBaseHeight(cloudBaseHeight.value);
  lightning?.setGroundHeight(groundHeight.value);
}

function updateBoltCount(): void {
  activePreset.value = '';
  lightning?.setBoltCount(boltCount.value);
}

function updateSegments(): void {
  lightning?.setSegments(segments.value);
}

function updateJitter(): void {
  lightning?.setJitter(jitter.value);
}

function updateBranches(): void {
  activePreset.value = '';
  lightning?.setBranches(branchDepth.value, branches.value);
}

function updateThickness(): void {
  lightning?.setThickness(thickness.value);
}

function updateGlowWidth(): void {
  lightning?.setGlowWidth(glowWidth.value);
}

function updateIntensity(): void {
  activePreset.value = '';
  lightning?.setIntensity(intensity.value);
}

function updateFrequency(): void {
  activePreset.value = '';
  lightning?.setFrequency(frequency.value);
}

function updateReturnStrokes(): void {
  activePreset.value = '';
  lightning?.setReturnStrokes(returnStrokes.value);
}

function updateStrikeDuration(): void {
  lightning?.setStrikeDuration(strikeDuration.value);
}

function updateScreenFlash(): void {
  activePreset.value = '';
  lightning?.setScreenFlash(screenFlash.value);
}

function updateScreenFlashRange(): void {
  activePreset.value = '';
  lightning?.setScreenFlashRange(screenFlashNear.value, screenFlashFar.value);
}

function updateFadeDistance(): void {
  lightning?.setFadeDistance(fadeDistance.value);
}

function updateColor(): void {
  lightning?.setColor(color.value);
}

function updateGlowColor(): void {
  lightning?.setGlowColor(glowColor.value);
}

function applyPreset(preset: LightningPreset): void {
  activePreset.value = preset.name;
  cloudBaseHeight.value = preset.cloudBaseHeight;
  boltCount.value = preset.boltCount;
  branchDepth.value = preset.branchDepth;
  branches.value = preset.branches;
  intensity.value = preset.intensity;
  frequency.value = preset.frequency;
  returnStrokes.value = preset.returnStrokes;
  screenFlash.value = preset.screenFlash;
  screenFlashNear.value = preset.screenFlashNear;
  screenFlashFar.value = preset.screenFlashFar;
  lightning?.setCloudBaseHeight(preset.cloudBaseHeight);
  lightning?.setBoltCount(preset.boltCount);
  lightning?.setBranches(preset.branchDepth, preset.branches);
  lightning?.setIntensity(preset.intensity);
  lightning?.setFrequency(preset.frequency);
  lightning?.setReturnStrokes(preset.returnStrokes);
  lightning?.setScreenFlash(preset.screenFlash);
  lightning?.setScreenFlashRange(preset.screenFlashNear, preset.screenFlashFar);
}

function strike(): void {
  lightning?.triggerStrike();
}

function reset(): void {
  lightning?.reset();
  const state = lightning?.options;
  if (state) {
    cloudBaseHeight.value = state.cloudBaseHeight;
    groundHeight.value = state.groundHeight;
    boltCount.value = state.boltCount;
    segments.value = state.segments;
    jitter.value = state.jitter;
    branchDepth.value = state.branchDepth;
    branches.value = state.branches;
    thickness.value = state.thickness;
    glowWidth.value = state.glowWidth;
    intensity.value = state.intensity;
    frequency.value = state.frequency;
    returnStrokes.value = state.returnStrokes;
    strikeDuration.value = state.strikeDuration;
    screenFlash.value = state.screenFlash;
    screenFlashNear.value = state.screenFlashNear;
    screenFlashFar.value = state.screenFlashFar;
    fadeDistance.value = state.fadeDistance;
    color.value = state.color.toCssHexString();
    glowColor.value = state.glowColor.toCssHexString();
  }
  activePreset.value = '近雷';
}

function flyTo(view: { destination: Cartesian3; orientation: HeadingPitchRoll }): void {
  map?.viewer.camera.flyTo({ destination: view.destination, orientation: view.orientation, duration: 2 });
}

onBeforeUnmount(() => {
  lightning = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="lightning-example">
    <div ref="mapElement" class="lightning-example__map" />

    <div class="lightning-toolbar" aria-label="闪电控制">
      <div class="lightning-toolbar__views" role="group" aria-label="相机视角">
        <button type="button" @click="flyTo(observeView)">观察视角</button>
        <button type="button" @click="flyTo(overviewView)">俯视视角</button>
        <button type="button" @click="reset()">恢复默认</button>
      </div>

      <div class="presets" role="group" aria-label="雷击预设">
        <button
          v-for="preset in PRESETS"
          :key="preset.name"
          type="button"
          :class="{ active: activePreset === preset.name }"
          @click="applyPreset(preset)"
        >{{ preset.name }}</button>
      </div>

      <div class="row">
        <label class="toggle"><span>显示</span><input v-model="visible" type="checkbox" @change="applyVisibility" /></label>
        <button type="button" class="strike" @click="strike()">触发雷击</button>
      </div>

      <p v-if="lastStrike" class="strike-info">
        落点距离 {{ Math.round(lastStrike.distance) }} m · 雷声约 {{ lastStrike.delay.toFixed(1) }} s 后到达
      </p>

      <details class="group" aria-label="闪电参数">
        <summary>闪电参数</summary>
        <div class="group__body">
          <label><span>云底高度 {{ Math.round(cloudBaseHeight) }} m</span><input v-model.number="cloudBaseHeight" type="range" min="300" max="6000" step="100" @input="updateHeights" /></label>
          <label><span>落点高度 {{ Math.round(groundHeight) }} m</span><input v-model.number="groundHeight" type="range" min="0" max="4000" step="50" @input="updateHeights" /></label>
          <label><span>闪电条数 {{ Math.round(boltCount) }}</span><input v-model.number="boltCount" type="range" min="1" max="5" step="1" @input="updateBoltCount" /></label>
          <label><span>分段数 {{ Math.round(segments) }}</span><input v-model.number="segments" type="range" min="16" max="256" step="8" @input="updateSegments" /></label>
          <label><span>抖动 {{ jitter.toFixed(2) }}</span><input v-model.number="jitter" type="range" min="0" max="1" step="0.05" @input="updateJitter" /></label>
          <label><span>分支深度 {{ Math.round(branchDepth) }}</span><input v-model.number="branchDepth" type="range" min="0" max="3" step="1" @input="updateBranches" /></label>
          <label><span>分支数量 {{ Math.round(branches) }}</span><input v-model.number="branches" type="range" min="0" max="8" step="1" @input="updateBranches" /></label>
          <label><span>核心线宽 {{ thickness.toFixed(1) }} px</span><input v-model.number="thickness" type="range" min="0.4" max="6" step="0.2" @input="updateThickness" /></label>
          <label><span>光晕宽度 {{ Math.round(glowWidth) }} px</span><input v-model.number="glowWidth" type="range" min="4" max="80" step="2" @input="updateGlowWidth" /></label>
        </div>
      </details>

      <details class="group" aria-label="雷击时序">
        <summary>雷击时序</summary>
        <div class="group__body">
          <label><span>触发频率 {{ frequency.toFixed(2) }} 次/秒</span><input v-model.number="frequency" type="range" min="0" max="1.5" step="0.05" @input="updateFrequency" /></label>
          <label><span>回击次数 {{ Math.round(returnStrokes) }}</span><input v-model.number="returnStrokes" type="range" min="1" max="6" step="1" @input="updateReturnStrokes" /></label>
          <label><span>回击时长 {{ strikeDuration.toFixed(2) }} s</span><input v-model.number="strikeDuration" type="range" min="0.04" max="0.6" step="0.02" @input="updateStrikeDuration" /></label>
          <label><span>亮度 {{ intensity.toFixed(2) }}</span><input v-model.number="intensity" type="range" min="0" max="1" step="0.05" @input="updateIntensity" /></label>
          <label><span>屏幕补光 {{ screenFlash.toFixed(2) }}</span><input v-model.number="screenFlash" type="range" min="0" max="1" step="0.05" @input="updateScreenFlash" /></label>
          <label><span>补光近距 {{ Math.round(screenFlashNear) }} m（以内全亮）</span><input v-model.number="screenFlashNear" type="range" min="0" max="20000" step="500" @input="updateScreenFlashRange" /></label>
          <label><span>补光远距 {{ Math.round(screenFlashFar) }} m（以外不闪）</span><input v-model.number="screenFlashFar" type="range" min="500" max="60000" step="500" @input="updateScreenFlashRange" /></label>
          <label><span>渐隐距离 {{ Math.round(fadeDistance) }} m</span><input v-model.number="fadeDistance" type="range" min="5000" max="150000" step="5000" @input="updateFadeDistance" /></label>
          <div class="colors">
            <label class="color"><span>核心</span><input v-model="color" type="color" @change="updateColor" /></label>
            <label class="color"><span>光晕</span><input v-model="glowColor" type="color" @change="updateGlowColor" /></label>
          </div>
        </div>
      </details>
    </div>
  </div>
</template>

<style scoped>
.lightning-example, .lightning-example__map { width: 100%; height: 100%; }
.lightning-example { position: relative; overflow: hidden; background: #05080c; }
.lightning-toolbar { position: absolute; z-index: 2; top: 12px; left: 12px; bottom: 12px; width: 252px; display: flex; flex-direction: column; gap: 7px; padding: 8px; border: 1px solid rgb(255 255 255 / 45%); border-radius: 6px; color: #17333a; background: rgb(255 255 255 / 90%); box-shadow: 0 5px 18px rgb(0 0 0 / 16%); backdrop-filter: blur(7px); font-size: 11px; overflow-y: auto; }
.lightning-toolbar__views { display: flex; gap: 5px; flex-wrap: wrap; }
.lightning-toolbar__views button { padding: 4px 8px; border: 1px solid #b9cdd8; border-radius: 4px; color: #35616b; background: #fff; cursor: pointer; }
.lightning-toolbar__views button:hover { border-color: #0c83a8; color: #0c83a8; }
.lightning-toolbar .presets { display: flex; gap: 4px; flex-wrap: wrap; }
.lightning-toolbar .presets button { flex: 1 1 auto; min-width: 44px; padding: 4px 6px; border: 1px solid #b9cdd8; border-radius: 4px; color: #35616b; background: #fff; cursor: pointer; }
.lightning-toolbar .presets button:hover { border-color: #0c83a8; color: #0c83a8; }
.lightning-toolbar .presets button.active { border-color: #0c83a8; color: #fff; background: #0c83a8; }
.lightning-toolbar .row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.lightning-toolbar .strike { padding: 4px 10px; border: 1px solid #0c83a8; border-radius: 4px; color: #fff; background: #0c83a8; cursor: pointer; }
.lightning-toolbar .strike:hover { background: #0a6f8f; }
.lightning-toolbar .strike-info { margin: 0; padding: 4px 6px; border-radius: 4px; color: #35616b; background: #eef6fa; }
.lightning-toolbar .group { padding: 0; border: 1px dashed #b9cdd8; border-radius: 6px; }
.lightning-toolbar .group summary { padding: 5px 8px; color: #35616b; font-weight: 600; cursor: pointer; user-select: none; }
.lightning-toolbar .group[open] summary { border-bottom: 1px dashed #dbe7ec; }
.lightning-toolbar .group__body { display: flex; flex-direction: column; gap: 5px; padding: 6px 8px; }
.lightning-toolbar label { display: grid; gap: 2px; }
.lightning-toolbar .toggle, .lightning-toolbar .color { display: flex; align-items: center; gap: 6px; }
.lightning-toolbar .colors { display: flex; gap: 12px; }
.lightning-toolbar input[type='range'] { width: 100%; accent-color: #0c83a8; }
.lightning-toolbar input[type='color'] { width: 32px; height: 22px; padding: 0; border: 1px solid #b9cdd8; border-radius: 4px; background: #fff; }
</style>
