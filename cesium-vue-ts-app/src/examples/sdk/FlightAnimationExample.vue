<script setup lang="ts">
  import { FlightAnimation, WmcsViewer, type FlightProgressEvent } from '@wmcs/cesium'
  import { Color } from 'cesium'
  import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

  // 视角片段与业务侧 sceneBaseSystem.js 的作业点配置一致，可直接替换。
  const START_VIEW = {
    lon: 90.109912,
    lat: 32.80241,
    defaultElevation: 7590,
    heading: 5.75,
    pitch: -59.85,
    roll: 360,
    range: 2312907
  }
  const END_VIEW = {
    lon: 90.382288,
    lat: 28.968735,
    defaultElevation: 6772,
    heading: 355.76,
    pitch: -7.09,
    roll: 0,
    range: 1918
  }

  const mapElement = ref<HTMLElement>()
  const curvature = ref(0.25)
  const duration = ref(12)
  const speed = ref(1)
  const showPath = ref(true)
  const showFrameMarkers = ref(true)
  const frameMarkerMode = ref<'all' | 'trail'>('all')
  const playing = ref(false)
  const progress = ref(0)
  const hud = ref({
    frameIndex: 0,
    frameCount: 120,
    longitude: 0,
    latitude: 0,
    height: 0,
    heading: 0,
    pitch: 0,
    roll: 0
  })

  let map: WmcsViewer | undefined
  let flight: FlightAnimation | undefined

  function handleProgress(event: FlightProgressEvent): void {
    progress.value = event.progress
    hud.value = {
      frameIndex: event.frameIndex,
      frameCount: event.frameCount,
      longitude: event.longitude,
      latitude: event.latitude,
      height: event.height,
      heading: event.heading,
      pitch: event.pitch,
      roll: event.roll
    }
  }

  function togglePlay(): void {
    if (!flight) return
    if (playing.value) {
      flight.pause()
      playing.value = false
      return
    }
    flight.play()
    playing.value = true
  }

  function restart(): void {
    if (!flight) return
    flight.stop()
    flight.play()
    playing.value = true
  }

  function backToStart(): void {
    flight?.stop()
    playing.value = false
  }

  function resetPath(): void {
    flight?.resetPath()
  }

  function seek(value: number): void {
    flight?.seek(value)
  }

  onMounted(() => {
    if (!mapElement.value) return

    map = new WmcsViewer(mapElement.value, { navigation: true })
    map.viewer.scene.globe.baseColor = Color.fromCssColorString('#10242f')

    flight = map.createFlightAnimation({
      start: START_VIEW,
      end: END_VIEW,
      curvature: curvature.value,
      duration: duration.value,
      speed: speed.value,
      showPath: showPath.value,
      showFrameMarkers: showFrameMarkers.value,
      frameMarkerMode: frameMarkerMode.value,
      showProfile: true,
      controlNodeCount: 8,
      onStart: () => {
        playing.value = true
      },
      onProgress: handleProgress,
      onComplete: () => {
        playing.value = false
      }
    })
  })

  watch(curvature, (value) => flight?.setCurvature(value))
  watch(duration, (value) => flight?.setDuration(value))
  watch(speed, (value) => flight?.setSpeed(value))
  watch(showPath, (value) => flight?.setShowPath(value))
  watch(showFrameMarkers, (value) => flight?.setShowFrameMarkers(value))
  watch(frameMarkerMode, (value) => flight?.setFrameMarkerMode(value))

  onBeforeUnmount(() => {
    flight?.destroy()
    flight = undefined
    map?.destroy()
    map = undefined
  })
</script>

