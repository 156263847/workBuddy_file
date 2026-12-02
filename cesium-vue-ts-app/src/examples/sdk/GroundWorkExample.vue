<script setup lang="ts">
import { GroundWorkBatchAnimation, OvenWork, WmcsViewer } from '@wmcs/cesium'
import { Cartesian3 } from 'cesium'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'

type WorkMode = 'rocket' | 'artillery' | 'oven'
type NumericParams = Record<string, number>

interface ParticleField {
  key: string
  label: string
  min: number
  max: number
  step: number
  suffix?: string
}

interface ParticleGroup {
  title: string
  params: NumericParams
  fields: ParticleField[]
}

const mapElement = ref<HTMLElement>()
const mode = ref<WorkMode>('rocket')
const showPath = ref(true)
const running = ref(false)
const status = ref('等待初始化')
const shotCount = ref(2)
const altitude = ref(500)
const direction = ref(55)
const elevation = ref(75)
const modelVisible = ref(true)
const modelHeadingOffset = ref(90)
const pointCount = ref(3)
type OperationPoint = { id: string; longitude: number; latitude: number }

const rocketParticleParams = reactive<NumericParams>({
  emissionRate: 20,
  particleSize: 20,
  gravity: -10,
  minimumParticleLife: 0.5,
  maximumParticleLife: 5.5,
  minimumSpeed: 4,
  maximumSpeed: 13,
  startScale: 0.5,
  endScale: 0.8,
  parachuteDeployPercent: 75.5
})

const artilleryParticleParams = reactive<NumericParams>({
  emissionRate: 5,
  particleSize: 45,
  gravity: 0,
  minimumParticleLife: 1,
  maximumParticleLife: 3.5,
  minimumSpeed: 0,
  maximumSpeed: 4,
  startScale: 0,
  endScale: 3,
  durationSeconds: 18
})

const ovenParticleParams = reactive<NumericParams>({
  emissionRate: 50,
  particleSize: 15,
  minimumParticleLife: 1.2,
  maximumParticleLife: 100,
  minimumSpeed: 0.5,
  maximumSpeed: 20,
  startScale: 1,
  endScale: 2,
  windSpeed: 1,
  windDirection: 100
})

const commonParticleFields: ParticleField[] = [
  { key: 'emissionRate', label: '发射率', min: 1, max: 200, step: 1, suffix: '/s' },
  { key: 'particleSize', label: '粒子尺寸', min: 1, max: 150, step: 1, suffix: 'px' },
  { key: 'minimumParticleLife', label: '最短寿命', min: 0.1, max: 100, step: 0.1, suffix: 's' },
  { key: 'maximumParticleLife', label: '最长寿命', min: 0.2, max: 1000, step: 0.1, suffix: 's' },
  { key: 'minimumSpeed', label: '最低速度', min: 0, max: 100, step: 0.5, suffix: 'm/s' },
  { key: 'maximumSpeed', label: '最高速度', min: 0, max: 150, step: 0.5, suffix: 'm/s' },
  { key: 'startScale', label: '初始缩放', min: 0, max: 10, step: 0.1 },
  { key: 'endScale', label: '结束缩放', min: 0, max: 20, step: 0.1 }
]

const particleGroups = computed<ParticleGroup[]>(() => {
  if (mode.value === 'rocket') {
    return [{
      title: '火箭尾烟与降落伞',
      params: rocketParticleParams,
      fields: [
        ...commonParticleFields,
        { key: 'gravity', label: '重力', min: -30, max: 10, step: 1, suffix: 'm/s²' },
        { key: 'parachuteDeployPercent', label: '开伞时机', min: 5, max: 95, step: 0.5, suffix: '%' }
      ]
    }]
  }
  if (mode.value === 'artillery') {
    return [{
      title: '高炮最高点爆炸',
      params: artilleryParticleParams,
      fields: [
        ...commonParticleFields,
        { key: 'gravity', label: '重力', min: -30, max: 30, step: 1, suffix: 'm/s²' },
        { key: 'durationSeconds', label: '爆炸持续', min: 0.5, max: 30, step: 0.5, suffix: 's' }
      ]
    }]
  }
  return [{
    title: '烟炉烟雾',
    params: ovenParticleParams,
    fields: [
      ...commonParticleFields,
      { key: 'windSpeed', label: '风速', min: 0, max: 50, step: 0.5, suffix: 'm/s' },
      { key: 'windDirection', label: '风向', min: 0, max: 360, step: 5, suffix: '°' }
    ]
  }]
})

function createRandomPoint(index: number): OperationPoint {
  return {
    id: `point-${index + 1}`,
    longitude: Number((116.276 + (Math.random() - 0.5) * 0.3).toFixed(6)),
    latitude: Number((36.735 + (Math.random() - 0.5) * 0.2).toFixed(6))
  }
}

