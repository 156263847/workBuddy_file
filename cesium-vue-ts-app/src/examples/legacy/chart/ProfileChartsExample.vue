<script setup lang="ts">
import {
    ProfileCharts,
    chartRegistry,
    createDemoSatelliteProfileData,
    normalizeProfilePayload
} from '@wmcs/chart';
import { onBeforeUnmount, onMounted, ref } from 'vue';

type ChartType = 'satellite-space-profile' | 'profile-chart' | 'plane-radar-profile';

const chartElement = ref<HTMLElement>();
const currentType = ref<ChartType>('satellite-space-profile');
const registeredTypes = chartRegistry.list();

const typeOptions: { key: ChartType; label: string }[] = [
    { key: 'satellite-space-profile', label: '卫星空间剖面' },
    { key: 'profile-chart', label: 'ECMWF 垂直剖面' },
    { key: 'plane-radar-profile', label: '飞机雷达剖面' }
];

let chart: ProfileCharts | undefined;
let dataVersion = 0;

function buildOptions(type: ChartType): Record<string, unknown> {
    if (type === 'satellite-space-profile') {
        return {
            data: createDemoSatelliteProfileData(),
            title: `卫星云顶高度与温度空间剖面 v${dataVersion}`
        };
    }
    if (type === 'profile-chart') {
        return {
            data: normalizeProfilePayload({}),
            fillElement: 'r',
            showWindBarb: true,
            contourLayers: ['thetaSe']
        };
    }
    // plane-radar-profile：data 省略时渲染器内部使用演示数据
    return { title: '飞机雷达轨迹剖面' };
}

function mountChart(): void {
    if (!chartElement.value) return;
    chart?.destroy();
    chart = new ProfileCharts({
        type: currentType.value,
        container: chartElement.value,
        options: buildOptions(currentType.value)
    });
}

function onTypeChange(event: Event): void {
    currentType.value = (event.target as HTMLSelectElement).value as ChartType;
    dataVersion = 0;
    mountChart();
}

/** 通过门面 update 验证统一更新生命周期。 */
function updateChart(): void {
    if (!chart) return;
    dataVersion = (dataVersion + 1) % 4;
    chart.update(buildOptions(currentType.value));
}

onMounted(mountChart);

onBeforeUnmount(() => {
    chart?.destroy();
    chart = undefined;
});
</script>

<template>
    <div class="profile-charts-example">
        <div class="profile-charts-example__toolbar">
            <label>
                图表类型
                <select :value="currentType" @change="onTypeChange">
                    <option v-for="item in typeOptions" :key="item.key" :value="item.key">{{ item.label }}</option>
                </select>
            </label>
            <span class="profile-charts-example__types">已注册:{{ registeredTypes.join(' · ') }}</span>
            <button type="button" @click="updateChart">更新数据</button>
        </div>
        <div ref="chartElement" class="profile-charts-example__chart" />
    </div>
</template>

<style scoped>
.profile-charts-example {
    display: grid;
    width: 100%;
    height: 500px;
    grid-template-rows: 48px minmax(0, 1fr);
    background: #fff;
}

.profile-charts-example__toolbar {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 0 14px;
    border-bottom: 1px solid #e9eeec;
    color: #6e7a75;
    background: #f8faf9;
    font-size: 11px;
}

.profile-charts-example__toolbar label {
    display: flex;
    align-items: center;
    gap: 6px;
}

.profile-charts-example__toolbar select {
    min-height: 28px;
    padding: 0 8px;
    border: 1px solid #d4dcd8;
    border-radius: 4px;
    color: #2f3b36;
    background: #fff;
}

.profile-charts-example__types {
    margin-left: auto;
    overflow: hidden;
    max-width: 320px;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.profile-charts-example__toolbar button {
    min-height: 30px;
    padding: 0 12px;
    border: 1px solid #3766c3;
    border-radius: 4px;
    color: #fff;
    background: #3766c3;
    cursor: pointer;
}

.profile-charts-example__chart {
    min-width: 0;
    min-height: 0;
    overflow: hidden;
}
</style>
