<template>
  <div class="demo">
    <div class="panel demo-panel">
      <div class="panel-head"><h2 class="panel-title">轨迹回放</h2></div>
      <div class="panel-body">
        <div class="metric-grid">
          <div class="metric"><span class="metric-label">进度</span><span class="metric-value">{{ Math.round(progress * 100) }}%</span></div>
          <div class="metric"><span class="metric-label">位置</span><span class="metric-value small">{{ position }}</span></div>
        </div>
        <div class="row">
          <button class="btn compact" @click="playing = !playing">{{ playing ? '暂停' : '播放' }}</button>
          <button v-for="s in speeds" :key="s" class="btn compact" :class="{ active: speed === s }" @click="speed = s">{{ s }}x</button>
        </div>
        <p class="note">Catmull-Rom 插值把 9 个航点平滑成连续曲线，车辆沿曲线匀速前进。</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 示例 08：复用 track 模块演示 Catmull-Rom 平滑航迹与回放控制。 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { Viewer } from 'cesium'
import { createTrack } from '@demo/modules/track'
import { ROUTE, THEME } from '@demo/config/scene'
import { useExampleDebug, switchControl, actionControl } from '../debug'
import type { TrackModule } from '@demo/types'

const props = defineProps<{ viewer: Viewer }>()
const playing = ref(true)
const speed = ref(1)
const speeds = [0.5, 1, 2, 4]
const progress = ref(0)
const position = ref('—')

let track: TrackModule | null = null
let rafId = 0
let lastTime = 0

function frame(now: number): void {
  const dt = Math.min((now - lastTime) / 1000, 0.12)
  lastTime = now
  if (playing.value && track) track.update(dt * speed.value)
  progress.value = track?.getProgress() ?? 0
  const pos = track?.getPosition()
  if (pos) position.value = `${pos.lon.toFixed(4)}, ${pos.lat.toFixed(4)}`
  rafId = requestAnimationFrame(frame)
}

useExampleDebug('track-replay', () => [
  switchControl('播放', playing),
  ...speeds.map((value) => actionControl(`${value}x 倍速`, () => (speed.value = value)))
])

onMounted(() => {
  track = createTrack(props.viewer, ROUTE, THEME.primary)
  lastTime = performance.now()
  rafId = requestAnimationFrame(frame)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(rafId)
  track?.destroy()
})
</script>

<style scoped>
.demo { position: absolute; inset: 0; pointer-events: none; }
.demo-panel { position: absolute; z-index: 10; top: 16px; left: 16px; width: 280px; pointer-events: auto; }
.metric-value.small { font-size: 12px; }
.note { margin: 12px 0 0; font-size: 11px; line-height: 1.6; color: var(--c-muted); }
</style>