const operationPoints = ref<OperationPoint[]>(Array.from({ length: pointCount.value }, (_, index) => createRandomPoint(index)))

let map: WmcsViewer | undefined
let work: any
let oven: any

const modeLabel = computed(() => ({
  rocket: '火箭作业',
  artillery: '高炮作业',
  oven: '地基烟炉'
}[mode.value]))

function resetClock(): void {
  if (!map) return
  map.viewer.clock.shouldAnimate = false
  map.viewer.clock.currentTime = map.viewer.clock.startTime.clone()
}

function cleanupWork(): void {
  running.value = false
  work?.unload?.()
  work = undefined
  oven?.remove?.()
  oven = undefined
}

function randomizeOperationPoints(): void {
  operationPoints.value = Array.from({ length: pointCount.value }, (_, index) => createRandomPoint(index))
  if (map) {
    const firstPoint = operationPoints.value[0]
    if (!firstPoint) return
    map.viewer.camera.setView({
      destination: Cartesian3.fromDegrees(firstPoint.longitude, firstPoint.latitude, 48_000)
    })
  }
  loadScenario()
}

function createGroundWork(): void {
  if (!map) return
  const { parachuteDeployPercent = 75.5, ...rocketEffectParams } = rocketParticleParams
  const tailEffectParticleOptions = {
    ...rocketEffectParams,
    parachuteDeployRatio: parachuteDeployPercent / 100
  }
  work = new GroundWorkBatchAnimation(map.viewer, {
    modelVisible: modelVisible.value,
    cameraFlyTo: false,
    segmentDurationSeconds: 48,
    modelHeadingOffset: modelHeadingOffset.value,
    tailEffectParticleOptions,
    explosionParticleOptions: { ...artilleryParticleParams }
  })
  work.load(operationPoints.value.map((point) => ({
    ...point,
    type: mode.value,
    altitude: altitude.value,
    direction: direction.value,
    elevation: elevation.value,
    count: shotCount.value
  })))
  work.showPath = showPath.value
  const firstAnimation = work.animations.values().next().value?.animation
  const coefficient = Number(firstAnimation?.coefficientInfo?.coefficient ?? 1).toFixed(2)
  const peakHeight = Number(firstAnimation?.traceValue?.reduce((max: number, point: number[]) => Math.max(max, Number(point[1] ?? 0)), 0) ?? 0).toFixed(0)
  const explosionStatus = mode.value === 'artillery'
    ? ` · 最高点爆炸 ${Number(firstAnimation?.getExplosionOffsetSeconds?.() ?? 0).toFixed(1)}s`
    : ''
  status.value = `${modeLabel.value}已加载 · ${operationPoints.value.length} 个作业点 · 系数 ${coefficient} · 最高相对高度 ${peakHeight}m${explosionStatus}`
}

function createOvenWork(): void {
  if (!map) return
  const { windSpeed = 1, windDirection = 100, ...particleOptions } = ovenParticleParams
  oven = new OvenWork(map.viewer, {
    modelVisible: modelVisible.value,
    particleOptions,
    windSpeed,
    windDirection
  })
  oven.yanluData = operationPoints.value.map((point) => ({ lon: point.longitude, lat: point.latitude, height: altitude.value }))
  status.value = `烟炉粒子已加载 · ${operationPoints.value.length} 个作业点`
}

function loadScenario(): void {
  cleanupWork()
  resetClock()
  if (mode.value === 'oven') createOvenWork()
  else createGroundWork()
}

function start(): void {
  if (mode.value === 'oven') oven?.start?.()
  else work?.start?.()
  running.value = true
  status.value = `${modeLabel.value}运行中`
}

function pause(): void {
  if (mode.value === 'oven') oven?.pause?.()
  else work?.pause?.()
  running.value = false
  status.value = '已暂停'
}

function stop(): void {
  if (mode.value === 'oven') oven?.stop?.()
  else work?.stop?.()
  running.value = false
  status.value = '已停止，可重新开始'
}

watch(showPath, (visible) => {
  if (work) work.showPath = visible
})

watch(mode, loadScenario)
watch(modelVisible, loadScenario)
watch(modelHeadingOffset, loadScenario)
watch(pointCount, (value) => {
  const count = Math.max(1, Math.min(5, Number(value) || 1))
  if (count !== value) pointCount.value = count
  randomizeOperationPoints()
})

