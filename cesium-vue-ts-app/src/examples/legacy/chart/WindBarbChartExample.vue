<script setup lang="ts">
import { computed, ref } from 'vue';
import { WmcsWindBarbChart } from '@wmcs/chart';
import type { WindProfileRecord } from '@wmcs/chart';
import wind1203 from '../../assets/wind-1203.json';

const records = wind1203 as WindProfileRecord[];
const radarTypes = computed(() => [...new Set(records.map((item) => item.radar_type ?? ''))].filter(Boolean));
const activeRadarType = ref('ROBS');

// 仅展示 12:00 ~ 17:00 时段的数据（data_time 为 YYYY-MM-DD HH:MM:SS，可字符串比较）
const TIME_MIN = '2025-12-03 12:00:00';
const TIME_MAX = '2025-12-03 17:00:00';
const visibleRecords = computed(() =>
    records.filter((item) => {
        if (activeRadarType.value && item.radar_type !== activeRadarType.value) return false;
        const t = String(item.data_time ?? '');
        return t >= TIME_MIN && t <= TIME_MAX;
    })
);

const summaryCards = computed(() => {
    const first = visibleRecords.value[0];
    const last = visibleRecords.value[visibleRecords.value.length - 1];
    if (!first || !last) return [];
    const heightCount = JSON.parse(String(first.height)).length;
    return [
        { label: '站点', value: `${first.station_code} · ${first.lon}, ${first.lat}` },
        { label: '观测时段', value: `${first.data_time.slice(5, 16)} ~ ${last.data_time.slice(5, 16)}` },
        { label: '观测时次', value: `${visibleRecords.value.length} 次` },
        { label: '高度层', value: `${heightCount} 层（50~5000m）` },
        { label: '雷达类型', value: activeRadarType.value || '全部' }
    ];
});
</script>

<template>
    <div class="wind-barb-page">
        <header class="wind-barb-page__header">
            <div>
                <p class="wind-barb-page__eyebrow">Wind Barb · D3 + @turf/turf</p>
                <h1>风廓线风羽图（时间-高度剖面）</h1>
                <p>横轴为观测时间、纵轴为高度（50~5000 m），每个格点绘制标准气象风羽：杆尖指向风的来向，短羽/长羽/三角旗按 5/10/50 kt 规则表示风速，颜色随风速渐变（低风速青 →
                    高风速红紫），清晰呈现风切变与风向随时间的演变。支持按风速过滤与风羽大小调节。</p>
            </div>
            <div class="wind-barb-page__radar-types">
                <button v-for="type in radarTypes" :key="type" :class="{ active: activeRadarType === type }"
                    @click="activeRadarType = type">{{ type }}</button>
            </div>
        </header>

        <!-- <section class="wind-barb-page__summary" aria-label="数据摘要">
            <div v-for="item in summaryCards" :key="item.label" class="wind-barb-page__summary-item">
                <span>{{ item.label }}</span>
                <strong :title="item.value">{{ item.value }}</strong>
            </div>
        </section> -->

        <section class="wind-barb-page__chart">
            <WmcsWindBarbChart :data="visibleRecords" :radar-type="activeRadarType" title="北京站风廓线风羽图（时间-高度剖面）" />
        </section>
    </div>
</template>

<style scoped>
.wind-barb-page {
    display: grid;
    width: 100%;
    height: 100%;
    min-height: 0;
    grid-template-rows: auto auto auto;
    gap: 14px;
    padding: 16px;
    overflow: auto;
    background:
        radial-gradient(circle at 12% 8%, rgba(14, 165, 233, 0.12), transparent 30%),
        radial-gradient(circle at 88% 6%, rgba(124, 58, 237, 0.1), transparent 28%),
        linear-gradient(135deg, #eef6ff 0%, #f8fbff 52%, #ffffff 100%);
}

.wind-barb-page__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
    padding: 16px 18px;
    background: rgba(255, 255, 255, 0.94);
    border: 1px solid #dbeafe;
    border-radius: 16px;
    box-shadow: 0 12px 28px rgba(31, 42, 68, 0.06);
}

.wind-barb-page__eyebrow {
    margin: 0 0 4px;
    color: #2563eb;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
}

.wind-barb-page__header h1 {
    margin: 0;
    font-size: 18px;
    color: #0f172a;
}

.wind-barb-page__header p {
    margin: 6px 0 0;
    max-width: 720px;
    color: #475569;
    font-size: 12.5px;
    line-height: 1.7;
}

.wind-barb-page__radar-types {
    display: flex;
    align-items: center;
    gap: 8px;
    align-self: center;
}

.wind-barb-page__radar-types button {
    padding: 6px 14px;
    border: 1px solid #dbeafe;
    border-radius: 999px;
    background: #ffffff;
    color: #475569;
    font-size: 12px;
    cursor: pointer;
    transition: all 0.15s ease;
}

.wind-barb-page__radar-types button:hover {
    border-color: #93c5fd;
    color: #2563eb;
}

.wind-barb-page__radar-types button.active {
    background: #2563eb;
    border-color: #2563eb;
    color: #ffffff;
}

.wind-barb-page__summary {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 10px;
}

.wind-barb-page__summary-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px 14px;
    background: rgba(255, 255, 255, 0.92);
    border: 1px solid #e2e8f0;
    border-radius: 12px;
}

.wind-barb-page__summary-item span {
    color: #64748b;
    font-size: 11px;
}

.wind-barb-page__summary-item strong {
    color: #0f172a;
    font-size: 13px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.wind-barb-page__chart {
    min-height: 720px;
    padding: 12px;
    background: #fff;
    border: 1px solid #e2e8f0;
    border-radius: 16px;
    box-shadow: 0 12px 28px rgba(31, 42, 68, 0.06);
}
</style>
