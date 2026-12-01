<template>
  <div class="echarts-lines-example">
    <div ref="mapElement" class="echarts-lines-example__map" />
    <aside class="echarts-lines-example__panel" aria-label="ECharts 流线图层控制面板">
      <div class="echarts-lines-example__eyebrow">ECharts GEO LINES</div>
      <h2>城市流线分布</h2>
      <p>中心站点向全国城市分发任务，流动粒子表示方向。</p>
      <div class="echarts-lines-example__stats">
        <span>路线</span><strong>{{ routes.length }}</strong>
        <span>状态</span><strong>{{ selectedCity || '点击目的地' }}</strong>
      </div>
      <label class="echarts-lines-example__switch">
        <input v-model="visible" type="checkbox" />
        <span>显示流线图层</span>
      </label>
      <button type="button" @click="resetView">定位全国视图</button>
    </aside>
  </div>
</template>

<script setup lang="ts">
  import { Rectangle } from 'cesium'
  import { EchartsLinesLayer, WmcsViewer, type EchartsLinePoint, type EchartsLineRoute } from '@wmcs/cesium'
  import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

  const mapElement = ref<HTMLElement>()
  const visible = ref(true)
  const selectedCity = ref('')

  const hub: EchartsLinePoint = { longitude: 116.4074, latitude: 39.9042, height: 20_000 }
  const destinations = [
    ['上海', 121.4737, 31.2304, 92], ['广州', 113.2644, 23.1291, 86], ['乌鲁木齐', 87.6168, 43.8256, 55],
    ['哈尔滨', 126.6424, 45.7569, 58], ['成都', 104.0665, 30.5728, 72], ['西安', 108.9398, 34.3416, 68],
    ['武汉', 114.3055, 30.5928, 74], ['昆明', 102.8329, 24.8801, 48], ['厦门', 118.0894, 24.4798, 61],
    ['海口', 110.3312, 20.0319, 43], ['沈阳', 123.4315, 41.8057, 51], ['拉萨', 91.1409, 29.6456, 36]
  ] as const

  const routes: EchartsLineRoute[] = destinations.map(([name, longitude, latitude, value], index) => {
    const bend = 0.18 + (index % 3) * 0.04
    return {
      id: `beijing-${name}`,
      name: `${name}分发线路`,
      value,
      points: [
        hub,
        { longitude: (hub.longitude + longitude) / 2, latitude: (hub.latitude + latitude) / 2 + bend * (index % 2 ? 1 : -1), height: 35_000 },
        { longitude, latitude }
      ],
      color: index % 3 === 0 ? '#5de1ff' : index % 3 === 1 ? '#ffd166' : '#9b8cff',
      properties: { city: name }
    }
  })

  let map: WmcsViewer | undefined
  let layer: EchartsLinesLayer | undefined

  onMounted(() => {
    if (!mapElement.value) return
    map = new WmcsViewer(mapElement.value, { navigation: false })
    layer = map.createEchartsLinesLayer({
      data: routes,
      lineWidth: 1.6,
      effectPeriod: 3.6,
      effectTrailLength: 0.3,
      effectSymbolSize: 5,
      pointSize: 7,
      onClick: ({ route }) => {
        selectedCity.value = String(route.properties?.city ?? route.name)
      }
    })
    resetView()
  })

  watch(visible, (value) => layer?.setShow(value))

  function resetView(): void {
    map?.viewer.camera.flyTo({
      destination: Rectangle.fromDegrees(73, 15, 136, 54),
      duration: 1.2
    })
  }

  onBeforeUnmount(() => {
    layer = undefined
    map?.destroy()
    map = undefined
  })
</script>

<style scoped>
  .echarts-lines-example,
  .echarts-lines-example__map { width: 100%; height: 100%; }
  .echarts-lines-example { position: relative; overflow: hidden; background: #07131b; }
  .echarts-lines-example__panel {
    position: absolute; z-index: 3; top: 18px; left: 18px; width: 238px; padding: 16px;
    color: #e9f7fb; background: rgb(7 23 32 / 88%); border: 1px solid rgb(83 208 230 / 34%);
    border-radius: 8px; box-shadow: 0 14px 34px rgb(0 0 0 / 28%); backdrop-filter: blur(10px);
  }
  .echarts-lines-example__eyebrow { color: #65d6e8; font: 700 9px/1.2 Consolas, monospace; letter-spacing: .14em; }
  h2 { margin: 6px 0 5px; font-size: 18px; font-weight: 600; }
  p { margin: 0; color: #9bb5c0; font-size: 11px; line-height: 1.55; }
  .echarts-lines-example__stats { display: grid; grid-template-columns: 1fr auto; gap: 7px; margin: 15px 0; padding: 10px; background: rgb(255 255 255 / 5%); border-radius: 5px; font-size: 11px; }
  .echarts-lines-example__stats span { color: #76909c; }
  .echarts-lines-example__stats strong { color: #f4fbff; font-weight: 600; text-align: right; }
  .echarts-lines-example__switch { display: flex; gap: 8px; align-items: center; margin-bottom: 12px; color: #b9d5de; font-size: 11px; cursor: pointer; }
  .echarts-lines-example__switch input { accent-color: #35bfd7; }
  button { width: 100%; min-height: 32px; color: #dffaff; background: #11566b; border: 1px solid #2d8ba0; border-radius: 4px; font-size: 11px; cursor: pointer; }
  button:hover { background: #176f87; }
  @media (max-width: 640px) { .echarts-lines-example__panel { top: 10px; left: 10px; width: 210px; } }
</style>
