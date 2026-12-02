<script setup lang="ts">
import {
  EightShapeFactory,
  WmcsViewer,
  type EightShape,
  type EightShapeCoordinate
} from '@wmcs/cesium';
import * as Cesium from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const status = ref('标准八字已加载，点击图形可编辑');
const shapeCount = ref(0);
const showUi = ref(false);
const selectedShape = ref<EightShape>();
const exported = ref('');
const showExportPanel = ref(false);
let map: WmcsViewer | undefined;
let factory: EightShapeFactory | undefined;
let drawingShape: EightShape | undefined;

const hasShapes = computed(() => shapeCount.value > 0);

function standardPoints(): EightShapeCoordinate[] {
  const center = { longitude: 115.86, latitude: 39.86, height: 0 };
  // 与 SDK 默认构型使用同一局部坐标：AD/BC 垂直 AC，B/D 对称偏移 25km。
  // 长距离下不使用球面逐点正算，避免 A/C 出现可见的纬度漂移。
  const radius = 6_378_137;
  const halfShort = 25_000;
  const axisLength = Math.sqrt(200_000 ** 2 - 50_000 ** 2);
  const halfAxis = axisLength / 2;
  const latitudeRadians = Cesium.Math.toRadians(center.latitude);
  const fromLocal = (x: number, y: number): EightShapeCoordinate => ({
    longitude: center.longitude + x / (radius * Math.max(Math.cos(latitudeRadians), 1e-8)) * 180 / Math.PI,
    latitude: center.latitude + y / radius * 180 / Math.PI,
    height: 0
  });
  return [
    fromLocal(-halfAxis, -halfShort),
    fromLocal(halfAxis, halfShort),
    fromLocal(halfAxis, -halfShort)
  ];
}

function bindShape(shape: EightShape): void {
  shape.on('drawUpdate', refreshExport);
  shape.on('editEnd', refreshExport);
  shape.on('editStart', () => {
    selectedShape.value = shape;
    showUi.value = true;
  });
  shape.on('drawEnd', () => {
    drawingShape = undefined;
    showUi.value = true;
    status.value = '八字绘制完成，可拖动 A/B/C/D 或矩形角点继续编辑';
    refreshExport();
  });
  shape.on('editEnd', () => {
    // 退出当前编辑态后隐藏辅助 UI；静态图形仍可再次点击进入编辑。
    showUi.value = Array.from(factory?.shapes ?? []).some((item) => item.getState() === 'edit');
    if (!showUi.value) selectedShape.value = undefined;
  });
}

function refreshExport(): void {
  const records = factory?.exportCoordinates() ?? [];
  shapeCount.value = records.length;
  exported.value = records.length ? JSON.stringify(records, null, 2) : '';
}

function restoreStandard(): void {
  if (!factory) return;
  factory.clear();
  const shape = factory.createFromPoints(standardPoints());
  bindShape(shape);
  status.value = '已恢复 200km × 50km 标准八字，点击图形可编辑';
  showUi.value = false;
  selectedShape.value = undefined;
  showExportPanel.value = false;
  refreshExport();
}

function startDrawing(): void {
  if (!factory) return;
  if (drawingShape?.getState() === 'drawing') factory.remove(drawingShape);
  selectedShape.value = undefined;
  drawingShape = factory.create();
  bindShape(drawingShape);
  status.value = '单击地图立即生成标准八字，可拖动四点或矩形角点调整';
  showExportPanel.value = false;
  refreshExport();
}

function clearAll(): void {
  factory?.clear();
  drawingShape = undefined;
  showUi.value = false;
  selectedShape.value = undefined;
  status.value = '已清空全部八字';
  showExportPanel.value = false;
  refreshExport();
}

function showExport(): void {
  refreshExport();
  showExportPanel.value = hasShapes.value;
  status.value = hasShapes.value ? '已刷新四点经纬度导出数据' : '当前没有可导出的八字';
}

function rotateSelected(degrees: number): void {
  selectedShape.value?.rotateByDegrees(degrees);
  status.value = `已旋转 ${degrees > 0 ? '+' : ''}${degrees}°`;
  refreshExport();
}

function saveSelected(): void {
  if (!selectedShape.value) return;
  const points = selectedShape.value.points.slice(0, 4).map((point) => {
    const cartographic = Cesium.Cartographic.fromCartesian(point);
    return {
      longitude: Cesium.Math.toDegrees(cartographic.longitude),
      latitude: Cesium.Math.toDegrees(cartographic.latitude),
      height: cartographic.height
    };
  });
  const record = { points: { A: points[0], B: points[1], C: points[2], D: points[3] } };
  const blob = new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'eight-shape.json';
  link.click();
  URL.revokeObjectURL(url);
  status.value = '已保存当前八字坐标';
}

function deleteSelected(): void {
  if (!selectedShape.value || !factory) return;
  factory.remove(selectedShape.value);
  selectedShape.value = undefined;
  showUi.value = false;
  status.value = '已删除当前八字';
  refreshExport();
}

