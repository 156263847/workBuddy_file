<script setup lang="ts">
import { WmcsDraggablePointer, WmcsViewer, type DraggablePointerState } from '@wmcs/cesium';
import { Cartesian3, Color } from 'cesium';
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const pointerState = ref<DraggablePointerState>();
let map: WmcsViewer | undefined;
let pointer: WmcsDraggablePointer | undefined;

const defaults = {
    length: 80000,
    lineColor: '#ffffff',
    lineWidth: 1,
    label: '标杆',
    showPoint: false,
    labelColor: '#fff7ed',
    labelBackgroundColor: '#17212b',
    labelBackgroundOpacity: 0,
    backgroundTransparent: true,
    labelBorderColor: '#ffffff',
    labelBorderWidth: 1,
            labelOffset: { x: 16, y: 0 }
};
const form = reactive({ ...defaults });

const bearingText = computed(() => `${(pointerState.value?.bearing ?? 45).toFixed(1)}°`);
const distanceText = computed(() => `${((pointerState.value?.distance ?? 80000) / 1000).toFixed(1)} km`);

function applyConfig(): void {
    if (!map) return;
    form.length = Math.min(2_000_000, Math.max(1, Number(form.length) || defaults.length));
    form.lineWidth = Math.min(12, Math.max(1, Number(form.lineWidth) || defaults.lineWidth));
    form.labelBackgroundOpacity = Math.min(1, Math.max(0, Number(form.labelBackgroundOpacity) || 0));
    form.labelBorderWidth = Math.min(10, Math.max(0, Number(form.labelBorderWidth) || 0));
    // 应用配置时仅重建一个标杆实体组，兼容 playground 仍加载旧版 SDK dist 的场景。
    // 保留当前方位，避免用户调样式后标杆跳回初始方向。
    createPointer(pointerState.value?.bearing ?? 45);
}

function resetConfig(): void {
    Object.assign(form, defaults);
    applyConfig();
}

function createPointer(bearing: number): void {
    if (!map) return;
    pointer?.destroy();
    const pointerOptions = {
        ...form,
        labelBackgroundColor: form.backgroundTransparent ? 'transparent' : form.labelBackgroundColor,
        labelBackgroundOpacity: form.backgroundTransparent ? 0 : form.labelBackgroundOpacity
    };
    pointer = new WmcsDraggablePointer(
        map.viewer,
        {
            anchor: { longitude: 116.8, latitude: 39.6, height: 0 },
            bearing,
            ...pointerOptions
        },
        (state) => {
            pointerState.value = state;
        }
    );
    pointerState.value = pointer.getState();
}

onMounted(() => {
    if (!mapElement.value) return;

    map = new WmcsViewer(mapElement.value, { navigation: true });
    map.viewer.scene.globe.baseColor = Color.fromCssColorString('#24536b');
    map.viewer.camera.setView({
        destination: Cartesian3.fromDegrees(116.8, 39.6, 950000)
    });

    createPointer(45);
});

onBeforeUnmount(() => {
    pointer?.destroy();
    pointer = undefined;
    map?.destroy();
    map = undefined;
});
</script>

<template>
    <div class="pointer-example">
        <div ref="mapElement" class="pointer-example__map" />
        <form class="pointer-example__panel" novalidate @submit.prevent="applyConfig">
            <strong>标杆配置</strong>
            <label class="pointer-example__multiline-label">文案<textarea v-model="form.label" rows="2" maxlength="120" placeholder="支持换行，例如：标杆\n重点方向" /></label>
            <label>长度 (m)<input v-model.number="form.length" type="number" min="1" max="2000000" step="any" /></label>
            <label>线条颜色<input v-model="form.lineColor" type="color" /></label>
            <label>线条宽度<input v-model.number="form.lineWidth" type="number" min="1" max="12" step="1" /></label>
            <label>背景颜色<input v-model="form.labelBackgroundColor" type="color" /></label>
            <label>背景透明度<input v-model.number="form.labelBackgroundOpacity" type="number" min="0" max="1" step="any" /></label>
            <label class="pointer-example__check"><input v-model="form.backgroundTransparent" type="checkbox" />背景透明</label>
            <label>边框颜色<input v-model="form.labelBorderColor" type="color" /></label>
            <label>边框宽度<input v-model.number="form.labelBorderWidth" type="number" min="0" max="10" step="1" /></label>
            <label class="pointer-example__check"><input v-model="form.showPoint" type="checkbox" />显示锚点和端点</label>
            <div class="pointer-example__actions">
                <button type="submit">应用配置</button>
                <button type="button" @click="resetConfig">恢复默认</button>
            </div>
        </form>
    </div>
</template>

<style scoped>
.pointer-example,
.pointer-example__map {
    width: 100%;
    height: 100%;
}

.pointer-example {
    position: relative;
    overflow: hidden;
    background: #101820;
}

.pointer-example__panel {
    position: absolute;
    z-index: 3;
    top: 14px;
    right: 14px;
    display: grid;
    gap: 8px;
    width: min(230px, calc(100% - 28px));
    padding: 12px;
    border: 1px solid rgb(255 255 255 / 24%);
    border-radius: 4px;
    color: #f4f8fa;
    background: rgb(17 27 35 / 94%);
    box-shadow: 0 8px 24px rgb(0 0 0 / 24%);
}

.pointer-example__panel strong {
    font-size: 12px;
}

.pointer-example__panel label {
    display: grid;
    grid-template-columns: 1fr 92px;
    align-items: center;
    gap: 8px;
    color: #c5d4da;
    font-size: 11px;
}

.pointer-example__panel input[type='text'],
.pointer-example__panel input[type='number'] {
    box-sizing: border-box;
    width: 92px;
    min-height: 25px;
    padding: 3px 6px;
    border: 1px solid rgb(255 255 255 / 24%);
    border-radius: 3px;
    color: #f4f8fa;
    background: rgb(255 255 255 / 8%);
}

.pointer-example__panel textarea {
    box-sizing: border-box;
    width: 92px;
    min-height: 42px;
    padding: 4px 6px;
    resize: vertical;
    border: 1px solid rgb(255 255 255 / 24%);
    border-radius: 3px;
    color: #f4f8fa;
    background: rgb(255 255 255 / 8%);
    font: inherit;
}

.pointer-example__panel input[type='color'] {
    width: 92px;
    height: 25px;
    padding: 1px;
    border: 1px solid rgb(255 255 255 / 24%);
    border-radius: 3px;
    background: transparent;
}

.pointer-example__panel .pointer-example__check {
    display: flex;
    grid-template-columns: none;
    gap: 6px;
    color: #c5d4da;
}

.pointer-example__actions {
    display: flex;
    gap: 8px;
    margin-top: 2px;
}

.pointer-example__actions button {
    flex: 1;
    min-height: 28px;
    border: 1px solid rgb(255 255 255 / 26%);
    border-radius: 3px;
    color: #f4f8fa;
    background: #b65d32;
    cursor: pointer;
}

.pointer-example__actions button + button {
    background: rgb(255 255 255 / 8%);
}

@media (max-width: 640px) {
    .pointer-example__panel {
        top: auto;
        right: 10px;
        bottom: 10px;
        left: 10px;
        width: auto;
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .pointer-example__panel > strong,
    .pointer-example__panel .pointer-example__check,
    .pointer-example__actions {
        grid-column: 1 / -1;
    }
}
</style>
