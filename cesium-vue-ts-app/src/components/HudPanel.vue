<template>
  <div class="hud panel hud-panel">
    <div class="panel-head">
      <h2 class="panel-title">三维可视化底座</h2>
      <button class="btn compact" @click="ui.toggleCollapsed()">
        {{ ui.collapsed ? '展开' : '收起' }}
      </button>
    </div>

    <div v-show="!ui.collapsed" class="panel-body">
      <div class="metric-grid">
        <div class="metric">
          <span class="metric-label">FPS</span>
          <span class="metric-value">{{ sim.fps }}</span>
        </div>
        <div class="metric">
          <span class="metric-label">实体数</span>
          <span class="metric-value">{{ sim.entityCount }}</span>
        </div>
        <div class="metric">
          <span class="metric-label">进度</span>
          <span class="metric-value">{{ Math.round(sim.progress * 100) }}%</span>
        </div>
      </div>

      <div class="row">
        <button class="btn" :class="{ active: sim.playing }" @click="sim.toggle()">
          {{ sim.playing ? '暂停' : '播放' }}
        </button>
        <div class="row">
          <button
            v-for="s in speeds"
            :key="s"
            class="btn compact"
            :class="{ active: sim.speed === s }"
            @click="sim.setSpeed(s)"
          >
            {{ s }}x
          </button>
        </div>
      </div>

      <div class="section-label">主题强调色</div>
      <div class="color-list">
        <button
          v-for="c in theme.presets"
          :key="c"
          class="color-dot"
          :class="{ active: theme.accent === c }"
          :style="{ background: c }"
          :title="c"
          @click="theme.setAccent(c)"
        />
      </div>

      <div class="section-label">图层显隐</div>
      <div class="switch-row">
        <span>电子围栏</span>
        <button class="switch" :class="{ on: ui.showFence }" @click="ui.toggleFence()" />
      </div>
      <div class="switch-row">
        <span>巡检轨迹</span>
        <button class="switch" :class="{ on: ui.showTrack }" @click="ui.toggleTrack()" />
      </div>
      <div class="switch-row">
        <span>建筑白模</span>
        <button class="switch" :class="{ on: ui.showBuildings }" @click="ui.toggleBuildings()" />
      </div>

      <div class="row-between" style="margin-top: 14px">
        <span class="building-meta">WGS84 / EPSG:4326</span>
        <span class="building-meta">© OpenStreetMap contributors</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useSimStore } from '@/stores/sim'
import { useThemeStore } from '@/stores/theme'
import { useUiStore } from '@/stores/ui'

const sim = useSimStore()
const theme = useThemeStore()
const ui = useUiStore()

const speeds = [0.5, 1, 2, 4]
</script>

<style scoped>
.hud-panel {
  top: 18px;
  left: 18px;
  width: 288px;
}
</style>
