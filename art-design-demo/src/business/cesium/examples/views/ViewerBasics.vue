<template>
  <div class="demo">
    <div class="panel demo-panel">
      <div class="panel-head"><h2 class="panel-title">相机控制</h2></div>
      <div class="panel-body">
        <div class="metric-grid">
          <div class="metric"><span class="metric-label">相机高度</span><span class="metric-value">{{ height }} m</span></div>
          <div class="metric"><span class="metric-label">经度</span><span class="metric-value">{{ lon.toFixed(3) }}</span></div>
          <div class="metric"><span class="metric-label">纬度</span><span class="metric-value">{{ lat.toFixed(3) }}</span></div>
        </div>
        <div class="row">
          <button v-for="city in cities" :key="city.name" class="btn compact" @click="flyTo(city)">
            {{ city.name }}
          </button>
        </div>
        <div class="row"><button class="btn compact" @click="reset">重置视角</button></div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 示例 01：Viewer 初始化与相机控制。只演示相机，不改场景配置。 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import * as Cesium from 'cesium'
import type { Viewer } from 'cesium'
import { flyHome } from '@demo/cesium/viewer'
import { useExampleDebug, actionControl } from '../debug'

const props = defineProps<{ viewer: Viewer }>()

const cities = [
  { name: '北京', lon: 116.3975, lat: 39.9087, height: 3000 },
  { name: '上海', lon: 121.4737, lat: 31.2304, height: 4000 },
  { name: '广州', lon: 113.2644, lat: 23.1291, height: 4000 }
]
const height = ref(0)
const lon = ref(0)
const lat = ref(0)
let rafId = 0

function flyTo(city: (typeof cities)[number]): void {
  props.viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(city.lon, city.lat, city.height),
    duration: 2
  })
}
function reset(): void {
  flyHome(props.viewer, 2)
}

function sample(): void {
  const camera = props.viewer.camera
  const carto = Cesium.Cartographic.fromCartesian(camera.position)
  height.value = Math.round(carto.height)
  lon.value = Cesium.Math.toDegrees(carto.longitude)
  lat.value = Cesium.Math.toDegrees(carto.latitude)
  rafId = requestAnimationFrame(sample)
}

useExampleDebug('viewer-basics', () => [
  ...cities.map((city) => actionControl(`飞往 ${city.name}`, () => flyTo(city))),
  actionControl('重置视角', reset)
])

onMounted(() => {
  sample()
})
onBeforeUnmount(() => cancelAnimationFrame(rafId))
</script>

<style scoped>
.demo {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.demo-panel {
  position: absolute;
  z-index: 10;
  top: 16px;
  left: 16px;
  width: 260px;
  pointer-events: auto;
}
</style>