onMounted(() => {
  if (!mapElement.value) return
  // 地面作业依赖 Cesium 的 ClockViewModel 和 Timeline；该示例显式打开
  // 原本由 WmcsViewer 默认关闭的两个控件，便于观察仿真时间进度。
  map = new WmcsViewer(mapElement.value, {
    navigation: true,
    animation: true,
    timeline: true
  })
  const firstPoint = operationPoints.value[0]
  if (!firstPoint) return
  map.viewer.camera.setView({
    destination: Cartesian3.fromDegrees(firstPoint.longitude, firstPoint.latitude, 48_000)
  })
  loadScenario()
})

onBeforeUnmount(() => {
  cleanupWork()
  map?.destroy()
  map = undefined
})
</script>

<template>
  <div class="ground-work-demo">
    <div ref="mapElement" class="ground-work-demo__map" />

    <aside class="ground-work-demo__panel" aria-label="人影作业仿真控制面板">
      <header class="ground-work-demo__header">
        <p class="ground-work-demo__eyebrow">WMCS-CESIUM · GROUND WORK</p>
        <h2>人影专题</h2>
        <span>WmcsViewer + 地面作业仿真</span>
      </header>

      <label class="ground-work-demo__field">
        <span>作业类型</span>
        <select v-model="mode">
          <option value="rocket">火箭作业</option>
          <option value="artillery">高炮作业</option>
          <option value="oven">地基烟炉</option>
        </select>
      </label>

      <div class="ground-work-demo__point">
        <span>同时作业 {{ operationPoints.length }} 个点位</span>
        <button type="button" @click="randomizeOperationPoints">重新生成随机点</button>
        <ul class="ground-work-demo__point-list">
          <li v-for="(point, index) in operationPoints" :key="point.id">
            P{{ index + 1 }} · {{ point.longitude.toFixed(4) }}, {{ point.latitude.toFixed(4) }}
          </li>
        </ul>
      </div>

      <label class="ground-work-demo__field">
        <span>作业点数量 {{ pointCount }}</span>
        <input v-model.number="pointCount" type="range" min="1" max="5" step="1">
      </label>

      <template v-if="mode !== 'oven'">
        <label class="ground-work-demo__field">
          <span>点位高度 {{ altitude }}m</span>
          <input v-model.number="altitude" type="range" min="0" max="5000" step="100">
        </label>
        <label class="ground-work-demo__field">
          <span>发射数量 {{ shotCount }}</span>
          <input v-model.number="shotCount" type="range" min="1" max="4" step="1">
        </label>
        <label class="ground-work-demo__field">
          <span>方位角 {{ direction }}°</span>
          <input v-model.number="direction" type="range" min="0" max="360" step="5">
        </label>
        <label class="ground-work-demo__field">
          <span>仰角 {{ elevation }}°</span>
          <input v-model.number="elevation" type="range" min="55" max="85" step="5">
        </label>
        <label class="ground-work-demo__field">
          <span>模型朝向修正 {{ modelHeadingOffset }}°</span>
          <select v-model.number="modelHeadingOffset">
            <option :value="0">0°</option>
            <option :value="90">90°</option>
            <option :value="180">180°</option>
            <option :value="270">270°</option>
          </select>
        </label>
        <label class="ground-work-demo__switch">
          <span>显示轨迹</span>
          <input v-model="showPath" type="checkbox" role="switch">
        </label>
      </template>

      <section
        v-for="group in particleGroups"
        :key="group.title"
        class="ground-work-demo__particle-section"
      >
        <h3>{{ group.title }}</h3>
        <div class="ground-work-demo__particle-grid">
          <label
            v-for="field in group.fields"
            :key="field.key"
            class="ground-work-demo__particle-field"
          >
            <span>{{ field.label }}</span>
            <span class="ground-work-demo__number-control">
              <input
                v-model.number="group.params[field.key]"
                type="number"
                :min="field.min"
                :max="field.max"
                :step="field.step"
                @change="loadScenario"
              >
              <small v-if="field.suffix">{{ field.suffix }}</small>
            </span>
          </label>
        </div>
      </section>

      <label class="ground-work-demo__switch">
        <span>显示三维模型</span>
        <input v-model="modelVisible" type="checkbox" role="switch">
      </label>

      <div class="ground-work-demo__actions">
        <button type="button" @click="loadScenario">重新加载</button>
        <button type="button" :disabled="running" @click="start">开始</button>
        <button type="button" :disabled="!running" @click="pause">暂停</button>
        <button type="button" @click="stop">停止</button>
      </div>

      <output class="ground-work-demo__status" aria-live="polite">
        <i :class="{ 'is-running': running }" />
        {{ status }}
      </output>
    </aside>
  </div>
</template>

<style scoped>
.ground-work-demo,
.ground-work-demo__map {
  width: 100%;
  height: 100%;
}

