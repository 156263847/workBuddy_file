<script setup lang="ts">
import { MaskLayer, RegionLayer, WmcsViewer } from '@wmcs/cesium';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { featureCollectionToRegions } from '../../config/regionTestData';

/** 常用蒙版预设色，快速切换演示。 */
const PRESET_COLORS = ['#000000', '#1d2a3a', '#1c6681', '#4dd0ff', '#ff4d4f'] as const;

const mapElement = ref<HTMLElement>();
const maskColor = ref('#000000');
const maskOpacity = ref(0.6);
const maskVisible = ref(true);
const regionVisible = ref(true);
const regionFillVisible = ref(true);
const regionOutlineVisible = ref(true);
const regionFillColor = ref('#4dd0ff');
const regionFillOpacity = ref(0.25);
const regionLineColor = ref('#92abce');
const regionLineOpacity = ref(1);
const regionLineWidth = ref(3);

let map: WmcsViewer | undefined;
let maskLayer: MaskLayer | undefined;
let regionLayer: RegionLayer | undefined;

const maskStatus = computed(() => {
    if (!maskVisible.value) return '蒙版已隐藏';
    return `${maskColor.value} · ${(maskOpacity.value * 100).toFixed(0)}%`;
});

onMounted(() => {
    if (!mapElement.value) return;
    // WmcsViewer 默认加载保障底图，蒙版与区域边界集成在其上。
    map = new WmcsViewer(mapElement.value, { navigation: true });
    maskLayer = map.createMaskLayer({
        color: maskColor.value,
        opacity: maskOpacity.value,
        show: maskVisible.value
    });
    regionLayer = map.createRegionLayer({
        fillColor: regionFillColor.value,
        fillOpacity: regionFillOpacity.value,
        lineColor: regionLineColor.value,
        lineOpacity: regionLineOpacity.value,
        lineWidth: regionLineWidth.value,
        show: regionVisible.value,
        showFill: regionFillVisible.value,
        showOutline: regionOutlineVisible.value
    });
    regionLayer.setRegions(featureCollectionToRegions());
    void regionLayer.flyTo(0);
});

watch(maskColor, (color) => maskLayer?.setColor(color));
watch(maskOpacity, (opacity) => maskLayer?.setOpacity(opacity));
watch(maskVisible, (visible) => maskLayer?.setShow(visible));
watch(regionVisible, (visible) => regionLayer?.setShow(visible));
watch(regionFillVisible, (visible) => regionLayer?.setFillShow(visible));
watch(regionOutlineVisible, (visible) => regionLayer?.setOutlineShow(visible));
watch([regionFillColor, regionFillOpacity, regionLineColor, regionLineOpacity, regionLineWidth], () => {
    regionLayer?.setStyle({
        fillColor: regionFillColor.value,
        fillOpacity: regionFillOpacity.value,
        lineColor: regionLineColor.value,
        lineOpacity: regionLineOpacity.value,
        lineWidth: regionLineWidth.value
    });
});

onBeforeUnmount(() => {
    maskLayer = undefined;
    regionLayer = undefined;
    map?.destroy();
    map = undefined;
});
</script>

