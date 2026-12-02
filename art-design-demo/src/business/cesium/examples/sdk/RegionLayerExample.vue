<script setup lang="ts">
import {
    CHINA_CITY_BORDER_URL,
    CHINA_PROVINCE_BORDER_URL,
    loadRegionBorderGeoJSON,
    RegionLayer,
    WmcsViewer
} from '@wmcs/cesium';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

const mapElement = ref<HTMLElement>();
const provinceVisible = ref(true);
const cityVisible = ref(true);
const labelVisible = ref(true);
const fillColor = ref('#2f93b8');
const fillOpacity = ref(0.12);
const provinceColor = ref('#ecf8ff');
const cityColor = ref('#48b9d6');
const lineOpacity = ref(0.8);
const provinceWidth = ref(2.5);
const cityWidth = ref(1);
const labelColor = ref('#ffffff');
const labelOpacity = ref(0.95);
const labelSize = ref(16);
const provinceCount = ref(0);
const cityCount = ref(0);
const errorMessage = ref('');

let map: WmcsViewer | undefined;
let provinceLayer: RegionLayer | undefined;
let cityLayer: RegionLayer | undefined;
let disposed = false;

onMounted(async () => {
    if (!mapElement.value) return;
    try {
        map = new WmcsViewer(mapElement.value, { navigation: true });
        provinceLayer = map.createRegionLayer({
            fillColor: fillColor.value,
            fillOpacity: fillOpacity.value,
            lineColor: provinceColor.value,
            lineOpacity: lineOpacity.value,
            lineWidth: provinceWidth.value,
            labelColor: labelColor.value,
            labelOpacity: labelOpacity.value,
            labelFontSize: labelSize.value,
            labelShowBackground: true,
            labelBackgroundOpacity: 0.38,
            show: provinceVisible.value,
            showLabel: labelVisible.value
        });
        cityLayer = map.createRegionLayer({
            lineColor: cityColor.value,
            lineOpacity: lineOpacity.value,
            lineWidth: cityWidth.value,
            labelColor: labelColor.value,
            labelOpacity: labelOpacity.value,
            labelFontSize: Math.max(10, labelSize.value - 4),
            labelMaxDistance: 7_500_000,
            show: cityVisible.value,
            showFill: false,
            showLabel: labelVisible.value
        });

        const [provinceData, cityData] = await Promise.all([
            loadRegionBorderGeoJSON(CHINA_PROVINCE_BORDER_URL),
            loadRegionBorderGeoJSON(CHINA_CITY_BORDER_URL)
        ]);
        if (disposed) return;
        provinceLayer.setGeoJSON(provinceData);
        cityLayer.setGeoJSON(cityData);
        provinceCount.value = provinceData.features.length;
        cityCount.value = cityData.features.length;
        void provinceLayer.flyTo(0);
    } catch (error) {
        if (!disposed) errorMessage.value = error instanceof Error ? error.message : String(error);
    }
});

watch(provinceVisible, (visible) => provinceLayer?.setShow(visible));
watch(cityVisible, (visible) => cityLayer?.setShow(visible));
watch(labelVisible, (visible) => {
    provinceLayer?.setLabelShow(visible);
    cityLayer?.setLabelShow(visible);
});
watch([fillColor, fillOpacity, provinceColor, lineOpacity, provinceWidth], () => {
    provinceLayer?.setStyle({
        fillColor: fillColor.value,
        fillOpacity: fillOpacity.value,
        lineColor: provinceColor.value,
        lineOpacity: lineOpacity.value,
        lineWidth: provinceWidth.value
    });
});
watch([cityColor, lineOpacity, cityWidth], () => {
    cityLayer?.setStyle({
        lineColor: cityColor.value,
        lineOpacity: lineOpacity.value,
        lineWidth: cityWidth.value
    });
});
watch([labelColor, labelOpacity, labelSize], () => {
    provinceLayer?.setStyle({
        labelColor: labelColor.value,
        labelOpacity: labelOpacity.value,
        labelFontSize: labelSize.value
    });
    cityLayer?.setStyle({
        labelColor: labelColor.value,
        labelOpacity: labelOpacity.value,
        labelFontSize: Math.max(10, labelSize.value - 4)
    });
});

