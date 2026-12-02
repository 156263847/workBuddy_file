<template>
  <div class="demo">
    <div class="panel demo-panel">
      <div class="panel-head"><h2 class="panel-title">建筑白模拾取</h2></div>
      <div class="panel-body">
        <div class="metric-grid">
          <div class="metric"><span class="metric-label">建筑数</span><span class="metric-value">{{ count }}</span></div>
          <div class="metric"><span class="metric-label">悬停</span><span class="metric-value hover">{{ hoverCode }}</span></div>
        </div>
        <div class="section-label">选中建筑</div>
        <p class="picked">{{ selected || '点击建筑查看编码' }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 示例 06：复用 cityBase 模块演示程序生成白模与拾取。 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { Viewer } from 'cesium'
import { createCityBase } from '@demo/modules/cityBase'
import { createPicker } from '@demo/modules/picker'
import { runtime } from '@demo/runtime'
import { THEME } from '@demo/config/scene'
import { flyHome } from '@demo/cesium/viewer'
import { useExampleDebug, actionControl } from '../debug'
import type { BuildingRecord, CityModule, PickerModule } from '@demo/types'

const props = defineProps<{ viewer: Viewer }>()
const count = ref(0)
const hoverCode = ref('—')
const selected = ref('')

let city: CityModule | null = null
let picker: PickerModule | null = null

useExampleDebug('building-3d', () => [
  actionControl('飞回中心', () => flyHome(props.viewer, 2)),
  actionControl('清除选中', () => {
    city?.setSelected(null)
    selected.value = ''
  })
])

onMounted(() => {
  city = createCityBase(props.viewer, { accent: THEME.primary })
  city.build()
  count.value = city.records.length
  runtime.viewer = props.viewer

  picker = createPicker(props.viewer, {
    resolve: (entity) => city?.find(entity) ?? null,
    onHover: (record: BuildingRecord | null) => {
      city?.setHover(record)
      hoverCode.value = record?.code ?? '—'
    },
    onSelect: (record: BuildingRecord | null) => {
      city?.setSelected(record)
      selected.value = record
        ? `${record.code} · 高度 ${Math.round(record.height)} m`
        : ''
    }
  })
})

onBeforeUnmount(() => {
  picker?.destroy()
  city?.destroy()
  runtime.viewer = null
})
</script>

<style scoped>
.demo { position: absolute; inset: 0; pointer-events: none; }
.demo-panel { position: absolute; z-index: 10; top: 16px; left: 16px; width: 260px; pointer-events: auto; }
.metric-value.hover { font-size: 13px; }
.picked { margin: 8px 0 0; font-size: 12px; color: var(--c-primary); }
</style>
