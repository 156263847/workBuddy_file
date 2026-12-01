<script setup lang="ts">
import { GeoJsonMaskLayer, WmcsViewer, type GeoJsonMaskData } from '@wmcs/cesium';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { REGION_TEST_FEATURE_COLLECTION } from '../../config/regionTestData';

// 与 mars3d 遮罩示例一致的数据源（合肥市边界）。
const DEMO_GEOJSON_URL = 'https://data.mars3d.cn/file/geojson/areas/340100.json';

const mapElement = ref<HTMLElement>();
const maskColor = ref('#021a4f');
const maskOpacity = ref(0.9);
const outlineColor = ref('#39e09b');
const outlineWidth = ref(6);
const maskVisible = ref(true);
const outlineVisible = ref(true);
const regionCount = ref(0);

let map: WmcsViewer | undefined;
let maskLayer: GeoJsonMaskLayer | undefined;
let disposed = false;

async function loadDemoData(layer: GeoJsonMaskLayer): Promise<void> {
    try {
        await layer.load(DEMO_GEOJSON_URL);
    } catch (error) {
        // 在线数据不可用时退回本地测试区域，保证示例始终可见。
        console.warn('[GeoJsonMaskExample] 在线 GeoJSON 加载失败，使用本地测试数据。', error);
        layer.setData(REGION_TEST_FEATURE_COLLECTION as unknown as GeoJsonMaskData);
    }
    if (disposed) return;
    regionCount.value = layer.regionCount;
    void layer.flyTo(0);
}

onMounted(() => {
    if (!mapElement.value) return;
    map = new WmcsViewer(mapElement.value, { navigation: true });
    maskLayer = map.createGeoJsonMaskLayer({
        color: maskColor.value,
        opacity: maskOpacity.value,
        outlineColor: outlineColor.value,
        outlineWidth: outlineWidth.value,
        show: maskVisible.value,
        showOutline: outlineVisible.value,
        // 中国区域外框，性能更优；需要覆盖整个地球时改为 global: true。
        global: false,
        clampToGround: true
    });
    void loadDemoData(maskLayer);
});

watch(maskColor, (color) => maskLayer?.setColor(color));
watch(maskOpacity, (opacity) => maskLayer?.setOpacity(opacity));
watch(outlineColor, (color) => maskLayer?.setOutlineColor(color));
watch(outlineWidth, (width) => maskLayer?.setOutlineWidth(width));
watch(maskVisible, (visible) => maskLayer?.setShow(visible));
watch(outlineVisible, (visible) => maskLayer?.setOutlineShow(visible));

onBeforeUnmount(() => {
    disposed = true;
    maskLayer = undefined;
    map?.destroy();
    map = undefined;
});
</script>

<template>
    <div class="geojson-mask-example">
        <div ref="mapElement" class="geojson-mask-example__map" />

        <div class="geojson-mask-toolbar" aria-label="GeoJSON 遮罩样式控制">
            <label class="geojson-mask-control geojson-mask-control--color">
                <span>遮罩颜色</span>
                <input v-model="maskColor" type="color" aria-label="遮罩颜色">
            </label>

            <label class="geojson-mask-control">
                <span>遮罩透明度 {{ maskOpacity.toFixed(2) }}</span>
                <input v-model.number="maskOpacity" type="range" min="0" max="1" step="0.05">
            </label>

            <label class="geojson-mask-control geojson-mask-control--color">
                <span>边界颜色</span>
                <input v-model="outlineColor" type="color" aria-label="边界颜色">
            </label>

            <label class="geojson-mask-control">
                <span>边界宽度 {{ outlineWidth.toFixed(1) }}</span>
                <input v-model.number="outlineWidth" type="range" min="1" max="12" step="0.5">
            </label>

            <label class="geojson-mask-control geojson-mask-control--toggle">
                <span>显示遮罩</span>
                <input v-model="maskVisible" type="checkbox" role="switch" aria-label="显示遮罩">
            </label>

            <label class="geojson-mask-control geojson-mask-control--toggle">
                <span>显示边界</span>
                <input v-model="outlineVisible" type="checkbox" role="switch" aria-label="显示边界">
            </label>

            <output class="geojson-mask-count" aria-live="polite">
                <span>挖孔区域</span>
                <strong>{{ regionCount }}</strong>
            </output>
        </div>
    </div>
</template>

<style scoped>
.geojson-mask-example,
.geojson-mask-example__map {
    width: 100%;
}

.geojson-mask-example {
    position: relative;
    height: 100%;
}

.geojson-mask-example__map {
    height: 100%;
}

.geojson-mask-toolbar {
    position: absolute;
    left: 12px;
    top: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 210px;
    padding: 12px;
    border-radius: 8px;
    background: rgba(12, 19, 24, 0.82);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
    color: #d7e6ef;
    font-size: 12px;
}

.geojson-mask-control {
    display: flex;
    align-items: center;
    gap: 8px;
}

.geojson-mask-control>span {
    flex: 1;
    color: #9fb8c6;
}

.geojson-mask-control input[type='range'],
.geojson-mask-control--toggle input {
    accent-color: #4dd0ff;
}

.geojson-mask-control--color input[type='color'] {
    width: 28px;
    height: 22px;
    padding: 0;
    border: none;
    background: none;
}

.geojson-mask-count {
    display: flex;
    justify-content: space-between;
    padding-top: 6px;
    border-top: 1px solid rgba(255, 255, 255, 0.12);
    color: #9fb8c6;
}

.geojson-mask-count strong {
    color: #67d5ff;
    font-family: Consolas, Menlo, monospace;
}
</style>
