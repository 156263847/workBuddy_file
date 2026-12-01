<script setup lang="ts">
import {
  SatelliteSpaceProfileChart,
  type SatelliteProfilePayload
} from '@wmcs/chart';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const chartElement = ref<HTMLElement>();
let chart: SatelliteSpaceProfileChart | undefined;
let dataVersion = 0;

onMounted(() => {
  if (!chartElement.value) return;
  chart = SatelliteSpaceProfileChart.create({
    container: chartElement.value,
    data: createProfilePayload(dataVersion)
  });
});

onBeforeUnmount(() => {
  chart?.destroy();
  chart = undefined;
});

/** 更新原实例的数据，用于验证组件 update 生命周期。 */
function updateProfile(): void {
  dataVersion = (dataVersion + 1) % 4;
  chart?.update({ data: createProfilePayload(dataVersion) });
}

function createProfilePayload(version: number): SatelliteProfilePayload {
  const pointCount = 48;
  const productTime = `2026-07-22 ${String(10 + version).padStart(2, '0')}:00:00`;

  return {
    file_times: { cth: productTime, ctt: productTime },
    points: Array.from({ length: pointCount }, (_, index) => {
      const ratio = index / (pointCount - 1);
      const cloudCore = Math.exp(-((ratio - 0.58) ** 2) / 0.025);
      const height = 7.5
        + Math.sin(ratio * Math.PI * 3.5 + version * 0.4) * 2.8
        + cloudCore * 5.2;

      return {
        lon: 104.2 + ratio * 7.6,
        lat: 30.1 + ratio * 3.3,
        locationName: index === 0 ? '起点' : index === pointCount - 1 ? '终点' : undefined,
        cth: Math.round(height * 10) / 10,
        ctt: Math.round((16 - height * 6.2 + Math.sin(ratio * Math.PI * 5) * 2.5) * 10) / 10
      };
    })
  };
}
</script>

<template>
  <div class="satellite-profile-example">
    <div class="satellite-profile-example__toolbar">
      <span>48 个采样点</span>
      <button type="button" @click="updateProfile">更新数据</button>
    </div>
    <div ref="chartElement" class="satellite-profile-example__chart" />
  </div>
</template>

<style scoped>
.satellite-profile-example { display: grid; width: 100%; height: 500px; grid-template-rows: 48px minmax(0, 1fr); background: #fff; }
.satellite-profile-example__toolbar { display: flex; align-items: center; justify-content: space-between; padding: 0 14px; border-bottom: 1px solid #e9eeec; color: #6e7a75; background: #f8faf9; font-size: 11px; }
.satellite-profile-example__toolbar button { min-height: 30px; padding: 0 12px; border: 1px solid #3766c3; border-radius: 4px; color: #fff; background: #3766c3; cursor: pointer; }
.satellite-profile-example__chart { min-width: 0; min-height: 0; overflow: hidden; }
</style>
