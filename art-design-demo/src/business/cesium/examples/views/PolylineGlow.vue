<template>
  <div class="demo">
    <div class="panel demo-panel">
      <div class="panel-head"><h2 class="panel-title">发光轨迹线</h2></div>
      <div class="panel-body">
        <div class="switch-row">
          <span>流动动画</span>
          <button class="switch" :class="{ on: flowing }" @click="flowing = !flowing"></button>
        </div>
        <div class="section-label">发光强度</div>
        <input v-model.number="power" type="range" min="0.1" max="1.5" step="0.05" />
        <p class="note">PolylineGlow 材质整体替换才能改颜色，不能直接改子属性。</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 示例 05：PolylineGlow 材质与动态流动效果。 */
import { onBeforeUnmount, ref, watch } from 'vue'
import * as Cesium from 'cesium'
import type { Viewer } from 'cesium'
import { ROUTE, THEME } from '@demo/config/scene'
import { useExampleDebug, switchControl, rangeControl } from '../debug'

const props = defineProps<{ viewer: Viewer }>()
const flowing = ref(true)
const power = ref(0.6)

const positions = Cesium.Cartesian3.fromDegreesArray(ROUTE.flatMap((p) => [p[0], p[1]]))
const color = Cesium.Color.fromCssColorString(THEME.primary)
const entity = props.viewer.entities.add({
  polyline: {
    positions,
    width: 6,
    material: new Cesium.PolylineGlowMaterialProperty({
      glowPower: power.value,
      taperPower: 0.7,
      color
    })
  }
})

function applyMaterial(): void {
  entity.polyline!.material = new Cesium.PolylineGlowMaterialProperty({
    glowPower: power.value,
    taperPower: 0.7,
    color
  })
}
watch(power, applyMaterial)

let rafId = 0
let phase = 0
function frame(): void {
  if (flowing.value) {
    phase = (phase + 0.02) % 1
    entity.polyline!.material = new Cesium.PolylineGlowMaterialProperty({
      glowPower: power.value * (0.7 + 0.3 * Math.sin(phase * Math.PI * 2)),
      taperPower: 0.7,
      color
    })
  }
  rafId = requestAnimationFrame(frame)
}
rafId = requestAnimationFrame(frame)

useExampleDebug('polyline-glow', () => [
  switchControl('流动动画', flowing),
  rangeControl('发光强度', power, 0.1, 1.5, 0.05)
])

onBeforeUnmount(() => {
  cancelAnimationFrame(rafId)
  props.viewer.entities.remove(entity)
})
</script>

<style scoped>
.demo { position: absolute; inset: 0; pointer-events: none; }
.demo-panel { position: absolute; z-index: 10; top: 16px; left: 16px; width: 260px; pointer-events: auto; }
input[type='range'] { width: 100%; accent-color: var(--c-primary); }
.note { margin: 12px 0 0; font-size: 11px; line-height: 1.6; color: var(--c-muted); }
</style>
