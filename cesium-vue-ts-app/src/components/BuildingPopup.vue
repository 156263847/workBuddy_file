<template>
  <Transition name="fade">
    <div
      v-if="building.selected && visible"
      class="building-popup"
      :style="{ left: position.left, top: position.top, transform: 'translate(-50%, -100%)' }"
    >
      <p class="building-code">{{ building.selected.code }}</p>
      <p class="building-meta">
        高度 {{ building.selected.height }}m ·
        {{ building.selected.kind === 'osm' ? 'OSM 轮廓' : '程序生成' }}
      </p>
      <p class="building-meta">
        {{ building.selected.lon.toFixed(5) }}, {{ building.selected.lat.toFixed(5) }}
      </p>
    </div>
  </Transition>
</template>

<script setup lang="ts">
/**
 * 建筑信息弹窗
 * ------------------------------------------------------------------
 * 位置不是写死的：每帧用 SceneTransforms 把建筑中心投影成屏幕坐标，
 * 旋转 / 缩放 / 飞行时弹窗会跟着建筑走。
 */

import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import * as Cesium from 'cesium'
import { getViewer } from '@/cesium/viewer'
import { useBuildingStore } from '@/stores/building'

const building = useBuildingStore()
const visible = ref(false)
const position = reactive({ left: '0px', top: '0px' })

let rafId = 0

function update(): void {
  const record = building.selected
  const viewer = getViewer()

  if (record && viewer && !viewer.isDestroyed()) {
    const cartesian = Cesium.Cartesian3.fromDegrees(record.lon, record.lat, record.height + 8)
    const windowPosition = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, cartesian)
    if (windowPosition) {
      position.left = `${windowPosition.x}px`
      position.top = `${windowPosition.y}px`
      visible.value = true
    } else {
      visible.value = false
    }
  } else {
    visible.value = false
  }

  rafId = requestAnimationFrame(update)
}

onMounted(() => {
  rafId = requestAnimationFrame(update)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(rafId)
})
</script>
