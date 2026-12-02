<template>
  <div class="demo">
    <div class="panel demo-panel">
      <div class="panel-head"><h2 class="panel-title">电子围栏报警</h2></div>
      <div class="panel-body">
        <div class="metric-grid">
          <div class="metric"><span class="metric-label">当前位置</span><span class="metric-value">{{ position }}</span></div>
          <div class="metric"><span class="metric-label">状态</span><span class="metric-value" :class="{ danger: !inside }">{{ inside ? '围栏内' : '越界' }}</span></div>
        </div>
        <div class="row"><button class="btn compact" @click="start = !start">{{ start ? '暂停' : '继续' }}移动</button></div>
        <div class="section-label">报警记录</div>
        <div class="alarm-list">
          <p v-if="!alarms.length" class="alarm-empty">暂无报警</p>
          <p v-for="(item, i) in alarms" :key="i" class="alarm-item">
            <span class="alarm-text">{{ item.text }}</span>
            <span class="alarm-time">{{ item.time }}</span>
          </p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 示例 07：复用 fence + alarm 模块演示射线法越界判定与边沿触发报警。 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { Viewer } from 'cesium'
import { createFence } from '@demo/modules/fence'
import { createAlarmWatcher } from '@demo/modules/alarm'
import type { AlarmWatcher } from '@demo/modules/alarm'
import { FENCE_RING, ROUTE, THEME } from '@demo/config/scene'
import { useExampleDebug, switchControl, rangeControl, actionControl } from '../debug'
import type { FenceModule } from '@demo/types'

const props = defineProps<{ viewer: Viewer }>()
const position = ref('—')
const inside = ref(true)
const start = ref(true)
const speed = ref(1)
const alarms = ref<{ text: string; time: string }[]>([])

let fence: FenceModule | null = null
let watcher: AlarmWatcher | null = null
let rafId = 0
let lastTime = 0
let progress = 0

function frame(now: number): void {
  const dt = Math.min((now - lastTime) / 1000, 0.12)
  lastTime = now
  if (start.value) progress = (progress + dt * 0.06 * speed.value) % 1

  // 沿路线插值得到模拟车辆位置
  const index = progress * (ROUTE.length - 1)
  const i = Math.floor(index)
  const t = index - i
  const a = ROUTE[i]
  const b = ROUTE[Math.min(i + 1, ROUTE.length - 1)]
  const lon = a[0] + (b[0] - a[0]) * t
  const lat = a[1] + (b[1] - a[1]) * t
  const isInside = fence?.contains(lon, lat) ?? true

  position.value = `${lon.toFixed(4)}, ${lat.toFixed(4)}`
  inside.value = isInside
  watcher?.update(lon, lat, isInside)
  rafId = requestAnimationFrame(frame)
}

useExampleDebug('fence-alarm', () => [
  switchControl('车辆移动', start),
  rangeControl('移动速度', speed, 0.2, 4, 0.2, 'x'),
  actionControl('清除报警', () => (alarms.value = []))
])

onMounted(() => {
  fence = createFence(props.viewer, FENCE_RING, THEME.primary)
  watcher = createAlarmWatcher({
    onAlarm: (lon, lat) => {
      alarms.value.unshift({
        text: `越界 ${lon.toFixed(3)}, ${lat.toFixed(3)}`,
        time: new Date().toLocaleTimeString('zh-CN', { hour12: false })
      })
      alarms.value = alarms.value.slice(0, 5)
    }
  })
  lastTime = performance.now()
  rafId = requestAnimationFrame(frame)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(rafId)
  watcher?.reset()
  fence?.destroy()
})
</script>

<style scoped>
.demo { position: absolute; inset: 0; pointer-events: none; }
.demo-panel { position: absolute; z-index: 10; top: 16px; left: 16px; width: 280px; pointer-events: auto; }
.metric-value { font-size: 12px; }
.metric-value.danger { color: var(--c-danger); }
.alarm-list { max-height: 130px; overflow-y: auto; }
.alarm-item { display: flex; justify-content: space-between; gap: 8px; margin: 6px 0 0; font-size: 11px; }
.alarm-text { color: var(--c-danger); }
.alarm-time { color: var(--c-muted); }
.alarm-empty { font-size: 11px; color: var(--c-muted); }
</style>