.ground-work-demo {
  position: relative;
  overflow: hidden;
  background: #0c1720;
}

.ground-work-demo__map {
  position: absolute;
  inset: 0;
}

.ground-work-demo__panel {
  position: absolute;
  z-index: 2;
  top: 16px;
  left: 16px;
  display: flex;
  width: min(320px, calc(100% - 32px));
  max-height: calc(100% - 32px);
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  border: 1px solid rgb(137 185 205 / 24%);
  border-radius: 8px;
  color: #d7e8ef;
  background: rgb(9 25 34 / 90%);
  box-shadow: 0 12px 32px rgb(0 0 0 / 28%);
  backdrop-filter: blur(10px);
  font-size: 12px;
  overflow-y: auto;
}

.ground-work-demo__header {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-bottom: 4px;
  border-bottom: 1px solid rgb(151 198 215 / 18%);
}

.ground-work-demo__eyebrow {
  margin: 0;
  color: #6fd3e6;
  font: 700 9px/1.2 Consolas, monospace;
  letter-spacing: 0;
}

.ground-work-demo__header h2 {
  margin: 0;
  color: #f1fbff;
  font-size: 19px;
}

.ground-work-demo__header span {
  color: #8baab5;
  font-size: 11px;
}

.ground-work-demo__field,
.ground-work-demo__switch,
.ground-work-demo__point {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.ground-work-demo__point {
  align-items: stretch;
  flex-direction: column;
  color: #a9c4cc;
  font-size: 11px;
}

.ground-work-demo__point button {
  min-height: 28px;
  border: 1px solid #376475;
  border-radius: 4px;
  color: #dff7fb;
  background: #163642;
  cursor: pointer;
}

.ground-work-demo__point button:hover {
  border-color: #61d8ea;
  background: #1d4b5a;
}

.ground-work-demo__point-list {
  display: grid;
  max-height: 96px;
  margin: 0;
  padding: 0;
  gap: 3px;
  overflow: auto;
  color: #7faab7;
  list-style: none;
  font: 10px/1.4 Consolas, monospace;
}

.ground-work-demo__field {
  flex-wrap: wrap;
}

.ground-work-demo__field > span,
.ground-work-demo__switch > span {
  color: #a9c4cc;
}

.ground-work-demo__field select,
.ground-work-demo__field input[type='range'] {
  width: 100%;
}

.ground-work-demo__field select {
  min-height: 30px;
  padding: 0 8px;
  border: 1px solid #355563;
  border-radius: 4px;
  color: #e2f4f8;
  background: #112a35;
}

.ground-work-demo__field input[type='range'] {
  accent-color: #41c5d9;
}

.ground-work-demo__particle-section {
  display: grid;
  gap: 9px;
  padding-top: 12px;
  border-top: 1px solid rgb(151 198 215 / 18%);
}

.ground-work-demo__particle-section h3 {
  margin: 0;
  color: #d8eef4;
  font-size: 12px;
  font-weight: 600;
}

.ground-work-demo__particle-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px 10px;
}

.ground-work-demo__particle-field {
  display: grid;
  min-width: 0;
  gap: 4px;
  color: #8fb0b9;
  font-size: 10px;
}

.ground-work-demo__number-control {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px;
}

.ground-work-demo__number-control input {
  width: 100%;
  min-width: 0;
  height: 28px;
  padding: 0 5px;
  border: 1px solid #355563;
  border-radius: 4px;
  color: #e2f4f8;
  background: #112a35;
  font: 11px/1 Consolas, monospace;
}

.ground-work-demo__number-control small {
  color: #638894;
  font-size: 9px;
}

.ground-work-demo__switch input {
  width: 34px;
  height: 18px;
  accent-color: #41c5d9;
}

.ground-work-demo__actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.ground-work-demo__actions button {
  min-height: 30px;
  border: 1px solid #376475;
  border-radius: 4px;
  color: #dff7fb;
  background: #163642;
  cursor: pointer;
}

.ground-work-demo__actions button:hover:not(:disabled) {
  border-color: #61d8ea;
  background: #1d4b5a;
}

.ground-work-demo__actions button:disabled {
  cursor: not-allowed;
  opacity: .45;
}

.ground-work-demo__status {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 2px;
  color: #8fb0b9;
  font-size: 11px;
}

.ground-work-demo__status i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #879ca3;
}

.ground-work-demo__status i.is-running {
  background: #56d59a;
  box-shadow: 0 0 0 4px rgb(86 213 154 / 15%);
}

@media (max-width: 700px) {
  .ground-work-demo__panel {
    top: 10px;
    left: 10px;
    gap: 11px;
    padding: 12px;
  }
}
</style>
