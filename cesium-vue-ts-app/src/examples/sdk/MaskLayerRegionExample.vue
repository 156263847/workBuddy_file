<script setup lang="ts">
import {
    CHINA_PROVINCE_BORDER_URL,
    loadRegionBorderGeoJSON,
    MaskLayerRegion,
    WmcsViewer,
    type GeoJsonMaskData
} from '@wmcs/cesium';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

const mapElement = ref<HTMLElement>();
const maskColor = ref('#101820');
const maskOpacity = ref(0.68);
const maskVisible = ref(true);
const outlineVisible = ref(true);
const regionIndex = ref(0);

// 西藏自治区：复用 SDK 内置的省级行政区划边界（本地 GeoJSON，真实矢量轮廓）。
const TIBET_ADCODE = 540000;

// 下拉项：第 0 项是真实行政区边界，其余是便于对比的小范围矩形。
const regionOptions = ['西藏（真实边界）', '北京（矩形）', '上海（矩形）'] as const;

// 矩形示例数据，切换后可观察区域孔洞随数据更新。
const rectangleRegions: GeoJsonMaskData[] = [
    {
        type: 'Feature',
        properties: { name: '北京示例区域' },
        geometry: {
            type: 'Polygon',
            coordinates: [[
                [115.72, 39.52], [117.42, 39.52], [117.42, 40.42],
                [115.72, 40.42], [115.72, 39.52]
            ]]
        }
    },
    {
        type: 'FeatureCollection',
        features: [
            {
                type: 'Feature',
                properties: { name: '上海示例区域' },
                geometry: {
                    type: 'Polygon',
                    coordinates: [[
                        [120.82, 30.66], [122.05, 30.66], [122.05, 31.62],
                        [120.82, 31.62], [120.82, 30.66]
                    ]]
                }
            }
        ]
    }
];

let tibetRegion: GeoJsonMaskData | undefined;

let map: WmcsViewer | undefined;
let layer: MaskLayerRegion | undefined;

/** 当前选中的例外区域数据。 */
function currentRegion(): GeoJsonMaskData | undefined {
    if (regionIndex.value === 0) return tibetRegion;
    return rectangleRegions[regionIndex.value - 1];
}

onMounted(async () => {
    if (!mapElement.value) return;
    map = new WmcsViewer(mapElement.value, { navigation: true });

    // 先加载真实省级边界，保证首帧就是西藏轮廓（失败时回退到矩形示例）。
    try {
        const collection = await loadRegionBorderGeoJSON(CHINA_PROVINCE_BORDER_URL);
        const tibet = collection.features.find(
            (feature) => Number((feature.properties as { adcode?: number } | null)?.adcode) === TIBET_ADCODE
        );
        tibetRegion = tibet as unknown as GeoJsonMaskData;
    } catch (error) {
        console.warn('[MaskLayerRegionExample] 省级边界加载失败，回退到矩形示例。', error);
    }
    if (!map) return;

    layer = map.createMaskLayerRegion({
        region: currentRegion(),
        color: maskColor.value,
        opacity: maskOpacity.value,
        show: maskVisible.value,
        showOutline: outlineVisible.value,
        outlineColor: '#62d7ff',
        outlineOpacity: 0.95,
        outlineWidth: 2,
        // 默认全球覆盖：Globe 材质逐像素判断，例外区域靠栅格纹理挖孔，
        // 不需要任何大跨度多边形/瓦片实体。需要限制蒙版范围时传
        // global: false（中国区域）或自定义 bounds。
        global: true,
        // 行政区轮廓顶点多、跨度大，栅格纹理取 2048 让边界更锐利（默认 1024）。
        rasterSize: 2048
    });
    void layer.flyTo(0);
});

watch(maskColor, (color) => layer?.setColor(color));
watch(maskOpacity, (opacity) => layer?.setOpacity(opacity));
watch(maskVisible, (visible) => layer?.setShow(visible));
watch(outlineVisible, (visible) => layer?.setOutlineShow(visible));
watch(regionIndex, () => {
    const region = currentRegion();
    if (!region || !layer) return;
    layer.setRegion(region);
    void layer.flyTo(0);
});

onBeforeUnmount(() => {
    layer = undefined;
    map?.destroy();
    map = undefined;
});
</script>

<template>
    <div class="mask-region-example">
        <div ref="mapElement" class="mask-region-example__map" />

        <div class="mask-region-toolbar" aria-label="区域例外蒙版控制">
            <div class="mask-region-toolbar__title">区域例外蒙版</div>
            <label class="mask-region-control mask-region-control--color">
                <span>蒙版颜色</span>
                <input v-model="maskColor" type="color" aria-label="蒙版颜色">
            </label>

            <label class="mask-region-control">
                <span>透明度 {{ maskOpacity.toFixed(2) }}</span>
                <input v-model.number="maskOpacity" type="range" min="0" max="1" step="0.01">
            </label>

            <label class="mask-region-control">
                <span>例外区域</span>
                <select v-model.number="regionIndex" aria-label="选择例外区域">
                    <option v-for="(label, index) in regionOptions" :key="label" :value="index">{{ label }}</option>
                </select>
            </label>

            <label class="mask-region-control mask-region-control--toggle">
                <span>显示蒙版</span>
                <input v-model="maskVisible" type="checkbox" role="switch" aria-label="显示蒙版">
            </label>

            <label class="mask-region-control mask-region-control--toggle">
                <span>显示边界</span>
                <input v-model="outlineVisible" type="checkbox" role="switch" aria-label="显示边界">
            </label>
        </div>
    </div>
</template>

<style scoped>
.mask-region-example,
.mask-region-example__map {
    width: 100%;
}

.mask-region-example {
    position: relative;
    height: 100%;
}

.mask-region-example__map {
    height: 100%;
}

.mask-region-toolbar {
    position: absolute;
    top: 12px;
    left: 12px;
    display: flex;
    width: 218px;
    flex-direction: column;
    gap: 9px;
    padding: 13px;
    border: 1px solid rgba(111, 218, 255, 0.3);
    border-radius: 8px;
    color: #dcecf4;
    background: rgba(10, 21, 31, 0.88);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
    font-size: 12px;
}

.mask-region-toolbar__title {
    padding-bottom: 7px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.13);
    color: #71d8ff;
    font-weight: 600;
}

.mask-region-control {
    display: flex;
    align-items: center;
    gap: 9px;
}

.mask-region-control > span {
    min-width: 74px;
    color: #a8bfca;
}

.mask-region-control input[type='range'] {
    width: 100px;
    accent-color: #4dd0ff;
}

.mask-region-control input[type='checkbox'] {
    accent-color: #4dd0ff;
}

.mask-region-control input[type='color'] {
    width: 30px;
    height: 22px;
    padding: 0;
    border: 0;
    background: transparent;
}

.mask-region-control select {
    min-width: 100px;
    padding: 3px 6px;
    border: 1px solid #456171;
    border-radius: 4px;
    color: #dcecf4;
    background: #172b38;
}
</style>
