<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { ModeProfileResultCharts, normalizeModeProfileResult } from '@wmcs/chart';
import type { ModeProfileData } from '@wmcs/chart';

const loading = ref(true);
const loadError = ref('');
const modeData = ref<ModeProfileData | null>(null);

onMounted(async () => {
    try {
        const response = await fetch(`${import.meta.env.BASE_URL}data/cpefs.json`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = await response.json();
        modeData.value = normalizeModeProfileResult(payload);
    } catch (error) {
        loadError.value = error instanceof Error ? error.message : String(error);
    } finally {
        loading.value = false;
    }
});

const summaryCards = computed(() => {
    const data = modeData.value;
    if (!data) return [];
    const totalDistance = data.distances[data.distances.length - 1] ?? 0;
    return [
        { label: '水平采样点', value: `${data.distances.length} 个` },
        { label: '气压层', value: `${data.levels.length} 层` },
        { label: '剖面总长度', value: `${totalDistance.toFixed(1)} km` },
        { label: '可绘制要素', value: Object.keys(data.variables).join('、') },
        { label: '接口时次', value: `${data.baseInfo.dataTime || '示例数据'} / ${data.baseInfo.foreTime}h` }
    ];
});
</script>

<template>
    <div class="mode-profile-page">
        <header class="mode-profile-page__header">
            <div>
                <p class="mode-profile-page__eyebrow">Interactive Analysis · cpefs.json</p>
                <h1>模式数据-剖面分析</h1>
                <p>单图展示所有要素变量：QC 默认阴影填色，冰晶数浓度默认等值线，温度线默认显示 0、-5、-10、-20、-30、-40℃，右侧气压换算海拔。</p>
            </div>
            <span class="mode-profile-page__hint">点击图表工具栏「要素变量显示设置」按钮，在弹窗中查看并配置模式数据剖面表</span>
        </header>

        <section class="mode-profile-page__summary" aria-label="数据摘要">
            <div v-for="item in summaryCards" :key="item.label" class="mode-profile-page__summary-item">
                <span>{{ item.label }}</span>
                <strong :title="item.value">{{ item.value }}</strong>
            </div>
        </section>

        <section class="mode-profile-page__chart">
            <div v-if="loading" class="mode-profile-page__state">数据加载中...</div>
            <div v-else-if="loadError" class="mode-profile-page__state mode-profile-page__state--error">
                加载失败：{{ loadError }}
            </div>
            <div v-else-if="modeData" class="mode-profile-page__chart-body">
                <ModeProfileResultCharts :data="modeData" />
            </div>
            <div v-else class="mode-profile-page__state">暂无数据</div>
        </section>
    </div>
</template>

<style scoped>
.mode-profile-page {
    display: grid;
    width: 100%;
    height: 100%;
    min-height: 0;
    grid-template-rows: auto auto minmax(0, 1fr);
    gap: 14px;
    padding: 16px;
    overflow: auto;
    background:
        radial-gradient(circle at 12% 8%, rgba(14, 165, 233, 0.12), transparent 30%),
        radial-gradient(circle at 88% 6%, rgba(124, 58, 237, 0.1), transparent 28%),
        linear-gradient(135deg, #eef6ff 0%, #f8fbff 52%, #ffffff 100%);
}

.mode-profile-page__header {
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

.mode-profile-page__eyebrow {
    margin: 0 0 4px;
    color: #2563eb;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.1em;
    text-transform: uppercase;
}

.mode-profile-page__header h1 {
    margin: 0 0 6px;
    color: #0f172a;
    font-size: 22px;
}

.mode-profile-page__header p {
    max-width: 760px;
    margin: 0;
    color: #64748b;
    font-size: 13px;
    line-height: 1.7;
}

.mode-profile-page__hint {
    align-self: center;
    padding: 8px 12px;
    color: #1557b0;
    font-size: 12px;
    background: #eff6ff;
    border: 1px solid #bfdbfe;
    border-radius: 10px;
}

.mode-profile-page__summary {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 10px;
}

.mode-profile-page__summary-item {
    display: grid;
    gap: 4px;
    padding: 10px 12px;
    background: rgba(255, 255, 255, 0.94);
    border: 1px solid #e0efff;
    border-radius: 12px;
    min-width: 0;
}

.mode-profile-page__summary-item span {
    color: #64748b;
    font-size: 12px;
}

.mode-profile-page__summary-item strong {
    overflow: hidden;
    color: #0f172a;
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.mode-profile-page__chart {
    display: flex;
    min-width: 0;
    min-height: 0;
    flex-direction: column;
    overflow: auto;
}

.mode-profile-page__chart-body {
    min-width: 0;
    min-height: 0;
}

.mode-profile-page__state {
    display: grid;
    place-items: center;
    flex: 1;
    color: #6e7a75;
    font-size: 13px;
    background: #fff;
    border: 1px solid #dbeafe;
    border-radius: 16px;
}

.mode-profile-page__state--error {
    color: #dc2626;
}

@media (max-width: 1100px) {
    .mode-profile-page__summary {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
}
</style>
