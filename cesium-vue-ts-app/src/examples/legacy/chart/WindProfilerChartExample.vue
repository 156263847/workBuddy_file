<script setup lang="ts">
import {
  WmcsWindProfilerChart,
  type WindProfilerField,
  type WindProfilerMode,
  type WindProfilerRecord
} from '@wmcs/chart';
import { computed, ref } from 'vue';
import response from '../../../../../../../packages/wmcs-chart/today/风廓线数据/test.json';

const profilerData = response.data as WindProfilerRecord[];
const mode = ref<WindProfilerMode>('wind-barb');
const field = ref<WindProfilerField>('ver_wind_speed');
const interpolate = ref(false);
const showWindSpeedOverlay = ref(true);
const title = computed(() => mode.value === 'wind-barb'
  ? '风廓线雷达水平风场'
  : `风廓线雷达${fieldOptions.find((item) => item.value === field.value)?.label ?? ''}时高剖面`
);

const fieldOptions: Array<{ value: WindProfilerField; label: string }> = [
  { value: 'ver_wind_speed', label: '垂直速度' },
  { value: 'wind_speed', label: '水平风速' },
  { value: 'wind_direct', label: '水平风向' },
  { value: 'cn2', label: 'Cn²' }
];
</script>

<template>
  <div class="wind-profiler-example">
    <header>
      <div class="wind-profiler-example__segments" aria-label="图表模式">
        <button type="button" :class="{ 'is-active': mode === 'wind-barb' }" @click="mode = 'wind-barb'">
          风羽图
        </button>
        <button type="button" :class="{ 'is-active': mode === 'heatmap' }" @click="mode = 'heatmap'">
          色块图
        </button>
      </div>

      <label v-if="mode === 'heatmap'">
        <span>显示要素</span>
        <select v-model="field">
          <option v-for="option in fieldOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>

      <label v-if="mode === 'heatmap'" class="wind-profiler-example__switch">
        <input v-model="interpolate" type="checkbox">
        <span>插值</span>
      </label>

      <label v-else class="wind-profiler-example__switch">
        <input v-model="showWindSpeedOverlay" type="checkbox">
        <span>叠加水平风速</span>
      </label>

      <span class="wind-profiler-example__summary">{{ profilerData.length }} 时次 · 6 分钟分辨率</span>
    </header>

    <WmcsWindProfilerChart
      :data="profilerData"
      :mode="mode"
      :show-wind-speed-overlay="showWindSpeedOverlay"
      :field="field"
      :interpolate="interpolate"
      :title="title"
      :height="340"
    />
  </div>
</template>

<style scoped>
.wind-profiler-example {
  display: grid;
  width: 100%;
  min-width: 0;
  background: #fff;
}

.wind-profiler-example > header {
  display: flex;
  min-height: 58px;
  align-items: center;
  gap: 18px;
  padding: 8px 16px;
  border-bottom: 1px solid #e9eef3;
  background: #f8fafc;
}

.wind-profiler-example__segments {
  display: inline-flex;
  border: 1px solid #cbd5e1;
  border-radius: 4px;
  overflow: hidden;
}

.wind-profiler-example__segments button {
  min-height: 32px;
  padding: 0 13px;
  color: #475569;
  font: inherit;
  font-size: 12px;
  background: #fff;
  border: 0;
  cursor: pointer;
}

.wind-profiler-example__segments button + button { border-left: 1px solid #cbd5e1; }
.wind-profiler-example__segments button.is-active { color: #fff; background: #315eb0; }

.wind-profiler-example label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: #64748b;
  font-size: 12px;
}

.wind-profiler-example select {
  height: 32px;
  padding: 0 28px 0 9px;
  color: #334155;
  background: #fff;
  border: 1px solid #cbd5e1;
  border-radius: 3px;
}

.wind-profiler-example__switch input { width: 16px; height: 16px; margin: 0; }
.wind-profiler-example__summary { margin-left: auto; color: #64748b; font-size: 11px; }

@media (max-width: 760px) {
  .wind-profiler-example > header { flex-wrap: wrap; gap: 8px 14px; }
  .wind-profiler-example__summary { width: 100%; margin-left: 0; }
}
</style>
