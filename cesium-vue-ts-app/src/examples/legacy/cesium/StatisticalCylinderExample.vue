<script setup lang="ts">
import {
  StatisticalCylinderLayer,
  WmcsViewer,
  type StatisticalCylinderDatum
} from '@wmcs/cesium';
import {
  Cartesian3,
  Color,
  ColorMaterialProperty,
  ConstantProperty,
  GeoJsonDataSource,
  Math as CesiumMath,
} from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import provinceGeoJson from '../../../../../../../packages/wmcs-cesium/src/globe-layer/省界.json';

const mapElement = ref<HTMLElement>();
const selectedName = ref('全国区域经济');
let map: WmcsViewer | undefined;
let cylinderLayer: StatisticalCylinderLayer | undefined;
let disposed = false;

const CITY_DATA: StatisticalCylinderDatum[] = [
  { id: 'beijing', name: '北京市', longitude: 116.41, latitude: 39.9, segments: parts(437.6), history: years(3610, 4376) },
  { id: 'shenyang', name: '沈阳市', longitude: 123.43, latitude: 41.8, segments: parts(312.5), history: years(2510, 3125) },
  { id: 'xian', name: '西安市', longitude: 108.94, latitude: 34.34, segments: parts(240.1), history: years(1860, 2401) },
  { id: 'nanjing', name: '南京市', longitude: 118.8, latitude: 32.06, segments: parts(376.3), history: years(2980, 3763) },
  { id: 'wuhan', name: '武汉市', longitude: 114.31, latitude: 30.59, segments: parts(531.9), history: years(4060, 5319) },
  { id: 'chengdu', name: '成都市', longitude: 104.07, latitude: 30.67, segments: parts(203.1), history: years(1510, 2031) },
  { id: 'kunming', name: '昆明市', longitude: 102.83, latitude: 24.88, segments: parts(181.2), history: years(1420, 1812) },
  { id: 'guangzhou', name: '广州市', longitude: 113.27, latitude: 23.13, segments: parts(401.3), history: years(3150, 4013) },
  { id: 'urumqi', name: '乌鲁木齐市', longitude: 87.62, latitude: 43.82, segments: parts(216.1), history: years(1630, 2161) }
];

function parts(total: number) {
  return [
    { name: '第一产业', value: Number((total * 0.36).toFixed(2)), color: '#2f8ed8' },
    { name: '第二产业', value: Number((total * 0.42).toFixed(2)), color: '#f4b942' },
    { name: '第三产业', value: Number((total * 0.22).toFixed(2)), color: '#ff6b5f' }
  ];
}

function years(start: number, end: number) {
  return ['2020', '2021', '2022', '2023', '2024'].map((label, index) => ({
    label,
    value: Math.round(start + (end - start) * index / 4)
  }));
}

onMounted(async () => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  configureDarkScene(map);
  if (disposed || !map) return;
  await addProvinceBackground(map);
  if (disposed || !map) return;

  cylinderLayer = map.createStatisticalCylinderLayer({
    radius: 28_000,
    heightScale: 380,
    minimumSegmentHeight: 5_000,
    unit: ' 亿元',
    valueFormatter: (value) => value.toFixed(2),
    onSelect: (event) => { selectedName.value = event?.data.name ?? '全国区域经济'; }
  });
  cylinderLayer.setData(CITY_DATA);

  // 固定一个斜视全国视角，保留地球弧度和黑色太空背景。
  map.viewer.camera.setView({
    destination: Cartesian3.fromDegrees(108.8, 31.8, 4_250_000),
    orientation: { heading: 0, pitch: CesiumMath.toRadians(-67), roll: 0 }
  });
});

function configureDarkScene(instance: WmcsViewer): void {
  const scene = instance.viewer.scene;
  scene.backgroundColor = Color.fromCssColorString('#03080f');
  scene.globe.baseColor = Color.fromCssColorString('#102945');
  scene.globe.showGroundAtmosphere = true;
  scene.globe.enableLighting = false;
  scene.fog.enabled = true;
  scene.fog.density = 0.00025;
  scene.skyAtmosphere.hueShift = -0.08;
  scene.skyAtmosphere.saturationShift = -0.35;
  scene.skyAtmosphere.brightnessShift = -0.28;
  scene.postProcessStages.fxaa.enabled = true;
}

async function addProvinceBackground(instance: WmcsViewer): Promise<void> {
  const source = await GeoJsonDataSource.load(provinceGeoJson as never, {
    clampToGround: false,
    fill: Color.TRANSPARENT,
    stroke: Color.fromCssColorString('#79aee8').withAlpha(0.78),
    strokeWidth: 1.2
  });
  if (disposed || instance.viewer.isDestroyed()) return;
  await instance.viewer.dataSources.add(source);
  const fills = ['#5c8fb8', '#6ba77d', '#a496c7', '#d2c76f', '#68b7c2', '#c49ea8'];
  source.entities.values.forEach((entity, index) => {
    if (!entity.polygon) return;
    entity.polygon.material = new ColorMaterialProperty(
      Color.fromCssColorString(fills[index % fills.length] ?? fills[0]!).withAlpha(0.48)
    );
    entity.polygon.outline = new ConstantProperty(true);
    entity.polygon.outlineColor = new ConstantProperty(Color.fromCssColorString('#b5d5ef').withAlpha(0.7));
  });
}

onBeforeUnmount(() => {
  disposed = true;
  cylinderLayer = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="statistical-cylinder-example">
    <div ref="mapElement" class="statistical-cylinder-example__map" />
    <header class="statistical-cylinder-example__title">
      <span>{{ selectedName }}</span>
      <strong>立体统计柱图</strong>
    </header>
  </div>
</template>

<style scoped>
.statistical-cylinder-example,
.statistical-cylinder-example__map {
  width: 100%;
  height: 100%;
}

.statistical-cylinder-example {
  position: relative;
  overflow: hidden;
  background: #03080f;
}

.statistical-cylinder-example__title {
  position: absolute;
  z-index: 2;
  top: 14px;
  left: 50%;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 34px;
  padding: 0 14px;
  border: 1px solid rgb(100 188 246 / 48%);
  border-radius: 4px;
  color: #d9f0ff;
  background: rgb(7 30 55 / 82%);
  box-shadow: 0 5px 18px rgb(0 0 0 / 28%);
  transform: translateX(-50%);
  pointer-events: none;
}

.statistical-cylinder-example__title span {
  color: #7ed3ff;
  font-size: 12px;
}

.statistical-cylinder-example__title strong {
  font-size: 13px;
}
</style>