<template>
    <div class="integration-page">
        <section class="integration-stage" aria-label="@wmcs/cesium 集成演示">
            <div ref="mapElement" class="integration-stage__map" />

            <div class="mask-panel" aria-label="蒙版图层控制">
                <header class="mask-panel__header">
                    <p class="eyebrow">WMCS-CESIUM · INTEGRATION</p>
                    <h2>蒙版图层</h2>
                    <span>WmcsViewer + MaskLayer 集成</span>
                </header>

                <label class="mask-control mask-control--color">
                    <span>蒙版颜色</span>
                    <input v-model="maskColor" type="color" aria-label="蒙版颜色">
                </label>

                <div class="mask-presets" role="group" aria-label="蒙版预设颜色">
                    <button v-for="preset in PRESET_COLORS" :key="preset" type="button" class="mask-preset"
                        :class="{ 'mask-preset--active': maskColor === preset }" :style="{ backgroundColor: preset }"
                        :aria-label="`使用蒙版颜色 ${preset}`" @click="maskColor = preset" />
                </div>

                <label class="mask-control">
                    <span>透明度 {{ maskOpacity.toFixed(2) }}</span>
                    <input v-model.number="maskOpacity" type="range" min="0" max="1" step="0.05">
                </label>

                <label class="mask-control mask-control--toggle">
                    <span>显示蒙版</span>
                    <input v-model="maskVisible" type="checkbox" role="switch" aria-label="显示蒙版">
                </label>

                <output class="mask-status" aria-live="polite">{{ maskStatus }}</output>

                <section class="region-group" aria-label="区域边界图层控制">
                    <header class="region-group__header">
                        <h3>区域边界</h3>
                        <span>RegionLayer 面 + 线</span>
                    </header>

                    <label class="mask-control mask-control--color">
                        <span>填充颜色</span>
                        <input v-model="regionFillColor" type="color" aria-label="区域填充颜色">
                    </label>

                    <label class="mask-control">
                        <span>填充透明度 {{ regionFillOpacity.toFixed(2) }}</span>
                        <input v-model.number="regionFillOpacity" type="range" min="0" max="1" step="0.05"
                            aria-label="区域填充透明度">
                    </label>

                    <label class="mask-control mask-control--color">
                        <span>边界颜色</span>
                        <input v-model="regionLineColor" type="color" aria-label="区域边界颜色">
                    </label>

                    <label class="mask-control">
                        <span>边界透明度 {{ regionLineOpacity.toFixed(2) }}</span>
                        <input v-model.number="regionLineOpacity" type="range" min="0" max="1" step="0.05"
                            aria-label="区域边界透明度">
                    </label>

                    <label class="mask-control">
                        <span>边界宽度 {{ regionLineWidth.toFixed(1) }}</span>
                        <input v-model.number="regionLineWidth" type="range" min="1" max="10" step="0.5"
                            aria-label="区域边界宽度">
                    </label>

                    <label class="mask-control mask-control--toggle">
                        <span>显示区域</span>
                        <input v-model="regionVisible" type="checkbox" role="switch" aria-label="显示区域边界">
                    </label>

                    <label class="mask-control mask-control--toggle">
                        <span>显示填充</span>
                        <input v-model="regionFillVisible" type="checkbox" role="switch" aria-label="显示区域填充">
                    </label>

                    <label class="mask-control mask-control--toggle">
                        <span>显示边界</span>
                        <input v-model="regionOutlineVisible" type="checkbox" role="switch" aria-label="显示区域边界线">
                    </label>
                </section>
            </div>
        </section>
    </div>
</template>

<style scoped>
.integration-page {
    position: relative;
    width: 100%;
    /* 地图永远占满顶部导航以下的全部视口高度，不随宽度成比例。 */
    height: calc(100vh - 60px);
    height: calc(100dvh - 60px);
}

.integration-stage {
    position: relative;
    width: 100%;
    height: 100%;
}

.integration-stage__map {
    width: 100%;
    height: 100%;
}

.mask-panel {
    position: absolute;
    left: 16px;
    top: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 230px;
    padding: 14px;
    border-radius: 10px;
    background: rgba(12, 19, 24, 0.85);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.4);
    color: #d7e6ef;
    font-size: 12px;
}

.mask-panel__header {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-bottom: 2px;
}

.mask-panel__header .eyebrow {
    margin: 0;
    font-size: 10px;
    letter-spacing: 0.12em;
    color: #67d5ff;
}

.mask-panel__header h2 {
    margin: 0;
    font-size: 16px;
    color: #eaf4fa;
}

.mask-panel__header>span {
    color: #9fb8c6;
}

.mask-control {
    display: flex;
    align-items: center;
    gap: 8px;
}

.mask-control>span {
    flex: 1;
    color: #9fb8c6;
}

.mask-control input[type='range'],
.mask-control--toggle input {
    accent-color: #4dd0ff;
}

.mask-control--color input[type='color'] {
    width: 34px;
    height: 24px;
    padding: 0;
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 4px;
    background: none;
}

.mask-presets {
    display: flex;
    gap: 8px;
}

.mask-preset {
    width: 22px;
    height: 22px;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 50%;
    cursor: pointer;
    outline-offset: 2px;
}

.mask-preset--active {
    border-color: #ffffff;
}

.mask-status {
    padding-top: 6px;
    border-top: 1px solid rgba(255, 255, 255, 0.12);
    color: #67d5ff;
    font-family: Consolas, Menlo, monospace;
    font-size: 11px;
}

.region-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid rgba(255, 255, 255, 0.12);
}

.region-group__header {
    display: flex;
    align-items: baseline;
    gap: 8px;
}

.region-group__header h3 {
    margin: 0;
    font-size: 13px;
    color: #eaf4fa;
}

.region-group__header span {
    color: #9fb8c6;
    font-size: 11px;
}
</style>
