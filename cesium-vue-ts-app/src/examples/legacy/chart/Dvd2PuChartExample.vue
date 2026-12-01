<script setup lang="ts">
import { WmcsDvd2PuChart, normalizeDvd2PuProduct, type Dvd2PuResponse } from '@wmcs/chart';
import response from '../../../../../../../packages/wmcs-chart/today/二维成像降水粒子谱仪（雨滴谱）/test粒子谱数据.json';

const productResponse = response as Dvd2PuResponse;
const spectrumData = normalizeDvd2PuProduct(productResponse);
const stationId = productResponse.data?.stationId ?? '--';
const date = productResponse.data?.date ?? '--';
</script>

<template>
  <div class="dvd2pu-chart-example">
    <header>
      <div>
        <strong>二维成像降水粒子谱仪（雨滴谱）</strong>
        <span>站点 {{ stationId }} · {{ date }} · {{ spectrumData.length }} 个分箱</span>
      </div>
      <span class="dvd2pu-chart-example__status"><i />当日累计粒子谱</span>
    </header>
    <WmcsDvd2PuChart :data="spectrumData" :height="520" />
  </div>
</template>

<style scoped>
.dvd2pu-chart-example { display: grid; width: 100%; min-width: 0; min-height: 650px; grid-template-rows: auto minmax(0, 1fr); background: #fff; }
.dvd2pu-chart-example > header { display: flex; min-height: 58px; align-items: center; justify-content: space-between; gap: 16px; padding: 0 16px; border-bottom: 1px solid #e9eef3; background: #f8fafc; }
.dvd2pu-chart-example > header > div { display: grid; gap: 3px; }.dvd2pu-chart-example > header strong { color: #1e293b; font-size: 13px; }.dvd2pu-chart-example > header span { color: #64748b; font-size: 11px; }
.dvd2pu-chart-example__status { display: inline-flex; flex: 0 0 auto; align-items: center; gap: 6px; color: #3766c3 !important; }.dvd2pu-chart-example__status i { width: 7px; height: 7px; border-radius: 50%; background: #3766c3; }
</style>
