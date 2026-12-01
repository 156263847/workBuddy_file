<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
    WmcsYunRadarTimeHeightChart,
    YUN_RADAR_FIELDS,
    type YunRadarFieldData,
    type YunRadarFieldKey,
    type YunRadarFieldSpec,
    type YunRadarLegendConfig,
    type YunRadarRawPayload,
    type YunRadarRenderMode
} from '@wmcs/chart';
// ?url 方式引入：Vite 以静态资源 URL 提供，避免 5.8MB JSON 打包进 JS / 触发 TS 字面量类型推断
import yunRadarUrl from '../../assets/yunRadar.json?url';

/** 外部控制：当前展示要素。 */
const activeField = ref<YunRadarFieldKey>('z');
/** 外部控制：是否开启 turf IDW 插值。 */
const interpolate = ref(true);
/** 外部控制：渲染方式（等值面 / 逐格热力图）。 */
const renderMode = ref<YunRadarRenderMode>('contour');
/** 外部控制：各向异性（'auto' = 跟随要素推荐；数字 = 手动覆盖）。 */
const anisotropy = ref<string>('auto');
/** 当前要素推荐各向异性（数据显示用）。 */
const fieldAnisotropy = computed(() => YUN_RADAR_FIELDS[activeField.value].anisotropy);
/** 传给组件的插值参数（auto → undefined，组件用 config 推荐）。 */
const interpAnisotropy = computed<number | undefined>(() =>
    anisotropy.value === 'auto' ? undefined : Number(anisotropy.value)
);
const anisotropyOptions = computed(() => [
    { value: 'auto', label: `跟随要素(推荐 ${fieldAnisotropy.value ?? '—'})` },
    { value: '1', label: '各向同性 1.0' },
    { value: '1.5', label: '1.5' },
    { value: '2', label: '2.0' },
    { value: '2.5', label: '2.5' },
    { value: '3', label: '3.0' },
    { value: '4', label: '4.0' }
]);

const payload = ref<YunRadarRawPayload | null>(null);
const loading = ref(true);
const error = ref('');

const fieldOptions = (Object.keys(YUN_RADAR_FIELDS) as YunRadarFieldKey[]).map((key) => ({
    key,
    label: YUN_RADAR_FIELDS[key].label,
    short: YUN_RADAR_FIELDS[key].short,
    unit: YUN_RADAR_FIELDS[key].unit
}));

/**
 * 【图例配置】由「外部」按要素传入：中文名/符号/单位/离散色标/各向异性。
 * 这里取 SDK 的参考目录，业务侧也可用各自接口返回的色标自行定义。
 */
const fieldConfig = computed<YunRadarLegendConfig>(() => YUN_RADAR_FIELDS[activeField.value]);

/**
 * 【单要素数据】由「外部」按当前要素从接口取对应字段（如 z_list → values）
 * 组装成 { height, timestamp, values } 后传入 SDK；SDK 只渲染这一个要素。
 */
const fieldData = computed<YunRadarFieldData | null>(() => {
    const raw = payload.value?.data as (Record<string, unknown> & { height: number[]; timestamp: string[] }) | undefined;
    if (!raw) return null;
    const list = raw[`${activeField.value}_list`];
    if (!Array.isArray(list)) return null;
    return { height: raw.height, timestamp: raw.timestamp, values: list as (number | null)[][] };
});

/** 【站点行】由外部传入（可选，展示在标题下方，如 [站点]代码）。 */
const stationText = ref('[淳安汾口垂直观测站]K1332');
/**
 * 【单要素打包】把 data + 展示 config + 标题/站点合成一个 field 对象：
 * 外部切要素只需换这个对象（标题缺省用 config.label，起止时间由组件据数据自动生成）。
 */
const fieldSpec = computed<YunRadarFieldSpec | null>(() => {
    if (!fieldData.value) return null;
    return {
        data: fieldData.value,
        config: fieldConfig.value,
        title: fieldConfig.value.label,
        subtitle: stationText.value
    };
});

