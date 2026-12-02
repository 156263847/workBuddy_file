<template>
  <div class="demo">
    <div class="panel demo-panel">
      <div class="panel-head"><h2 class="panel-title">影像底图</h2></div>
      <div class="panel-body">
        <div class="row">
          <button
            v-for="type in types"
            :key="type.value"
            class="btn compact"
            :class="{ active: active === type.value }"
            @click="switchTo(type.value)"
          >
            {{ type.label }}
          </button>
        </div>
        <div class="section-label">图层透明度</div>
        <input v-model.number="alpha" type="range" min="0" max="1" step="0.05" @input="applyAlpha" />
        <p class="note">{{ note }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 示例 02：底图切换。复用项目的 addBaseLayer，切图时先移除旧图层。 */
import { onBeforeUnmount, ref, watch } from 'vue'
import type { Viewer } from 'cesium'
import { addBaseLayer } from '@demo/cesium/layers'
import type { BaseLayerHandle } from '@demo/cesium/layers'
import type { BaseLayerType } from '@demo/types'
import { useExampleDebug, actionControl, rangeControl } from '../debug'

const props = defineProps<{ viewer: Viewer }>()

const types: { label: string; value: BaseLayerType }[] = [
  { label: 'Esri', value: 'esri' },
  { label: 'OSM', value: 'osm' },
  { label: '高德', value: 'gaode' }
]
const active = ref<BaseLayerType>('esri')
const alpha = ref(1)
const note = '高德为 GCJ-02 坐标，业务数据需纠偏后才可与底图对齐。'

let handle: BaseLayerHandle | null = null

function switchTo(type: BaseLayerType): void {
  handle?.remove()
  handle = addBaseLayer(props.viewer, type)
  handle.layer.alpha = alpha.value
  active.value = type
}
function applyAlpha(): void {
  if (handle) handle.layer.alpha = alpha.value
}
watch(alpha, applyAlpha)

useExampleDebug('base-layers', () => [
  ...types.map((type) => actionControl(`切换到 ${type.label}`, () => switchTo(type.value))),
  rangeControl('透明度', alpha, 0, 1, 0.05)
])

// 承载页已挂了一张默认 Esri 底图，这里替换成自己管理的图层
handle = addBaseLayer(props.viewer, 'esri')
props.viewer.imageryLayers.remove(props.viewer.imageryLayers.get(0), true)

onBeforeUnmount(() => handle?.remove())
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
input[type='range'] {
  width: 100%;
  accent-color: var(--c-primary);
}
.note {
  margin: 12px 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--c-muted);
}
</style>
