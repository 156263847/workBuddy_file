<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { MICRO_RAIN_METRICS, WmcsMicroRainRadarChart, type MicroRainMetricKey, type MicroRainScalarRecord, type MicroRainSpectrumRecord } from '@wmcs/chart';
import scalarUrl from '../../../../../../../packages/wmcs-chart/today/微雨雷达/标量廓线数据.json?url';
import spectrumUrl from '../../../../../../../packages/wmcs-chart/today/微雨雷达/谱数据.json?url';

const scalarData = ref<MicroRainScalarRecord[]>([]); const spectrumData = ref<MicroRainSpectrumRecord[]>([]); const loading = ref(true); const error = ref('');
const visibleMetrics = ref<MicroRainMetricKey[]>(['z', 'Z', 'nn', 'lwc']);
const renderMode = ref<'grid' | 'interpolate'>('interpolate');
const metricOptions = computed(() => (['z', 'Z', 'nn', 'lwc', 'pia', 'rr', 'w', 'tf', 'fn', 'dn'] as MicroRainMetricKey[]).map((key) => ({ key, ...MICRO_RAIN_METRICS[key] })));
function toggleMetric(key: MicroRainMetricKey): void { visibleMetrics.value = visibleMetrics.value.includes(key) ? visibleMetrics.value.filter((item) => item !== key) : [...visibleMetrics.value, key]; }
onMounted(async () => { try { const [scalarResponse, spectrumResponse] = await Promise.all([fetch(scalarUrl), fetch(spectrumUrl)]); if (!scalarResponse.ok || !spectrumResponse.ok) throw new Error('JSON 请求失败'); const scalarJson = await scalarResponse.json(); const spectrumJson = await spectrumResponse.json(); scalarData.value = (scalarJson.data ?? scalarJson) as MicroRainScalarRecord[]; spectrumData.value = (spectrumJson.data ?? spectrumJson) as MicroRainSpectrumRecord[]; } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); } finally { loading.value = false; } });
</script>

<template>
  <div class="mrr-example">
    <header class="mrr-example__intro"><div><span>MICRO RAIN RADAR · D3 + TURF</span><h1>微雨雷达时间-高度剖面</h1><p>x 轴为时间，y 轴为高度 H；标量廓线与谱数据统一映射，默认展示 z、Z、Nn、LWC。</p></div><div class="mrr-example__metrics"><button :class="{ active: renderMode === 'grid' }" type="button" @click="renderMode = 'grid'">格点</button><button :class="{ active: renderMode === 'interpolate' }" type="button" @click="renderMode = 'interpolate'">插值</button><button v-for="item in metricOptions" :key="item.key" :class="{ active: visibleMetrics.includes(item.key) }" type="button" @click="toggleMetric(item.key)">{{ item.short }}</button></div></header>
    <div v-if="loading" class="mrr-example__state">正在加载微雨雷达示例数据…</div><div v-else-if="error" class="mrr-example__state error">{{ error }}</div><WmcsMicroRainRadarChart v-else :key="renderMode" :scalar-data="scalarData" :spectrum-data="spectrumData" :visible-metrics="visibleMetrics" :render-mode="renderMode" :show-filter="false" :height="330" station-name="北京朝阳站" station-id="54511" time-range="2026-11-20 08:00 ~ 2026-11-20 20:00" />
  </div>
</template>

<style scoped>
.mrr-example { display: grid; min-height: 100%; gap: 10px; padding: 12px; background: #eef4f3; }.mrr-example__intro { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding: 14px 16px; background: #fff; border: 1px solid #d7e4e1; border-radius: 5px; }.mrr-example__intro span { color: #0f766e; font-size: 10px; font-weight: 700; letter-spacing: .08em; }.mrr-example__intro h1 { margin: 4px 0; color: #0f172a; font-size: 19px; }.mrr-example__intro p { margin: 0; color: #64748b; font-size: 12px; }.mrr-example__metrics { display: flex; flex-wrap: wrap; gap: 6px; }.mrr-example__metrics button { min-width: 38px; padding: 6px 9px; border: 1px solid #cbd5e1; border-radius: 3px; color: #475569; background: #fff; font-size: 11px; cursor: pointer; }.mrr-example__metrics button.active { border-color: #0f766e; color: #fff; background: #0f766e; }.mrr-example__state { display: grid; min-height: 420px; place-items: center; color: #64748b; background: #fff; }.mrr-example__state.error { color: #b91c1c; }
</style>
