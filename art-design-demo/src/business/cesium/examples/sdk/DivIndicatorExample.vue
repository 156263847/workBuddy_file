<script setup lang="ts">
import { WmcsDivIndicator, WmcsViewer, type DivIndicatorState } from '@wmcs/cesium';
import { Cartesian3, Color } from 'cesium';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const visible = ref(true);
const lastAction = ref('拖动信息牌，观察虚线连接点自动变化');
const firstState = ref<DivIndicatorState>();
let map: WmcsViewer | undefined;
let adaptive: WmcsDivIndicator | undefined;
let fixed: WmcsDivIndicator | undefined;

const adaptiveOffset = { x: -170, y: -90 };
const fixedOffset = { x: 145, y: 24 };

const adaptiveOffsetText = computed(() => {
    const offset = firstState.value?.offset ?? adaptiveOffset;
    return `${Math.round(offset.x)}, ${Math.round(offset.y)}`;
});

function handleChange(state: DivIndicatorState): void {
    if (state.id === adaptive?.id) firstState.value = state;
}

function handleClick(state: DivIndicatorState): void {
    lastAction.value = `点击了「${state.text}」`;
}

function resetLabels(): void {
    adaptive?.setOffset(adaptiveOffset);
    fixed?.setOffset(fixedOffset);
    lastAction.value = '已恢复两个信息牌的初始位置';
}

function toggleVisible(): void {
    visible.value = !visible.value;
    adaptive?.setShow(visible.value);
    fixed?.setShow(visible.value);
}

onMounted(() => {
    if (!mapElement.value) return;
    map = new WmcsViewer(mapElement.value, { navigation: true });
    map.viewer.scene.globe.baseColor = Color.fromCssColorString('#214b5c');
    map.viewer.camera.setView({ destination: Cartesian3.fromDegrees(116.25, 30.9, 420000) });

    adaptive = new WmcsDivIndicator(map.viewer, {
        id: 'adaptive-indicator',
        position: { longitude: 116.115794, latitude: 30.973847, height: 1455.6 },
        text: '连线位置会随拖拽自适应最近顶点',
        offset: adaptiveOffset,
        anchorColor: '#176dff',
        lineColor: '#ffffff',
        labelBackgroundColor: 'rgba(4, 139, 190, .95)',
        labelBorderColor: '#2ae3e6',
        onChange: handleChange,
        onClick: handleClick,
        onDragStart: () => { lastAction.value = '正在拖动自适应信息牌'; },
        onDragEnd: () => { lastAction.value = '已完成拖动'; }
    });
    fixed = new WmcsDivIndicator(map.viewer, {
        id: 'fixed-indicator',
        position: { longitude: 116.377794, latitude: 30.845679, height: 407.1 },
        text: '连线位置固定在左下角',
        offset: fixedOffset,
        autoConnector: false,
        connectorAnchor: { horizontal: 'left', vertical: 'bottom' },
        anchorColor: '#176dff',
        lineColor: '#ffffff',
        labelBackgroundColor: 'rgba(4, 139, 190, .95)',
        labelBorderColor: '#2ae3e6',
        onClick: handleClick
    });
    firstState.value = adaptive.getState();
});

onBeforeUnmount(() => {
    adaptive?.destroy();
    fixed?.destroy();
    map?.destroy();
    adaptive = undefined;
    fixed = undefined;
    map = undefined;
});
</script>

<template>
    <div class="div-indicator-example">
        <div ref="mapElement" class="div-indicator-example__map" />
        <div class="div-indicator-example__panel">
            <strong>交互演示</strong>
            <p>蓝色圆点是地理锚点，信息牌可在屏幕平面拖动。</p>
            <button type="button" @click="toggleVisible">{{ visible ? '隐藏标牌' : '显示标牌' }}</button>
            <button type="button" @click="resetLabels">恢复初始位置</button>
        </div>
    </div>
</template>

<style scoped>
.div-indicator-example,
.div-indicator-example__map { width: 100%; height: 100%; }
.div-indicator-example { position: relative; overflow: hidden; background: #10242d; }
.div-indicator-example__panel { position: absolute; z-index: 2; display: grid; gap: 6px; padding: 11px 13px; border: 1px solid rgb(255 255 255 / 22%); border-radius: 4px; color: #eefbff; background: rgb(8 28 38 / 88%); box-shadow: 0 8px 22px rgb(0 0 0 / 25%); }
.div-indicator-example__panel strong { font-size: 13px; }
.div-indicator-example__panel { top: 14px; right: 14px; width: min(220px, calc(100% - 28px)); }
.div-indicator-example__panel p { margin: 0; color: #bad1d8; font-size: 11px; line-height: 1.45; }
.div-indicator-example__panel button { min-height: 29px; border: 1px solid rgb(80 236 240 / 60%); border-radius: 3px; color: #efffff; background: rgb(7 142 190 / 78%); cursor: pointer; font: inherit; font-size: 11px; }
.div-indicator-example__panel button:hover { background: rgb(15 175 201 / 90%); }
@media (max-width: 680px) { .div-indicator-example__panel { top: auto; right: 10px; bottom: 10px; left: 10px; width: auto; } }
</style>
