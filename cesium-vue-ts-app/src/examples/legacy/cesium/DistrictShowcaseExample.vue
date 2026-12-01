<script setup lang="ts">
import {
  DistrictShowcaseLayer,
  MaskLayerRegion,
  WmcsViewer,
  type DistrictShowcasePart
} from '@wmcs/cesium';
import {
  Color,
  CesiumTerrainProvider,
  EllipsoidTerrainProvider,
  UrlTemplateImageryProvider,
  type TerrainProvider
} from 'cesium';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { LOCAL_WORLD_TILES_URL, TIBET_TERRAIN_URL } from '../../config/cesiumResources';

const TIBET_PROVINCE_GEOJSON_URL = 'https://data.mars3d.cn/file/geojson/areas/540000.json';

const mapElement = ref<HTMLElement>();
const loadState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
const errorMessage = ref('');
const animationEnabled = ref(true);
const maskVisible = ref(true);
const maskColor = ref('#02070e');
const maskOpacity = ref(1);
const maskOutlineVisible = ref(false);
const maskOutlineColor = ref('#62d7ff');
const parts = ref<Record<DistrictShowcasePart, boolean>>({
  baseMap: true,
  provinceWall: true,
  cityBoundaries: true,
  cityLabels: true,
  centerMarker: true,
  // 外围装饰默认开启，直接展示刻度环、罗盘方位与扫描弧。
  decorations: true
});
const districtParts: DistrictShowcasePart[] = [
  'baseMap',
  'provinceWall',
  'cityBoundaries',
  'cityLabels',
  'centerMarker',
  'decorations'
];
const partLabels: Record<DistrictShowcasePart, string> = {
  baseMap: '抬升影像瓦片',
  provinceWall: '省界墙',
  cityBoundaries: '市界线',
  cityLabels: '城市标签',
  centerMarker: '中心标记',
  decorations: '外围装饰'
};
const partShortLabels: Record<DistrictShowcasePart, string> = {
  baseMap: '瓦片',
  provinceWall: '省界',
  cityBoundaries: '市界',
  cityLabels: '标签',
  centerMarker: '中心',
  decorations: '装饰'
};

let map: WmcsViewer | undefined;
let showcase: DistrictShowcaseLayer | undefined;
let regionMask: MaskLayerRegion | undefined;
let disposed = false;

onMounted(async () => {
  if (!mapElement.value) return;

  // Cesium 1.124 使用 fromUrl 加载 terrain layer.json；旧版的构造器 url 写法已不再匹配类型定义。
  const demTerrain = await createTerrainProvider();
  map = new WmcsViewer(mapElement.value, {
    navigation: true,
    baseLayer: false,
    terrainProvider: demTerrain
  });
  // 示例场景只保留抬升影像瓦片，避免 Viewer 默认影像层泄漏到蒙版外部。
  map.viewer.imageryLayers.removeAll();
  configureScene(map);
  if (disposed || !map) return;

  const imageryProvider = new UrlTemplateImageryProvider({
    url: LOCAL_WORLD_TILES_URL,
    // 当前本地影像服务最高提供到 z=6，超过该级别会返回 404。
    maximumLevel: 6
  });

  regionMask = map.createMaskLayerRegion({
    color: maskColor.value,
    opacity: maskOpacity.value,
    show: maskVisible.value,
    showOutline: maskOutlineVisible.value,
    outlineColor: maskOutlineColor.value,
    outlineOpacity: 0.95,
    outlineWidth: 2,
    // 使用稳定的世界外框实体；避免 Globe 自定义材质在旧版 Cesium 中编译失败。
    global: false,
    bounds: [-179.9999, -85, 179.9999, 85],
    // 全球外框直接覆盖椭球面，避免贴地分类批处理裁剪大范围蒙版。
    clampToGround: false,
    height: 0
  });

  showcase = map.createDistrictShowcaseLayer({
    // 按西藏约 2,000 km 的东西跨度同比例放大参考示例的 15 km 墙高。
    height: 60_000,
    center: {
      longitude: 91.132212,
      latitude: 29.660361,
      label: '拉萨市'
    },
    provinceBounds: {
      west: 78.395377,
      south: 26.854991,
      east: 99.114343,
      north: 36.48208
    },
    assets: {
      provinceGeoJson: TIBET_PROVINCE_GEOJSON_URL,
      cityGeoJson: 'https://data.mars3d.cn/file/geojson/areas/540000_full.json'
    },
    // 瓦片被逐块请求并映射到 60 km 高的细分网格，不再使用单张省域图片。
    imageryProvider,
    imageryLevel: 6,
    imageryTileSubdivisions: 8,
    // 影像网格预留 DEM 高程采样；服务不可用时 createTerrainProvider 已回退椭球。
    elevatedTerrainProvider: demTerrain,
    elevatedTerrainLevel: 11,
    animationEnabled: animationEnabled.value,
    show: true
  });

  for (const [part, visible] of Object.entries(parts.value) as Array<[DistrictShowcasePart, boolean]>) {
    showcase.setPartShow(part, visible);
  }

  await loadShowcase();
});

