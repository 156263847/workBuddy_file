<script setup lang="ts">
import {
  WmcsGnssWaterVaporStation,
  type GnssWaterVaporStationRecord
} from '@wmcs/chart';
import testResponse from '../../../../../../../packages/wmcs-chart/today/GNSS水汽站/test.json';

const stationData = testResponse.data as GnssWaterVaporStationRecord[];
</script>

<template>
  <div class="gnss-water-vapor-example">
    <header>
      <div>
        <strong>GNSS 水汽站实时观测</strong>
        <span>{{ stationData[0]?.Station_Name }} · {{ stationData.length }} 条数据</span>
      </div>
      <span class="gnss-water-vapor-example__status"><i />数据正常</span>
    </header>
    <WmcsGnssWaterVaporStation :data="stationData" :show-values="true"  />
  </div>
</template>

<style scoped>
.gnss-water-vapor-example {
  display: grid;
  width: 100%;
  min-width: 0;
  min-height: 500px;
  grid-template-rows: auto minmax(0, 1fr);
  background: #fff;
}

.gnss-water-vapor-example > header {
  display: flex;
  min-height: 54px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 16px;
  border-bottom: 1px solid #e9eef3;
  background: #f8fafc;
}

.gnss-water-vapor-example > header > div { display: grid; gap: 3px; }
.gnss-water-vapor-example > header strong { color: #1e293b; font-size: 13px; }
.gnss-water-vapor-example > header span { color: #64748b; font-size: 11px; }

.gnss-water-vapor-example__status {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  color: #168b70 !important;
}

.gnss-water-vapor-example__status i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #1fb58b;
}
</style>
