<script setup lang="ts">
import {
  WmcsCloudHeightChart,
  type CloudHeightRecord
} from '@wmcs/chart';
import response from '../../../../../../../packages/wmcs-chart/today/云高仪/test.json';

const cloudHeightData = response.data as CloudHeightRecord[];
</script>

<template>
  <div class="cloud-height-example">
    <WmcsCloudHeightChart :data="cloudHeightData" :height="450" :show-values="true" />
  </div>
</template>

<style scoped>
.cloud-height-example {
  display: block;
  width: 100%;
  height: 100%;
  min-width: 0;
  overflow-y: auto;
  background: #fff;
}
</style>
