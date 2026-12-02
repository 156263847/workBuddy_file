<script setup lang="ts">
import { WmcsViewer } from '@wmcs/cesium';
import { Cartesian3 } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
let map: WmcsViewer | undefined;

onMounted(() => {
  if (!mapElement.value) return;

  map = new WmcsViewer(mapElement.value, { navigation: true });
  map.viewer.camera.setView({
    destination: Cartesian3.fromDegrees(106.5, 35.5, 5_600_000)
  });
});

onBeforeUnmount(() => {
  map?.destroy();
  map = undefined;
});
</script>

<template>
  <div class="viewer-example">
    <div ref="mapElement" class="viewer-example__map" />
    <!-- <span class="viewer-example__label">WmcsViewer 默认保障底图</span> -->
  </div>
</template>

<style scoped>
.viewer-example,
.viewer-example__map {
  width: 100%;
}

.viewer-example {
  position: relative;
  height: 100%;
  overflow: hidden;
  background: #101820;
}

.viewer-example__map {
  height: 100%;
}

.viewer-example__label {
  position: absolute;
  z-index: 2;
  top: 14px;
  left: 14px;
  padding: 7px 10px;
  border: 1px solid rgb(255 255 255 / 24%);
  border-radius: 4px;
  color: #f4f8fa;
  background: rgb(17 27 35 / 82%);
  font-size: 11px;
  pointer-events: none;
}
</style>
