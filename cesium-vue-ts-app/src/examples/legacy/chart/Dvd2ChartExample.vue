<script setup lang="ts">
import {
  WmcsDvd2Chart,
  normalizeDvd2Product,
  type Dvd2ProductResponse
} from '@wmcs/chart';
import response from '../../../../../../../packages/wmcs-chart/today/二维成像降水粒子谱仪（雨滴谱）/test产品数据.json';

// 示例保持接口原始 columns + items 格式，由 SDK 工具统一转换。
const productResponse = response as Dvd2ProductResponse;
const productData = normalizeDvd2Product(productResponse);
const stationId = productResponse.data?.stationId ?? '--';
</script>

<template>
  <div class="dvd2-chart-example">
    <header>
      <div>
        <strong>二维成像降水粒子谱仪（雨滴谱）</strong>
        <span>站点 {{ stationId }} · {{ productData.length }} 条 L2 产品数据</span>
      </div>
      <span class="dvd2-chart-example__status"><i />数据正常</span>
    </header>
    <WmcsDvd2Chart :data="productData" :height="430" :show-values="true" />
  </div>
</template>

<style scoped>
.dvd2-chart-example { display: grid; width: 100%; min-width: 0; min-height: 560px; grid-template-rows: auto minmax(0, 1fr); background: #fff; }
.dvd2-chart-example > header { display: flex; min-height: 58px; align-items: center; justify-content: space-between; gap: 16px; padding: 0 16px; border-bottom: 1px solid #e9eef3; background: #f8fafc; }
.dvd2-chart-example > header > div { display: grid; gap: 3px; }
.dvd2-chart-example > header strong { color: #1e293b; font-size: 13px; }
.dvd2-chart-example > header span { color: #64748b; font-size: 11px; }
.dvd2-chart-example__status { display: inline-flex; flex: 0 0 auto; align-items: center; gap: 6px; color: #168b70 !important; }
.dvd2-chart-example__status i { width: 7px; height: 7px; border-radius: 50%; background: #1fb58b; }
</style>
