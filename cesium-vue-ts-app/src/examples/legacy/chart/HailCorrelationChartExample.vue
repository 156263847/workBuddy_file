<script setup lang="ts">
import {
  WmcsHailCorrelationChart,
  type HailRecord
} from '@wmcs/chart';
import response from '../../../../../../../packages/wmcs-chart/today/雹谱仪/test.json';

const hailData = response.data as HailRecord[];
const hailData1 = []
</script>

<template>
  <div class="hail-correlation-example">
    <header>
      <div>
        <strong>雹谱仪关联观测</strong>
        <span>{{ hailData[0]?.station_code }} · {{ hailData.length }} 个分钟时次</span>
      </div>
      <span class="hail-correlation-example__status"><i />分钟数据</span>
    </header>
    <WmcsHailCorrelationChart :data="hailData" :height="500" />
  </div>
</template>

<style scoped>
.hail-correlation-example {
  display: block;
  width: 100%;
  height: 100%;
  min-width: 0;
  overflow-y: auto;
  background: #fff;
}

.hail-correlation-example > header {
  display: flex;
  min-height: 54px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 16px;
  border-bottom: 1px solid #e9eef3;
  background: #f8fafc;
}

.hail-correlation-example > header > div { display: grid; gap: 3px; }
.hail-correlation-example > header strong { color: #1e293b; font-size: 13px; }
.hail-correlation-example > header span { color: #64748b; font-size: 11px; }

.hail-correlation-example__status {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  color: #b45309 !important;
}

.hail-correlation-example__status i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #e69138;
}
</style>
