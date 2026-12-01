<template>
  <div ref="containerRef" class="map-view"></div>
</template>

<script setup lang="ts">
/**
 * 地图装配层
 * ------------------------------------------------------------------
 * 只负责创建 / 销毁模块、驱动帧循环、同步 Store 变化。
 * 业务细节都在 modules/ 里，这里不写具体的三维逻辑。
 */

import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { addBaseLayer } from '@/cesium/layers'
import { createViewer, destroyViewer, flyHome, observeResize } from '@/cesium/viewer'
import { FENCE_RING, ROUTE } from '@/config/scene'
import { createAlarmWatcher } from '@/modules/alarm'
import { createCityBase } from '@/modules/cityBase'
import { createFence } from '@/modules/fence'
import { createPicker } from '@/modules/picker'
import { createTrack } from '@/modules/track'
import { runtime } from '@/runtime'
import { useAlarmStore } from '@/stores/alarm'
import { useBuildingStore } from '@/stores/building'
import { useSimStore } from '@/stores/sim'
import { useThemeStore } from '@/stores/theme'
import { useUiStore } from '@/stores/ui'
import type { CityModule, FenceModule, PickerModule, TrackModule } from '@/types'

const containerRef = ref<HTMLDivElement | null>(null)

const theme = useThemeStore()
const ui = useUiStore()
const sim = useSimStore()
const alarmStore = useAlarmStore()
const buildingStore = useBuildingStore()

let city: CityModule | null = null
let fence: FenceModule | null = null
let track: TrackModule | null = null
let picker: PickerModule | null = null
let baseLayer: { remove(): void } | null = null
let watcher: ReturnType<typeof createAlarmWatcher> | null = null

let stopResize: (() => void) | null = null
let rafId = 0
let lastTime = 0
let fpsFrames = 0
let fpsElapsed = 0
let metricElapsed = 0

function frame(now: number): void {
  // 切后台回来 dt 会变成几秒，钳制上限防止车辆瞬移
  const dt = Math.min((now - lastTime) / 1000, 0.12)
  lastTime = now

  if (sim.playing && track) {
    track.update(dt * sim.speed)
    const position = track.getPosition()
    watcher?.update(position.lon, position.lat, fence?.contains(position.lon, position.lat) ?? true)
  }

  fpsFrames++
  fpsElapsed += dt
  metricElapsed += dt
  if (fpsElapsed >= 0.5) {
    sim.setFps(Math.round(fpsFrames / fpsElapsed))
    fpsFrames = 0
    fpsElapsed = 0
  }
  if (metricElapsed >= 0.5) {
    sim.setProgress(track?.getProgress() ?? 0)
    sim.setEntityCount(runtime.viewer?.entities.values.length ?? 0)
    metricElapsed = 0
  }

  rafId = requestAnimationFrame(frame)
}

onMounted(() => {
  const container = containerRef.value
  if (!container || runtime.viewer) return

  const viewer = createViewer(container)
  runtime.viewer = viewer

  baseLayer = addBaseLayer(viewer)
  city = createCityBase(viewer, { accent: theme.accent })
  city.build()
  fence = createFence(viewer, FENCE_RING, theme.accent)
  track = createTrack(viewer, ROUTE, theme.accent)

  picker = createPicker(viewer, {
    resolve: (entity) => city?.find(entity) ?? null,
    onHover: (record) => {
      city?.setHover(record)
      runtime.hovered = record
    },
    onSelect: (record) => {
      city?.setSelected(record)
      runtime.selected = record
      buildingStore.select(record)
    }
  })

  watcher = createAlarmWatcher({
    onAlarm: (lon, lat) => alarmStore.push('巡检车越出电子围栏', lon, lat)
  })

  stopResize = observeResize(viewer, container)
  flyHome(viewer, 2.6)
  lastTime = performance.now()
  rafId = requestAnimationFrame(frame)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(rafId)
  stopResize?.()
  picker?.destroy()
  watcher?.reset()
  city?.destroy()
  fence?.destroy()
  track?.destroy()
  baseLayer?.remove()
  runtime.viewer = null
  destroyViewer()
})

watch(
  () => theme.accent,
  (hex) => {
    city?.setAccent(hex)
    fence?.setAccent(hex)
    track?.setAccent(hex)
  }
)
watch(
  () => ui.showFence,
  (visible) => fence?.setVisible(visible)
)
watch(
  () => ui.showTrack,
  (visible) => track?.setVisible(visible)
)
watch(
  () => ui.showBuildings,
  (visible) => city?.setVisible(visible)
)
</script>

<style scoped>
.map-view {
  position: absolute;
  inset: 0;
}
</style>
