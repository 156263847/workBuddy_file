<script setup lang="ts">
import { WmcsDvd2PanelChart, createDvd2PanelMock } from '@wmcs/chart';

// 内置一套贴合参考图形态的模拟数据；接入后端时把 mock 替换为归一化后的记录即可。
const mock = createDvd2PanelMock();
const title = 'OTT Measurement in A0452 station 2026-04-08';
</script>

<template>
  <div class="dvd2-panel-example">
    <WmcsDvd2PanelChart
      :data="mock.rows"
      :spectrum="mock.spectrum"
      :dp-bins="mock.dpBins"
      :title="title"
    />
  </div>
</template>

<style scoped>
.dvd2-panel-example { display: block; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; background: #fff; }
</style>
