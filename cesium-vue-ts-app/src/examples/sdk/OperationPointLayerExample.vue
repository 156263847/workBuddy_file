<script setup lang="ts">
import { OperationPointLayer, WmcsViewer } from '@wmcs/cesium';
import { Color } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const lastAction = ref('在作业点或范围圈上点击右键');
let map: WmcsViewer | undefined;
let operationPoints: OperationPointLayer | undefined;

onMounted(() => {
  if (!mapElement.value) return;

  // 此示例独立创建 Viewer，不复用其他 Cesium 示例的球体或事件处理器。
  map = new WmcsViewer(mapElement.value, { navigation: true });
  map.viewer.scene.globe.baseColor = Color.fromCssColorString('#24536b');
  operationPoints = new OperationPointLayer(map.viewer, {
    onMenuAction: ({ item, point }) => {
      lastAction.value = `${point.name}：${item.label}`;
    }
  });
  operationPoints.upsert({
    id: 'beijing-operation-point',
    name: '北京作业点',
    longitude: 116.4,
    latitude: 39.9,
    radiusMeters: 20_000
  });
  void operationPoints.flyTo('beijing-operation-point');
});

onBeforeUnmount(() => {
  operationPoints?.destroy();
  operationPoints = undefined;
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="operation-point-example">
    <div ref="mapElement" class="operation-point-example__map" />
  </div>
</template>

<style scoped>
.operation-point-example,
.operation-point-example__map {
  width: 100%;
}

.operation-point-example {
  position: relative;
  height: 100%;
  overflow: hidden;
  background: #101820;
}

.operation-point-example__map {
  height: 100%;
}
</style>