<template>
  <div class="flight-example">
    <div ref="mapElement" class="flight-example__map" />

    <section class="flight-panel" aria-label="飞行动画控制">
      <header class="flight-panel__header">
        <div>
          <strong>飞行动画</strong>
          <span>相机曲线飞行 + 轨迹 + 逐帧标点</span>
        </div>
        <b>{{ (progress * 100).toFixed(0) }}%</b>
      </header>

      <label class="flight-field">
        <span>曲线率</span>
        <output>{{ curvature.toFixed(2) }}</output>
        <input v-model.number="curvature" type="range" min="-0.8" max="0.8" step="0.05" />
      </label>

      <label class="flight-field">
        <span>时长</span>
        <output>{{ duration.toFixed(0) }}s</output>
        <input v-model.number="duration" type="range" min="2" max="40" step="1" />
      </label>

      <label class="flight-field">
        <span>倍速</span>
        <output>{{ speed.toFixed(2) }}x</output>
        <input v-model.number="speed" type="range" min="0.1" max="6" step="0.1" />
      </label>

      <label class="flight-field">
        <span>进度</span>
        <output>{{ (progress * 100).toFixed(0) }}%</output>
        <input
          :value="progress"
          type="range"
          min="0"
          max="1"
          step="0.001"
          @input="seek(Number(($event.target as HTMLInputElement).value))"
        />
      </label>

      <div class="flight-field">
        <span>标点</span>
        <div class="flight-segmented" role="group" aria-label="标点显示方式">
          <button
            v-for="mode in ['all', 'trail'] as const"
            :key="mode"
            type="button"
            :class="{ 'is-active': frameMarkerMode === mode }"
            @click="frameMarkerMode = mode"
          >
            {{ mode === 'all' ? '全部' : '逐帧点亮' }}
          </button>
        </div>
      </div>

      <div class="flight-actions">
        <label>
          <input v-model="showPath" type="checkbox" role="switch" />
          <span>显示轨迹</span>
        </label>
        <label>
          <input v-model="showFrameMarkers" type="checkbox" role="switch" />
          <span>显示标点</span>
        </label>
      </div>

      <p class="flight-hint"
        >右上角为高度剖面图：上下拖动其中的控制点即可调整飞行高度，曲线会自动平滑重排</p
      >

      <div class="flight-buttons">
        <button type="button" @click="togglePlay">{{ playing ? '暂停' : '播放' }}</button>
        <button type="button" @click="restart">重播</button>
        <button type="button" @click="backToStart">回到起点</button>
        <button type="button" @click="resetPath">重置轨迹</button>
      </div>

      <dl class="flight-hud">
        <div>
          <dt>帧</dt>
          <dd>{{ hud.frameIndex }} / {{ hud.frameCount - 1 }}</dd>
        </div>
        <div>
          <dt>经度</dt>
          <dd>{{ hud.longitude.toFixed(4) }}°</dd>
        </div>
        <div>
          <dt>纬度</dt>
          <dd>{{ hud.latitude.toFixed(4) }}°</dd>
        </div>
        <div>
          <dt>高程</dt>
          <dd>{{ hud.height.toFixed(0) }} m</dd>
        </div>
        <div>
          <dt>heading</dt>
          <dd>{{ hud.heading.toFixed(2) }}°</dd>
        </div>
        <div>
          <dt>pitch</dt>
          <dd>{{ hud.pitch.toFixed(2) }}°</dd>
        </div>
        <div>
          <dt>roll</dt>
          <dd>{{ hud.roll.toFixed(2) }}°</dd>
        </div>
      </dl>
    </section>
  </div>
</template>

<style scoped>
  .flight-example,
  .flight-example__map {
    width: 100%;
    height: 100%;
  }

  .flight-example {
    position: relative;
    overflow: hidden;
    color: #e9f7f9;
    background: #0d2028;
  }

  .flight-panel {
    position: absolute;
    z-index: 3;
    top: 14px;
    left: 14px;
    display: grid;
    width: min(320px, calc(100% - 28px));
    max-height: calc(100% - 72px);
    padding: 14px;
    gap: 12px;
    overflow: auto;
    border: 1px solid rgb(105 184 194 / 46%);
    border-radius: 6px;
    background: rgb(10 32 40 / 92%);
    box-shadow: 0 12px 28px rgb(0 0 0 / 36%);
    backdrop-filter: blur(8px);
    font-size: 12px;
  }

  .flight-panel__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 10px;
    border-bottom: 1px solid rgb(128 197 205 / 20%);
  }

  .flight-panel__header div {
    display: grid;
    gap: 3px;
  }

  .flight-panel__header strong {
    font-size: 15px;
  }
  .flight-panel__header span {
    color: #8cb1b8;
    font-size: 11px;
  }
  .flight-panel__header b {
    color: #ffd166;
    font:
      700 13px Consolas,
      monospace;
  }

  .flight-field {
    display: grid;
    grid-template-columns: 56px 62px minmax(0, 1fr);
    align-items: center;
    gap: 8px;
  }

  .flight-field > span {
    color: #9db9be;
  }
  .flight-field output {
    color: #ffd166;
    font:
      11px Consolas,
      monospace;
    text-align: right;
  }

  .flight-field input[type='range'] {
    width: 100%;
    accent-color: #ffd166;
  }

  .flight-segmented {
    display: flex;
    gap: 4px;
  }

  .flight-segmented button {
    flex: 1;
    min-height: 26px;
    border: 1px solid #365f69;
    border-radius: 4px;
    color: #cfe9ee;
    background: #123039;
    cursor: pointer;
  }

  .flight-segmented button.is-active {
    border-color: #ffd166;
    color: #10242f;
    background: #ffd166;
  }

  .flight-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }

  .flight-hint {
    margin: 0;
    color: #8cb1b8;
    font-size: 11px;
    line-height: 1.5;
  }

  .flight-actions label {
    display: flex;
    align-items: center;
    gap: 6px;
    color: #9db9be;
  }

  .flight-actions input {
    accent-color: #ffd166;
  }

  .flight-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .flight-buttons button {
    flex: 1 1 calc(50% - 4px);
    min-height: 30px;
    border: 1px solid #3f7f8c;
    border-radius: 4px;
    color: #e9f7f9;
    background: #16414c;
    cursor: pointer;
  }

  .flight-buttons button:hover {
    background: #1d5361;
  }

  .flight-hud {
    display: grid;
    margin: 0;
    padding-top: 10px;
    gap: 4px;
    border-top: 1px solid rgb(128 197 205 / 20%);
  }

  .flight-hud div {
    display: grid;
    grid-template-columns: 62px minmax(0, 1fr);
  }

  .flight-hud dt {
    color: #9db9be;
  }
  .flight-hud dd {
    margin: 0;
    color: #cfe9ee;
    font:
      11px Consolas,
      monospace;
  }
</style>
