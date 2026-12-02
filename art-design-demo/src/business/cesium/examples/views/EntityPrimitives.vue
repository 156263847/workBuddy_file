<template>
  <div class="demo">
    <div class="panel demo-panel">
      <div class="panel-head"><h2 class="panel-title">点线面实体</h2></div>
      <div class="panel-body">
        <div class="row">
          <button v-for="item in toggles" :key="item.key" class="btn compact" :class="{ active: visible[item.key] }" @click="toggle(item.key)">
            {{ item.label }}
          </button>
        </div>
        <div class="section-label">点击地图上的实体</div>
        <p class="picked">{{ picked || '尚未选中' }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 示例 03：Entity API 绘制点、线、面并拾取。 */
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import * as Cesium from 'cesium'
import type { Entity, Viewer } from 'cesium'
import { CENTER, FENCE_RING, ROUTE, THEME } from '@demo/config/scene'
import { useExampleDebug, actionControl } from '../debug'

const props = defineProps<{ viewer: Viewer }>()

const toggles = [
  { key: 'point', label: '点' },
  { key: 'line', label: '线' },
  { key: 'polygon', label: '面' }
] as const
type Key = (typeof toggles)[number]['key']
const visible = reactive<Record<Key, boolean>>({ point: true, line: true, polygon: true })
const picked = ref('')
const entities: Entity[] = []
let handler: Cesium.ScreenSpaceEventHandler | null = null

function makeEntities(): Record<Key, Entity[]> {
  const primary = Cesium.Color.fromCssColorString(THEME.primary)
  const point = props.viewer.entities.add({
    position: Cesium.Cartesian3.fromDegrees(CENTER.lon, CENTER.lat, 200),
    name: '中心点',
    point: { pixelSize: 16, color: primary, outlineColor: Cesium.Color.WHITE, outlineWidth: 2 }
  })
  const line = props.viewer.entities.add({
    name: '巡检路线',
    polyline: {
      positions: Cesium.Cartesian3.fromDegreesArray(ROUTE.flatMap((p) => [p[0], p[1]])),
      width: 3,
      material: primary
    }
  })
  const polygon = props.viewer.entities.add({
    name: '电子围栏',
    polygon: {
      hierarchy: FENCE_RING.map((p) => Cesium.Cartesian3.fromDegrees(p[0], p[1])),
      material: primary.withAlpha(0.25),
      outline: true,
      outlineColor: primary,
      outlineWidth: 2
    }
  })
  return { point: [point], line: [line], polygon: [polygon] }
}

const groups = makeEntities()
function toggle(key: Key): void {
  visible[key] = !visible[key]
  const show = visible[key]
  groups[key].forEach((entity) => {
    entity.show = show
  })
}

useExampleDebug('entity-primitives', () =>
  toggles.map((item) => actionControl(`切换${item.label}`, () => toggle(item.key)))
)

onMounted(() => {
  entities.push(...groups.point, ...groups.line, ...groups.polygon)
  handler = new Cesium.ScreenSpaceEventHandler(props.viewer.scene.canvas)
  handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
    const obj = props.viewer.scene.pick(movement.position)
    const entity = obj?.id instanceof Cesium.Entity ? obj.id : null
    picked.value = entity?.name ?? '空白处'
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK)
})
onBeforeUnmount(() => {
  handler?.destroy()
  entities.forEach((entity) => props.viewer.entities.remove(entity))
})
</script>

<style scoped>
.demo { position: absolute; inset: 0; pointer-events: none; }
.demo-panel { position: absolute; z-index: 10; top: 16px; left: 16px; width: 260px; pointer-events: auto; }
.picked { margin: 8px 0 0; font-size: 13px; color: var(--c-primary); }
</style>
