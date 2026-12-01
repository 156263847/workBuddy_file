<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue'
  import { WmcsYunRadarTimeHeightChart, YUN_RADAR_FIELDS } from '@wmcs/chart'
  import type { YunRadarFieldSpec, YunRadarLegendConfig } from '@wmcs/chart'
  import cloudRadarUrl from '../../assets/cloudRadarData.json?url'
  import radiometerUrl from '../../assets/radiometerData.json?url'
  import {
    fuseCloudRadiometerData,
    type CloudRadiometerFusionData,
    type CloudRadiometerFusionVariableKey
  } from '../../utils/cloudRadiometerFusion'

  const WINDOW_SIZE = 120
  const selectedVariable = ref<CloudRadiometerFusionVariableKey>('reflectivity')
  const windowStart = ref(0)
  const fusionData = ref<CloudRadiometerFusionData | null>(null)
  const loading = ref(true)
  const error = ref('')

  const variableConfigs: Record<CloudRadiometerFusionVariableKey, YunRadarLegendConfig> = {
    reflectivity: YUN_RADAR_FIELDS.z,
    verticalVelocity: {
      ...YUN_RADAR_FIELDS.v,
      label: '垂直速度（径向速度）',
      description: '云雷达径向速度；垂直指向观测时可作为垂直速度参考'
    },
    temperature: {
      key: 'temperature',
      label: '温度',
      short: 'T',
      unit: '°C',
      colorScale: {
        domain: [-60, 30],
        breaks: [
          { value: -60, color: '#313695' },
          { value: -50, color: '#4575b4' },
          { value: -40, color: '#74add1' },
          { value: -30, color: '#abd9e9' },
          { value: -20, color: '#e0f3f8' },
          { value: -10, color: '#ffffbf' },
          { value: 0, color: '#fee090' },
          { value: 10, color: '#fdae61' },
          { value: 20, color: '#f46d43' },
          { value: 30, color: '#a50026' }
        ]
      }
    },
    relativeHumidity: {
      key: 'relativeHumidity',
      label: '相对湿度',
      short: 'RH',
      unit: '%',
      colorScale: {
        domain: [0, 100],
        breaks: [
          { value: 0, color: '#f7fbff' },
          { value: 10, color: '#deebf7' },
          { value: 20, color: '#c6dbef' },
          { value: 30, color: '#9ecae1' },
          { value: 40, color: '#6baed6' },
          { value: 50, color: '#4292c6' },
          { value: 60, color: '#2171b5' },
          { value: 70, color: '#08519c' },
          { value: 80, color: '#08306b' },
          { value: 90, color: '#54278f' },
          { value: 100, color: '#3f007d' }
        ]
      }
    }
  }

  const variableOptions = computed(() => {
    const data = fusionData.value
    return data
      ? (Object.keys(data.variables) as CloudRadiometerFusionVariableKey[]).map((key) => ({
          key,
          label: data.variables[key].label
        }))
      : []
  })
  const maxWindowStart = computed(() =>
    Math.max(0, (fusionData.value?.timestamp.length ?? 0) - WINDOW_SIZE)
  )
  const activeField = computed<YunRadarFieldSpec | null>(() => {
    const data = fusionData.value
    if (!data) return null
    const variable = data.variables[selectedVariable.value]
    const timestamps = data.timestamp.slice(windowStart.value, windowStart.value + WINDOW_SIZE)
    return {
      data: {
        height: data.height,
        timestamp: timestamps,
        values: variable.values.map((row) =>
          row.slice(windowStart.value, windowStart.value + WINDOW_SIZE)
        )
      },
      config: variableConfigs[selectedVariable.value],
      title: variable.label,
      subtitle: `${data.stationName || '辐射计 / 云雷达'} · ${timestamps[0] ?? ''} 至 ${timestamps.at(-1) ?? ''}`
    }
  })

  onMounted(async () => {
    try {
      const [radiometerPayload, cloudRadarPayload] = await Promise.all([
        fetchJson(radiometerUrl),
        fetchJson(cloudRadarUrl)
      ])
      fusionData.value = fuseCloudRadiometerData(radiometerPayload, cloudRadarPayload)
    } catch (loadError) {
      error.value = loadError instanceof Error ? loadError.message : String(loadError)
    } finally {
      loading.value = false
    }
  })

  async function fetchJson(url: string): Promise<unknown> {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`)
    return response.json()
  }
</script>

<template>
  <div class="fusion-example">
    <header class="fusion-example__header">
      <div>
        <p class="fusion-example__eyebrow">Cloud Radar + Radiometer</p>
        <h1>云雷达与微波辐射计数据融合</h1>
        <p
          >按统一时间、高度坐标合并原始观测，不做插值；未采样位置保留为 null。云雷达高度单位为
          m，辐射计高度由 km 转为 m。</p
        >
      </div>
      <div v-if="fusionData" class="fusion-example__summary">
        <span>{{ fusionData.timestamp.length }} 个时次</span>
        <span>{{ fusionData.height.length }} 个高度层</span>
        <span>{{ fusionData.stationName || '观测站' }}</span>
      </div>
    </header>

    <section class="fusion-example__controls">
      <div class="fusion-example__variables">
        <button
          v-for="item in variableOptions"
          :key="item.key"
          type="button"
          :class="{ active: selectedVariable === item.key }"
          @click="selectedVariable = item.key"
        >
          {{ item.label }}
        </button>
      </div>
      <label v-if="fusionData" class="fusion-example__time-control">
        <span>时间窗口</span>
        <input v-model.number="windowStart" type="range" min="0" :max="maxWindowStart" step="1" />
        <span>{{ fusionData.timestamp[windowStart] }}</span>
      </label>
    </section>

    <section class="fusion-example__chart">
      <div v-if="loading" class="fusion-example__state">正在加载并融合本地观测数据…</div>
      <div v-else-if="error" class="fusion-example__state fusion-example__state--error">
        融合失败：{{ error }}
      </div>
      <WmcsYunRadarTimeHeightChart
        v-else-if="activeField"
        :field="activeField"
        :interpolate="false"
        render-mode="heatmap"
        :height="620"
      />
      <div v-else class="fusion-example__state">暂无可用数据</div>
    </section>
  </div>
</template>

<style scoped>
  .fusion-example {
    display: grid;
    width: 100%;
    height: 100%;
    min-height: 0;
    grid-template-rows: auto auto minmax(0, 1fr);
    gap: 12px;
    padding: 16px;
    overflow: auto;
    background: linear-gradient(135deg, #eef6ff 0%, #f8fbff 52%, #fff 100%);
  }

  .fusion-example__header,
  .fusion-example__controls,
  .fusion-example__chart {
    padding: 14px 16px;
    background: #fff;
    border: 1px solid #dbeafe;
    border-radius: 14px;
  }

  .fusion-example__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
  }

  .fusion-example__eyebrow {
    margin: 0 0 4px;
    color: #3766c3;
    font-size: 11px;
    font-weight: 700;
  }

  .fusion-example__header h1 {
    margin: 0;
    color: #0f172a;
    font-size: 18px;
  }

  .fusion-example__header p {
    max-width: 760px;
    margin: 6px 0 0;
    color: #475569;
    font-size: 12px;
    line-height: 1.6;
  }

  .fusion-example__summary,
  .fusion-example__variables,
  .fusion-example__controls,
  .fusion-example__time-control {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }

  .fusion-example__summary span {
    padding: 6px 10px;
    color: #334155;
    font-size: 12px;
    background: #f1f5f9;
    border-radius: 999px;
  }

  .fusion-example__controls {
    justify-content: space-between;
  }

  .fusion-example__variables button {
    padding: 7px 12px;
    color: #475569;
    background: #fff;
    border: 1px solid #dbeafe;
    border-radius: 999px;
    cursor: pointer;
  }

  .fusion-example__variables button.active {
    color: #fff;
    background: #3766c3;
    border-color: #3766c3;
  }

  .fusion-example__time-control {
    color: #475569;
    font-size: 12px;
  }

  .fusion-example__time-control input {
    width: min(280px, 30vw);
  }

  .fusion-example__chart {
    min-height: 0;
    overflow: auto;
  }

  .fusion-example__state {
    display: grid;
    min-height: 300px;
    place-items: center;
    color: #64748b;
    font-size: 13px;
  }

  .fusion-example__state--error {
    color: #b91c1c;
  }
</style>