onBeforeUnmount(() => {
    disposed = true;
    provinceLayer = undefined;
    cityLayer = undefined;
    map?.destroy();
    map = undefined;
});
</script>

<template>
    <div class="region-example">
        <div ref="mapElement" class="region-example__map" />

        <div class="region-toolbar" aria-label="区域边界样式控制">
            <label class="region-control region-control--toggle">
                <span>省级边界</span>
                <input v-model="provinceVisible" type="checkbox" role="switch" aria-label="显示省级边界" />
            </label>

            <label class="region-control region-control--toggle">
                <span>市级边界</span>
                <input v-model="cityVisible" type="checkbox" role="switch" aria-label="显示市级边界" />
            </label>

            <label class="region-control region-control--toggle">
                <span>中心名称</span>
                <input v-model="labelVisible" type="checkbox" role="switch" aria-label="显示中心名称" />
            </label>

            <label class="region-control region-control--color">
                <span>填充颜色</span>
                <input v-model="fillColor" type="color" aria-label="区域填充颜色" />
            </label>

            <label class="region-control">
                <span>填充透明度 {{ fillOpacity.toFixed(2) }}</span>
                <input v-model.number="fillOpacity" type="range" min="0" max="1" step="0.05" />
            </label>

            <label class="region-control region-control--color">
                <span>省界颜色</span>
                <input v-model="provinceColor" type="color" aria-label="省界颜色" />
            </label>

            <label class="region-control region-control--color">
                <span>市界颜色</span>
                <input v-model="cityColor" type="color" aria-label="市界颜色" />
            </label>

            <label class="region-control">
                <span>边界透明度 {{ lineOpacity.toFixed(2) }}</span>
                <input v-model.number="lineOpacity" type="range" min="0" max="1" step="0.05" />
            </label>

            <label class="region-control">
                <span>省界宽度 {{ provinceWidth.toFixed(1) }}</span>
                <input v-model.number="provinceWidth" type="range" min="1" max="6" step="0.5" />
            </label>

            <label class="region-control">
                <span>市界宽度 {{ cityWidth.toFixed(1) }}</span>
                <input v-model.number="cityWidth" type="range" min="0.5" max="4" step="0.5" />
            </label>

            <label class="region-control region-control--color">
                <span>名称颜色</span>
                <input v-model="labelColor" type="color" aria-label="中心名称颜色" />
            </label>

            <label class="region-control">
                <span>名称透明度 {{ labelOpacity.toFixed(2) }}</span>
                <input v-model.number="labelOpacity" type="range" min="0" max="1" step="0.05" />
            </label>

            <label class="region-control">
                <span>名称字号 {{ labelSize }}</span>
                <input v-model.number="labelSize" type="range" min="10" max="28" step="1" />
            </label>

            <output class="region-count" aria-live="polite">
                <span>省 / 市数量</span>
                <strong>{{ provinceCount }} / {{ cityCount }}</strong>
            </output>
            <p v-if="errorMessage" class="region-error" role="alert">
                {{ errorMessage }}
            </p>
        </div>
    </div>
</template>

<style scoped>
.region-example,
.region-example__map {
    width: 100%;
}

.region-example {
    position: relative;
    height: 100%;
}

.region-example__map {
    height: 100%;
}

.region-toolbar {
    position: absolute;
    left: 12px;
    top: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 210px;
    max-height: calc(100% - 24px);
    overflow-y: auto;
    padding: 12px;
    border-radius: 8px;
    background: rgba(12, 19, 24, 0.82);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
    color: #d7e6ef;
    font-size: 12px;
}

.region-control {
    display: flex;
    align-items: center;
    gap: 8px;
}

.region-control > span {
    flex: 1;
    color: #9fb8c6;
}

.region-control input[type='range'],
.region-control--toggle input {
    accent-color: #4dd0ff;
}

.region-control--color input[type='color'] {
    width: 28px;
    height: 22px;
    padding: 0;
    border: none;
    background: none;
}

.region-count {
    display: flex;
    justify-content: space-between;
    padding-top: 6px;
    border-top: 1px solid rgba(255, 255, 255, 0.12);
    color: #9fb8c6;
}

.region-count strong {
    color: #67d5ff;
    font-family: Consolas, Menlo, monospace;
}

.region-error {
    margin: 0;
    color: #fca5a5;
    line-height: 1.5;
}
</style>
