<script setup lang="ts">
import { MaskLayer, WmcsViewer } from '@wmcs/cesium';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

const mapElement = ref<HTMLElement>();
const maskColor = ref('#1d2a3a');
const maskOpacity = ref(0.6);
const maskVisible = ref(true);

let map: WmcsViewer | undefined;
let maskLayer: MaskLayer | undefined;

onMounted(() => {
    if (!mapElement.value) return;
    map = new WmcsViewer(mapElement.value, { navigation: true });
    maskLayer = map.createMaskLayer({
        color: maskColor.value,
        opacity: maskOpacity.value,
        show: maskVisible.value
    });
});

watch(maskColor, (color) => maskLayer?.setColor(color));
watch(maskOpacity, (opacity) => maskLayer?.setOpacity(opacity));
watch(maskVisible, (visible) => maskLayer?.setShow(visible));

onBeforeUnmount(() => {
    maskLayer = undefined;
    map?.destroy();
    map = undefined;
});
</script>

<template>
    <div class="mask-example">
        <div ref="mapElement" class="mask-example__map" />

        <div class="mask-toolbar" aria-label="蒙版样式控制">
            <label class="mask-control mask-control--color">
                <span>颜色</span>
                <input v-model="maskColor" type="color" aria-label="蒙版颜色">
            </label>

            <label class="mask-control">
                <span>透明度 {{ maskOpacity.toFixed(2) }}</span>
                <input v-model.number="maskOpacity" type="range" min="0" max="1" step="0.05">
            </label>

            <label class="mask-control mask-control--toggle">
                <span>显示</span>
                <input v-model="maskVisible" type="checkbox" role="switch" aria-label="显示蒙版">
            </label>
        </div>
    </div>
</template>

<style scoped>
.mask-example,
.mask-example__map {
    width: 100%;
}

.mask-example {
    position: relative;
    height: 100%;
}

.mask-example__map {
    height: 100%;
}

.mask-toolbar {
    position: absolute;
    left: 12px;
    top: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border-radius: 8px;
    background: rgba(12, 19, 24, 0.82);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
    color: #d7e6ef;
    font-size: 12px;
}

.mask-control {
    display: flex;
    align-items: center;
    gap: 8px;
}

.mask-control>span {
    min-width: 88px;
    color: #9fb8c6;
}

.mask-control input[type='range'],
.mask-control--toggle input {
    accent-color: #4dd0ff;
}

.mask-control--color input[type='color'] {
    width: 28px;
    height: 22px;
    padding: 0;
    border: none;
    background: none;
}
</style>