onMounted(async () => {
    try {
        const res = await fetch(yunRadarUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json: unknown = await res.json();
        if (json && typeof json === 'object' && 'data' in json) {
            payload.value = json as YunRadarRawPayload;
        } else {
            payload.value = { data: json as YunRadarRawPayload['data'] };
        }
    } catch (err) {
        error.value = err instanceof Error ? err.message : String(err);
    } finally {
        loading.value = false;
    }
});
</script>

<template>
    <div class="yun-radar-example">
        <header class="yun-radar-example__header">
            <div>
                <p class="yun-radar-example__eyebrow">Yun Radar · D3 + @turf/turf IDW</p>
                <h1>云雷达时间-高度剖面（外部驱动）</h1>
                <p>外部按要素切换并获取对应数据（<code>{{ activeField }}_list</code> → values）传入 SDK；
                    图例/色标/单位/各向异性经 <code>config</code>、标题经 <code>title</code> 由外部传入，SDK 不内置具体要素。
                    null 格点不显示；IDW 插值在 Worker 中运行，只补空值、观测值 1:1 保留。
                </p>
            </div>
            <div class="yun-radar-example__controls">
                <div class="yun-radar-example__fields">
                    <button v-for="item in fieldOptions" :key="item.key" :class="{ active: activeField === item.key }"
                        :title="`${item.label} (${item.unit})`" @click="activeField = item.key">
                        {{ item.short }} · {{ item.label }}
                    </button>
                </div>
                <div class="yun-radar-example__fields">
                    <button :class="{ active: renderMode === 'heatmap' }" @click="renderMode = 'heatmap'">逐格热力图</button>
                    <button :class="{ active: renderMode === 'contour' }" @click="renderMode = 'contour'">等值面</button>
                </div>
                <label class="yun-radar-example__switch" :class="{ on: interpolate }">
                    <input v-model="interpolate" type="checkbox" />
                    <span class="yun-radar-example__switch-track"><i /></span>
                    <em>{{ interpolate ? 'turf IDW 插值' : '原始格点' }}</em>
                </label>
                <label v-if="interpolate" class="yun-radar-example__aniso">
                    <span>各向异性</span>
                    <select v-model="anisotropy">
                        <option v-for="opt in anisotropyOptions" :key="opt.value" :value="opt.value">
                            {{ opt.label }}
                        </option>
                    </select>
                </label>
            </div>
        </header>

        <section class="yun-radar-example__stage">
            <div v-if="loading" class="yun-radar-example__state">正在加载 yunRadar.json（约 5.8 MB）…</div>
            <div v-else-if="error" class="yun-radar-example__state yun-radar-example__state--error">
                数据加载失败：{{ error }}
            </div>
            <WmcsYunRadarTimeHeightChart v-else-if="fieldSpec" :field="fieldSpec" :interpolate="interpolate"
                :interpolate-options="{ anisotropy: interpAnisotropy }" :render-mode="renderMode" />
        </section>
    </div>
</template>

<style scoped>
.yun-radar-example {
    display: grid;
    width: 100%;
    height: 100%;
    min-height: 0;
    grid-template-rows: auto minmax(0, 1fr);
    gap: 12px;
    padding: 16px;
    overflow: auto;
    background:
        radial-gradient(circle at 12% 8%, rgba(55, 102, 195, 0.1), transparent 30%),
        radial-gradient(circle at 88% 6%, rgba(139, 92, 246, 0.08), transparent 28%),
        linear-gradient(135deg, #eef6ff 0%, #f8fbff 52%, #ffffff 100%);
}

.yun-radar-example__header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
    padding: 14px 16px;
    background: rgba(255, 255, 255, 0.94);
    border: 1px solid #dbeafe;
    border-radius: 14px;
    box-shadow: 0 12px 28px rgba(31, 42, 68, 0.06);
}

.yun-radar-example__eyebrow {
    margin: 0 0 4px;
    color: #3766c3;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
}

.yun-radar-example__header h1 {
    margin: 0;
    font-size: 17px;
    color: #0f172a;
}

.yun-radar-example__header p {
    margin: 6px 0 0;
    max-width: 760px;
    color: #475569;
    font-size: 12.5px;
    line-height: 1.7;
}

.yun-radar-example__controls {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
    align-self: center;
}

.yun-radar-example__fields {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
}

.yun-radar-example__fields button {
    padding: 6px 12px;
    border: 1px solid #dbeafe;
    border-radius: 999px;
    background: #ffffff;
    color: #475569;
    font-size: 12px;
    cursor: pointer;
    transition: all 0.15s ease;
}

.yun-radar-example__fields button:hover {
    border-color: #93c5fd;
    color: #3766c3;
}

.yun-radar-example__fields button.active {
    background: #3766c3;
    border-color: #3766c3;
    color: #ffffff;
}

.yun-radar-example__switch {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    cursor: pointer;
    user-select: none;
}

.yun-radar-example__switch input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
}

.yun-radar-example__switch-track {
    position: relative;
    width: 38px;
    height: 20px;
    border-radius: 999px;
    background: #cbd5e1;
    transition: background 0.18s ease;
}

.yun-radar-example__switch-track i {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #ffffff;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.25);
    transition: transform 0.18s ease;
}

.yun-radar-example__switch.on .yun-radar-example__switch-track {
    background: #3766c3;
}

.yun-radar-example__switch.on .yun-radar-example__switch-track i {
    transform: translateX(18px);
}

.yun-radar-example__switch em {
    font-style: normal;
    color: #64748b;
    font-size: 12px;
    font-weight: 600;
}

.yun-radar-example__aniso {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    color: #64748b;
    font-size: 12px;
    font-weight: 600;
}

.yun-radar-example__aniso select {
    padding: 5px 8px;
    border: 1px solid #dbeafe;
    border-radius: 8px;
    background: #ffffff;
    color: #334155;
    font-size: 12px;
    cursor: pointer;
    outline: none;
}

.yun-radar-example__aniso select:focus {
    border-color: #3766c3;
}

.yun-radar-example__stage {
    min-height: 640px;
    padding: 10px;
    background: #ffffff;
    border: 1px solid #e2e8f0;
    border-radius: 14px;
    box-shadow: 0 12px 28px rgba(31, 42, 68, 0.06);
}

.yun-radar-example__state {
    display: grid;
    height: 100%;
    min-height: 300px;
    place-items: center;
    color: #64748b;
    font-size: 13px;
}

.yun-radar-example__state--error {
    color: #b91c1c;
}
</style>