onMounted(() => {
  if (!mapElement.value) return;
  map = new WmcsViewer(mapElement.value, { navigation: true });
  map.viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#153749');
  map.viewer.scene.postProcessStages.fxaa.enabled = true;
  map.viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(116.42, 39.92, 360_000)
  });
  factory = new EightShapeFactory(Cesium, map.viewer, {
    // 八字本体不填充面色，仅保留红色轮廓和外围虚线矩形。
    material: new Cesium.Color(0, 0, 0, 0),
    outlineMaterial: new Cesium.PolylineDashMaterialProperty({
      color: Cesium.Color.RED,
      dashLength: 16
    }),
    outlineWidth: 3
  });
  restoreStandard();
});

onBeforeUnmount(() => {
  factory?.clear();
  factory = undefined;
  drawingShape = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="eight-example">
    <div ref="mapElement" class="eight-example__map" />

    <section v-if="showUi || !hasShapes" class="eight-example__tools" aria-label="八字标绘工具">
      <div class="eight-example__actions">
        <button type="button" title="开始绘制新的八字" @click="startDrawing">新建八字</button>
        <button type="button" title="恢复 200km × 50km 标准示例" @click="restoreStandard">标准形</button>
        <button type="button" title="刷新四点经纬度" @click="showExport">导出坐标</button>
        <button type="button" title="清空全部八字" :disabled="!hasShapes" @click="clearAll">清空</button>
      </div>
      <pre v-if="showExportPanel && exported" class="eight-example__export"><code>{{ exported }}</code></pre>
    </section>

    <nav v-if="showUi && selectedShape" class="eight-example__toolbar" aria-label="当前八字操作">
      <button type="button" title="逆时针旋转 15 度" @click="rotateSelected(-15)">↶ 旋转</button>
      <button type="button" title="顺时针旋转 15 度" @click="rotateSelected(15)">↷ 旋转</button>
      <button type="button" title="保存当前八字坐标" @click="saveSelected">⇩ 保存</button>
      <button type="button" title="新建其他八字" @click="startDrawing">＋ 添加</button>
      <button type="button" title="删除当前八字" @click="deleteSelected">⌫ 删除</button>
    </nav>
  </div>
</template>

<style scoped>
.eight-example,
.eight-example__map {
  width: 100%;
  height: 100%;
}

.eight-example {
  position: relative;
  overflow: hidden;
  background: #101820;
}

.eight-example__tools {
  position: absolute;
  z-index: 2;
  top: 14px;
  border: 1px solid rgb(255 255 255 / 22%);
  border-radius: 6px;
  color: #f4f8fa;
  background: rgb(15 27 35 / 90%);
  box-shadow: 0 8px 22px rgb(0 0 0 / 26%);
}

.eight-example__tools {
  right: 14px;
  display: grid;
  gap: 8px;
  width: min(360px, calc(100% - 28px));
  padding: 9px;
}

.eight-example__actions {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.eight-example__actions button {
  min-height: 30px;
  border: 1px solid rgb(255 255 255 / 24%);
  border-radius: 4px;
  padding: 5px 7px;
  color: #dce8ed;
  font-size: 10px;
  background: rgb(255 255 255 / 7%);
  cursor: pointer;
}

.eight-example__actions button:hover:not(:disabled) {
  border-color: #5ad2e6;
  color: #ffffff;
}

.eight-example__actions button:disabled {
  opacity: 0.4;
  cursor: default;
}

.eight-example__toolbar {
  position: absolute;
  z-index: 3;
  bottom: 18px;
  left: 50%;
  display: flex;
  align-items: center;
  gap: 4px;
  transform: translateX(-50%);
  padding: 6px;
  border: 1px solid rgb(255 255 255 / 28%);
  border-radius: 6px;
  background: rgb(15 27 35 / 94%);
  box-shadow: 0 8px 22px rgb(0 0 0 / 28%);
}

.eight-example__toolbar button {
  min-width: 68px;
  min-height: 30px;
  border: 1px solid rgb(255 255 255 / 20%);
  border-radius: 4px;
  padding: 5px 9px;
  color: #dce8ed;
  font-size: 11px;
  background: rgb(255 255 255 / 7%);
  cursor: pointer;
}

.eight-example__toolbar button:hover {
  border-color: #5ad2e6;
  color: #ffffff;
}

.eight-example__export {
  max-height: 250px;
  margin: 0;
  overflow: auto;
  padding: 8px;
  border: 1px solid rgb(255 255 255 / 10%);
  border-radius: 4px;
  color: #9edbcf;
  font-size: 9px;
  line-height: 1.45;
  background: rgb(3 12 17 / 70%);
}

@media (max-width: 760px) {
  .eight-example__tools {
    top: auto;
    bottom: 14px;
    left: 14px;
    width: auto;
  }

  .eight-example__toolbar {
    right: 14px;
    bottom: 14px;
    left: 14px;
    justify-content: center;
    transform: none;
  }

  .eight-example__toolbar button {
    min-width: 0;
    flex: 1;
    padding-inline: 5px;
  }

  .eight-example__export {
    max-height: 150px;
  }
}
</style>
