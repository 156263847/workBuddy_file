<template>
  <div class="demo">
    <div class="panel demo-panel">
      <div class="panel-head"><h2 class="panel-title">图标标注</h2></div>
      <div class="panel-body">
        <div class="switch-row">
          <span>显示标注</span>
          <button class="switch" :class="{ on: show }" @click="show = !show"></button>
        </div>
        <div class="section-label">说明</div>
        <p class="note">图标与文字共用锚点，随相机距离自动显隐，避免远距离标签堆叠遮挡画面。</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 示例 04：Billboard + Label 组合，按相机距离控制显隐。 */
import { onBeforeUnmount, ref, watch } from 'vue'
import * as Cesium from 'cesium'
import type { Entity, Viewer } from 'cesium'
import { CENTER, THEME } from '@demo/config/scene'
import { useExampleDebug, switchControl } from '../debug'

const props = defineProps<{ viewer: Viewer }>()
const show = ref(true)

function makePin(color: string): string {
  const canvas = document.createElement('canvas')
  canvas.width = 32
  canvas.height = 32
  const ctx = canvas.getContext('2d')!
  ctx.beginPath()
  ctx.arc(16, 16, 12, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
  ctx.lineWidth = 3
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()
  return canvas.toDataURL()
}

const sites = [
  { name: '气象站 A', offset: -0.006, lat: 39.9102 },
  { name: '气象站 B', offset: 0.006, lat: 39.9071 },
  { name: '作业点 C', offset: 0.0, lat: 39.914 }
]
const primary = THEME.primary
const entities: Entity[] = sites.map((site) =>
  props.viewer.entities.add({
    position: Cesium.Cartesian3.fromDegrees(CENTER.lon + site.offset, site.lat, 60),
    billboard: {
      image: makePin(primary),
      width: 28,
      height: 28,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 9000)
    },
    label: {
      text: site.name,
      font: '12px sans-serif',
      fillColor: Cesium.Color.fromCssColorString(THEME.text),
      outlineColor: Cesium.Color.BLACK,
      outlineWidth: 3,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      pixelOffset: new Cesium.Cartesian2(0, -34),
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 6000)
    }
  })
)

watch(show, (value) => entities.forEach((entity) => (entity.show = value)))
useExampleDebug('billboard-label', () => [switchControl('显示标注', show)])
onBeforeUnmount(() => entities.forEach((entity) => props.viewer.entities.remove(entity)))
</script>

<style scoped>
.demo { position: absolute; inset: 0; pointer-events: none; }
.demo-panel { position: absolute; z-index: 10; top: 16px; left: 16px; width: 260px; pointer-events: auto; }
.note { margin: 8px 0 0; font-size: 11px; line-height: 1.6; color: var(--c-muted); }
</style>