/** 内网地形不可达时回退到椭球，保证展示主体和交互仍可正常使用。 */
async function createTerrainProvider(): Promise<TerrainProvider> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const request = CesiumTerrainProvider.fromUrl(TIBET_TERRAIN_URL, {
      requestWaterMask: false,
      requestVertexNormals: false
    });
    const timeout = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error('地形服务连接超时')),
        3_000
      );
    });
    return await Promise.race([request, timeout]);
  } catch (error) {
    console.warn('[DistrictShowcaseExample] 地形服务不可用，已回退到椭球地形。', error);
    return new EllipsoidTerrainProvider();
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

watch(animationEnabled, (enabled) => {
  showcase?.setAnimationEnabled(enabled);
});

watch(maskVisible, (visible) => {
  regionMask?.setShow(visible);
});

watch(maskColor, (color) => {
  regionMask?.setColor(color);
});

watch(maskOpacity, (opacity) => {
  regionMask?.setOpacity(opacity);
});

watch(maskOutlineVisible, (visible) => {
  regionMask?.setOutlineShow(visible);
});

watch(maskOutlineColor, (color) => {
  regionMask?.setOutlineColor(color);
});

watch(parts, (visibleParts) => {
  if (!showcase) return;
  for (const [part, visible] of Object.entries(visibleParts) as Array<[DistrictShowcasePart, boolean]>) {
    showcase.setPartShow(part, visible);
  }
}, { deep: true });

async function loadShowcase(force = false): Promise<void> {
  if (!showcase || !regionMask) return;
  loadState.value = 'loading';
  errorMessage.value = '';
  try {
    // 同一份省界数据既用于行政区展示，也作为区域例外孔洞，确保轮廓完全一致。
    await Promise.all([
      showcase.load(force),
      regionMask.loadRegion(TIBET_PROVINCE_GEOJSON_URL)
    ]);
    if (disposed) return;
    loadState.value = 'ready';
    await showcase.flyTo(0.9);
  } catch (error) {
    if (disposed) return;
    loadState.value = 'error';
    errorMessage.value = error instanceof Error ? error.message : String(error);
    console.error('[DistrictShowcaseExample] 加载西藏抬升影像失败。', error);
  }
}

function resetView(): void {
  void showcase?.flyTo(0.9);
}

function configureScene(instance: WmcsViewer): void {
  const scene = instance.viewer.scene;
  const showcaseBackground = Color.fromCssColorString('#02070e');
  scene.backgroundColor = showcaseBackground;
  scene.globe.baseColor = showcaseBackground;
  scene.globe.show = true;
  // 关闭地表大气边缘光，避免白色地平线遮盖影像抬升侧壁。
  scene.globe.showGroundAtmosphere = false;
  scene.skyAtmosphere.show = false;
  scene.skyBox.show = false;
  scene.sun.show = false;
  scene.moon.show = false;
  scene.globe.enableLighting = false;
  scene.fog.enabled = false;
  scene.postProcessStages.fxaa.enabled = true;
  scene.globe.depthTestAgainstTerrain = true;
}

onBeforeUnmount(() => {
  disposed = true;
  showcase = undefined;
  regionMask = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="district-showcase-example">
    <div ref="mapElement" class="district-showcase-example__map" />

    <header class="district-showcase-example__header">
      <div>
        <p class="district-showcase-example__eyebrow">DISTRICT SHOWCASE</p>
        <h1>行政区突出展示</h1>
        <p class="district-showcase-example__subtitle">西藏自治区 · 本地影像瓦片、真实地形与行政区动态标记</p>
      </div>
      <span class="district-showcase-example__status" :data-state="loadState">
        {{ loadState === 'loading' ? '加载中' : loadState === 'ready' ? '已就绪' : loadState === 'error' ? '加载失败' : '等待加载' }}
      </span>
    </header>

    <aside class="district-showcase-example__controls" aria-label="行政区展示控制">
      <div class="district-showcase-example__control-row">
        <button type="button" class="district-showcase-example__button" @click="resetView">重置视角</button>
        <button type="button" class="district-showcase-example__button" :disabled="loadState === 'loading'"
          @click="loadShowcase(true)">
          重新加载
        </button>
      </div>

      <label class="district-showcase-example__toggle district-showcase-example__toggle--accent">
        <span class="district-showcase-example__label-full">动态效果</span>
        <span class="district-showcase-example__label-short">动态</span>
        <input v-model="animationEnabled" type="checkbox" role="switch" aria-label="启用动态效果">
      </label>

      <section class="district-showcase-example__mask-settings" aria-label="区域蒙版设置">
        <div class="district-showcase-example__mask-heading">
          <span>区域蒙版</span>
          <strong>西藏自治区</strong>
        </div>

        <label class="district-showcase-example__mask-control">
          <span>蒙版颜色</span>
          <input v-model="maskColor" type="color" aria-label="设置蒙版颜色">
        </label>

        <label class="district-showcase-example__mask-control district-showcase-example__mask-control--range">
          <span>透明度</span>
          <input v-model.number="maskOpacity" type="range" min="0" max="1" step="0.05"
            aria-label="设置蒙版透明度">
          <output>{{ maskOpacity.toFixed(2) }}</output>
        </label>

        <label class="district-showcase-example__mask-control">
          <span>显示蒙版</span>
          <input v-model="maskVisible" type="checkbox" role="switch" aria-label="显示区域蒙版">
        </label>

        <label class="district-showcase-example__mask-control">
          <span>边界颜色</span>
          <input v-model="maskOutlineColor" type="color" aria-label="设置蒙版边界颜色">
        </label>

        <label class="district-showcase-example__mask-control">
          <span>显示边界</span>
          <input v-model="maskOutlineVisible" type="checkbox" role="switch" aria-label="显示西藏区域边界">
        </label>
      </section>

      <label v-for="part in districtParts" :key="part" class="district-showcase-example__toggle">
        <span class="district-showcase-example__label-full">{{ partLabels[part] }}</span>
        <span class="district-showcase-example__label-short">{{ partShortLabels[part] }}</span>
        <input v-model="parts[part]" type="checkbox" role="switch" :aria-label="`显示${partLabels[part]}`">
      </label>

      <p v-if="errorMessage" class="district-showcase-example__error" role="alert">{{ errorMessage }}</p>
    </aside>
  </div>
</template>

<style scoped>
.district-showcase-example,
.district-showcase-example__map {
  width: 100%;
  height: 100%;
}

.district-showcase-example {
  position: relative;
  overflow: hidden;
  min-height: 420px;
  background: #02070e;
}

.district-showcase-example__header,
.district-showcase-example__controls {
  position: absolute;
  z-index: 2;
  border: 1px solid rgb(91 180 227 / 34%);
  background: rgb(5 17 30 / 86%);
  box-shadow: 0 8px 24px rgb(0 0 0 / 28%);
  backdrop-filter: blur(10px);
}

.district-showcase-example__header {
  top: 14px;
  left: 50%;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  width: min(650px, calc(100% - 32px));
  padding: 14px 16px;
  transform: translateX(-50%);
}

.district-showcase-example__eyebrow {
  margin: 0 0 5px;
  color: #64cae4;
  font-size: 10px;
  letter-spacing: 0.12em;
}

.district-showcase-example h1 {
  margin: 0;
  color: #effbff;
  font-size: 18px;
  font-weight: 650;
}

.district-showcase-example__subtitle {
  margin: 5px 0 0;
  color: #9bb5c8;
  font-size: 12px;
}

.district-showcase-example__status {
  flex: 0 0 auto;
  padding: 5px 8px;
  border: 1px solid rgb(105 185 226 / 46%);
  color: #a8dff1;
  font-size: 11px;
}

.district-showcase-example__status[data-state='ready'] {
  border-color: rgb(65 219 162 / 55%);
  color: #8bf0c8;
}

.district-showcase-example__status[data-state='error'] {
  border-color: rgb(255 118 110 / 60%);
  color: #ffaaa4;
}

.district-showcase-example__controls {
  top: 112px;
  left: 14px;
  display: grid;
  gap: 9px;
  width: 220px;
  padding: 12px;
  color: #d5e8f0;
  font-size: 12px;
}

.district-showcase-example__control-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
  padding-bottom: 3px;
}

.district-showcase-example__button {
  min-height: 30px;
  border: 1px solid rgb(101 198 232 / 48%);
  border-radius: 3px;
  color: #dff8ff;
  background: rgb(11 49 72 / 80%);
  cursor: pointer;
  font-size: 11px;
}

.district-showcase-example__button:hover:not(:disabled) {
  border-color: #75e3ff;
  background: rgb(18 77 105 / 88%);
}

.district-showcase-example__button:disabled {
  cursor: wait;
  opacity: 0.55;
}

.district-showcase-example__toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: #a9bfca;
}

.district-showcase-example__toggle--accent {
  padding-bottom: 8px;
  border-bottom: 1px solid rgb(255 255 255 / 12%);
  color: #e2f6fb;
}

.district-showcase-example__toggle input {
  width: 30px;
  height: 16px;
  accent-color: #50d7e5;
}

.district-showcase-example__mask-settings {
  display: grid;
  gap: 8px;
  padding: 8px 0;
  border-top: 1px solid rgb(255 255 255 / 12%);
  border-bottom: 1px solid rgb(255 255 255 / 12%);
}

.district-showcase-example__mask-heading,
.district-showcase-example__mask-control {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.district-showcase-example__mask-heading {
  color: #e2f6fb;
  font-weight: 600;
}

.district-showcase-example__mask-heading strong {
  color: #71d8ff;
  font-size: 11px;
  font-weight: 500;
}

.district-showcase-example__mask-control {
  color: #a9bfca;
}

.district-showcase-example__mask-control input[type='color'] {
  width: 32px;
  height: 22px;
  padding: 1px;
  border: 1px solid rgb(101 198 232 / 42%);
  border-radius: 3px;
  background: #0b2738;
}

.district-showcase-example__mask-control input[type='checkbox'] {
  width: 30px;
  height: 16px;
  accent-color: #50d7e5;
}

.district-showcase-example__mask-control--range {
  display: grid;
  grid-template-columns: auto minmax(70px, 1fr) 30px;
}

.district-showcase-example__mask-control input[type='range'] {
  width: 100%;
  accent-color: #50d7e5;
}

.district-showcase-example__mask-control output {
  color: #71d8ff;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.district-showcase-example__label-short {
  display: none;
}

.district-showcase-example__error {
  margin: 2px 0 0;
  color: #ffaaa4;
  font-size: 11px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

@media (max-width: 640px) {
  .district-showcase-example__header {
    top: 8px;
    align-items: center;
    gap: 8px;
    width: calc(100% - 16px);
    padding: 9px 10px;
  }

  .district-showcase-example__eyebrow,
  .district-showcase-example__subtitle {
    display: none;
  }

  .district-showcase-example h1 {
    font-size: 15px;
  }

  .district-showcase-example__controls {
    top: auto;
    right: 112px;
    bottom: 58px;
    left: 8px;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    align-items: center;
    gap: 5px 7px;
    width: auto;
    padding: 7px;
    z-index: 6;
    background: rgb(5 17 30 / 96%);
    backdrop-filter: none;
  }

  .district-showcase-example__control-row {
    grid-column: 1 / -1;
    padding: 0;
  }

  .district-showcase-example__toggle,
  .district-showcase-example__toggle--accent {
    flex-direction: column;
    gap: 2px;
    padding: 0;
    border: 0;
    font-size: 10px;
  }

  .district-showcase-example__mask-settings {
    grid-column: 1 / -1;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px 12px;
    padding: 6px 0;
  }

  .district-showcase-example__mask-heading,
  .district-showcase-example__mask-control--range {
    grid-column: 1 / -1;
  }

  .district-showcase-example__label-full {
    display: none;
  }

  .district-showcase-example__label-short {
    display: inline;
  }

  .district-showcase-example__error {
    flex: 0 0 180px;
  }
}
</style>
