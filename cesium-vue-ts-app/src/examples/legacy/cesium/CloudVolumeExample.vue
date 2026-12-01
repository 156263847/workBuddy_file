<script setup lang="ts">
import { Cartesian3, JulianDate } from 'cesium';
import { CloudVolumeLayer, WmcsViewer } from '@wmcs/cesium';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import radarSampleRaw from './cloud-volume-sample.json';
import syntheticSampleRaw from './cloud-volume-synthetic.json';

interface CloudVolumeSample {
    data: {
        values: number[];
        cols: number;
        rows: number;
        top: number;
        bot: number;
    };
}

// 本地样例未携带经纬度；沿用原 awm-earths 三维云调试时使用的贵州区域范围。
const SAMPLE_BOUNDS = {
    west: 103.65,
    south: 24.65,
    east: 109.55,
    north: 29.2
};

const mapElement = ref<HTMLElement>();
const visible = ref(true);
const radarSample = radarSampleRaw as unknown as CloudVolumeSample;
const syntheticSample = syntheticSampleRaw as unknown as CloudVolumeSample;
const sampleSource = ref<'synthetic' | 'radar'>('radar');
const activeSample = computed(() =>
    sampleSource.value === 'radar' ? radarSample : syntheticSample
);
const threshold = ref(0.15);
// 雷达样例默认：平滑 3 + 补洞；合成体积云切到 2 平滑即可。
const smoothing = ref(3);
const detail = ref(120);
const opacity = ref(1);
const lighting = ref(true);
const displayHeight = ref(20_000);
// 经纬度/高度裁剪（替代 XYZ 体盒裁剪）
const useGeoCut = ref(false);
const cutWest = ref(SAMPLE_BOUNDS.west);
const cutEast = ref(SAMPLE_BOUNDS.east);
const cutSouth = ref(SAMPLE_BOUNDS.south);
const cutNorth = ref(SAMPLE_BOUNDS.north);
const cutHMinKm = ref(0);
const cutHMaxKm = ref(20);
const loading = ref(false);
const status = ref('等待加载云量数据');
const fps = ref(0);
let fpsFrames = 0;
let fpsLast = 0;
// 只在 Cesium 真正渲染一帧后计数（requestRenderMode 下静止时不刷帧）
const fpsOnRender = (): void => {
    const now = performance.now();
    if (!fpsLast) fpsLast = now;
    fpsFrames += 1;
    if (now - fpsLast >= 500) {
        fps.value = Math.round((fpsFrames * 1000) / (now - fpsLast));
        fpsFrames = 0;
        fpsLast = now;
    }
};

let map: WmcsViewer | undefined;
let layer: CloudVolumeLayer | undefined;

onMounted(() => {
    if (!mapElement.value) return;
    map = new WmcsViewer(mapElement.value, {
        navigation: true,
        earthColor: { enabled: true, color: '#132d3a' }
    });
    map.viewer.scene.requestRenderMode = true;
    map.viewer.scene.postRender.addEventListener(fpsOnRender);
    // 演示用：仿真时钟固定到区域当地正午（106°E≈UTC+8 的 12:30），
    // 让云体被阳光直射，白亮且顶底有明暗层次。
    map.viewer.clock.currentTime = JulianDate.fromIso8601('2026-09-07T04:30:00Z');
    layer = map.createCloudVolumeLayer({
        altitude: 0,
        height: displayHeight.value,
        threshold: threshold.value,
        detail: detail.value,
        opacity: opacity.value
    });
    void loadSample();
});

onBeforeUnmount(() => {
    map?.viewer.scene.postRender.removeEventListener(fpsOnRender);
    layer = undefined;
    map?.destroy();
    map = undefined;
});

/** 按数据源取景：雷达整区俯瞰可见；合成云较碎，切到贴近云层的平视取景看体积。 */
function frameCloud(smooth = true, mode: 'auto' | 'wide' | 'close' = 'auto'): void {
    if (!map) return;
    const centerLon = (SAMPLE_BOUNDS.west + SAMPLE_BOUNDS.east) / 2;
    const centerLat = (SAMPLE_BOUNDS.south + SAMPLE_BOUNDS.north) / 2;
    const useClose = mode === 'close' || (mode === 'auto' && sampleSource.value === 'synthetic');
    // 贴近云层的平视机位：从区域中心西侧、云体高度偏上向东平视，云海铺满画面
    const destination = Cartesian3.fromDegrees(
        centerLon - (useClose ? 0.12 : 0.9),
        centerLat,
        useClose ? 24_000 : 130_000
    );
    const orientation = {
        heading: useClose ? 1.55 : 0.8,
        pitch: useClose ? -0.1 : -0.55,
        roll: 0
    };
    if (smooth) {
        map.viewer.camera.flyTo({ destination, orientation, duration: 1.8 });
    } else {
        map.viewer.camera.setView({ destination, orientation });
    }
}

async function loadSample(): Promise<void> {
    if (!layer || loading.value) return;
    loading.value = true;
    status.value = '正在加载云量数据…';
    try {
        const { values, cols, rows, top, bot } = activeSample.value.data;
        layer.load({
            values,
            width: cols,
            height: rows,
            depth: 39,
            bounds: SAMPLE_BOUNDS,
            noDataValue: -1,
            domain: [0, 100],
            smoothing: smoothing.value,
            fillGaps: true
        });
        frameCloud();
        status.value = `已加载 ${cols}×${rows}×39 云量体 · 高度 ${Math.round(bot)}~${Math.round(top)}m`;
    } catch (error) {
        status.value = error instanceof Error ? error.message : '云量数据加载失败';
    } finally {
        loading.value = false;
    }
}

/** 切换数据源时同步合理默认阈值/平滑值，再重新加载。 */
function onSourceChange(): void {
    const radar = sampleSource.value === 'radar';
    threshold.value = 0.15;
    smoothing.value = radar ? 3 : 3;
    layer?.setThreshold(threshold.value);
    void loadSample();
}

/** 应用（或关闭）经纬度/高度裁剪。 */
function applyGeoCut(): void {
    if (!layer) return;
    if (useGeoCut.value) {
        layer.setGeoCut({
            west: cutWest.value,
            east: cutEast.value,
            south: cutSouth.value,
            north: cutNorth.value,
            heightMin: cutHMinKm.value * 1000,
            heightMax: cutHMaxKm.value * 1000
        });
    } else {
        layer.setGeoCut(null);
    }
}

/** 一键恢复为验证过的最佳参数（盒高 20km、阈值 0.15、细节 120、平滑 3、无裁剪），并重新加载。 */
function resetDefaults(): void {
    threshold.value = 0.15;
    detail.value = 120;
    opacity.value = 1;
    lighting.value = true;
    // 合成云默认 2 平滑；雷达样例默认 3 平滑
    smoothing.value = sampleSource.value === 'radar' ? 3 : 2;
    displayHeight.value = 20_000;
    useGeoCut.value = false;
    cutWest.value = SAMPLE_BOUNDS.west;
    cutEast.value = SAMPLE_BOUNDS.east;
    cutSouth.value = SAMPLE_BOUNDS.south;
    cutNorth.value = SAMPLE_BOUNDS.north;
    cutHMinKm.value = 0;
    cutHMaxKm.value = 20;
    visible.value = true;
    if (!layer) return;
    layer.setThreshold(threshold.value);
    layer.setDetail(detail.value);
    layer.setOpacity(opacity.value);
    layer.setLighting(lighting.value);
    layer.setHeight(displayHeight.value);
    layer.setGeoCut(null);
    layer.setVisible(visible.value);
    void loadSample();
}
</script>

<template>
    <div class="cloud-volume-example">
        <div ref="mapElement" class="cloud-volume-example__map" />

        <div class="cloud-volume-toolbar" aria-label="三维云体控制">
            <div class="cloud-volume-fps" aria-live="off">渲染帧率 <b>{{ fps }}</b> FPS</div>
            <label class="cloud-volume-control cloud-volume-control--select">
                <span>数据源</span>
                <select v-model="sampleSource" class="cloud-volume-select" aria-label="云体数据源"
                    @change="onSourceChange">
                    <option value="synthetic">合成体积云</option>
                    <option value="radar">雷达云量样例</option>
                </select>
            </label>

            <label class="cloud-volume-control">
                <span>阈值 {{ threshold.toFixed(2) }}</span>
                <input v-model.number="threshold" type="range" min="0" max="1" step="0.01"
                    @change="layer?.setThreshold(threshold)">
            </label>

            <label class="cloud-volume-control">
                <span>细节 {{ detail }}</span>
                <input v-model.number="detail" type="range" min="20" max="400" step="10"
                    @change="layer?.setDetail(detail)">
            </label>

            <label class="cloud-volume-control">
                <span>透明度 {{ opacity.toFixed(2) }}</span>
                <input v-model.number="opacity" type="range" min="0" max="1" step="0.05"
                    @change="layer?.setOpacity(opacity)">
            </label>

            <label class="cloud-volume-control cloud-volume-control--toggle">
                <span>光照</span>
                <input v-model="lighting" type="checkbox" role="switch" aria-label="太阳光照"
                    @change="layer?.setLighting(lighting)">
            </label>

            <label class="cloud-volume-control">
                <span>平滑 {{ smoothing }}</span>
                <input v-model.number="smoothing" type="range" min="0" max="4" step="1"
                    title="数据平滑：0~4，越大越顺滑（细节越少），改后自动重载" @change="loadSample">
            </label>

            <label class="cloud-volume-control">
                <span>盒高 {{ (displayHeight / 1000).toFixed(1) }}km</span>
                <input v-model.number="displayHeight" type="range" min="1000" max="300000" step="1000"
                    @change="layer?.setHeight(displayHeight)">
                <span class="cloud-volume-hint">数据高度约 1~19km</span>
            </label>

            <label class="cloud-volume-control cloud-volume-control--toggle">
                <span>经纬度/高度裁剪</span>
                <input v-model="useGeoCut" type="checkbox" role="switch" aria-label="经纬度高度裁剪"
                    @change="applyGeoCut">
            </label>

            <template v-if="useGeoCut">
                <label class="cloud-volume-control">
                    <span>西经 {{ cutWest.toFixed(2) }}</span>
                    <input v-model.number="cutWest" type="range" min="102" max="110" step="0.01"
                        @input="applyGeoCut">
                </label>
                <label class="cloud-volume-control">
                    <span>东经 {{ cutEast.toFixed(2) }}</span>
                    <input v-model.number="cutEast" type="range" min="102" max="110" step="0.01"
                        @input="applyGeoCut">
                </label>
                <label class="cloud-volume-control">
                    <span>南纬 {{ cutSouth.toFixed(2) }}</span>
                    <input v-model.number="cutSouth" type="range" min="23" max="30.5" step="0.01"
                        @input="applyGeoCut">
                </label>
                <label class="cloud-volume-control">
                    <span>北纬 {{ cutNorth.toFixed(2) }}</span>
                    <input v-model.number="cutNorth" type="range" min="23" max="30.5" step="0.01"
                        @input="applyGeoCut">
                </label>
                <label class="cloud-volume-control">
                    <span>高度下限 {{ cutHMinKm.toFixed(1) }}km</span>
                    <input v-model.number="cutHMinKm" type="range" min="0" max="20" step="0.1"
                        @input="applyGeoCut">
                </label>
                <label class="cloud-volume-control">
                    <span>高度上限 {{ cutHMaxKm.toFixed(1) }}km</span>
                    <input v-model.number="cutHMaxKm" type="range" min="0" max="20" step="0.1"
                        @input="applyGeoCut">
                </label>
                <div class="cloud-volume-hint">只显示该经纬度/高度窗口内的云</div>
            </template>

            <label class="cloud-volume-control cloud-volume-control--toggle">
                <span>显示</span>
                <input v-model="visible" type="checkbox" role="switch" aria-label="显示云体"
                    @change="layer?.setVisible(visible)">
            </label>

            <div class="cloud-volume-actions">
                <button type="button" @click="resetDefaults">恢复默认</button>
                <button type="button" :disabled="loading" @click="loadSample">重新加载</button>
                <button type="button" @click="frameCloud()">定位</button>
            </div>
        </div>

        <output class="cloud-volume-status" aria-live="polite">{{ status }}</output>
    </div>
</template>

<style scoped>
.cloud-volume-example,
.cloud-volume-example__map {
    width: 100%;
}

.cloud-volume-example {
    position: relative;
    height: 100%;
    overflow: hidden;
    background: #0d2028;
}

.cloud-volume-example__map {
    height: 100%;
}

.cloud-volume-toolbar {
    position: absolute;
    left: 12px;
    top: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 220px;
    padding: 12px;
    border-radius: 8px;
    background: rgba(12, 19, 24, 0.82);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
    color: #d7e6ef;
    font-size: 12px;
}

.cloud-volume-fps {
    margin-bottom: 2px;
    color: #7fd4ff;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.3px;
}

.cloud-volume-fps b {
    color: #e8f6ff;
    font-variant-numeric: tabular-nums;
}

.cloud-volume-control {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
}

.cloud-volume-control>span {
    color: #9fb8c6;
}

.cloud-volume-control input[type='range'] {
    width: 130px;
    accent-color: #7fd4ff;
}

.cloud-volume-control--select .cloud-volume-select {
    width: 118px;
    background: rgba(13, 32, 40, 0.9);
    border: 1px solid rgba(127, 212, 255, 0.35);
    border-radius: 4px;
    color: #d7e6ef;
    font-size: 12px;
    padding: 2px 4px;
}

.cloud-volume-control--toggle {
    justify-content: flex-start;
}

.cloud-volume-control--toggle input {
    accent-color: #7fd4ff;
}

.cloud-volume-actions {
    display: flex;
    gap: 8px;
    margin-top: 4px;
}

.cloud-volume-actions button {
    flex: 1;
    padding: 5px 10px;
    border: 1px solid #2d5567;
    border-radius: 5px;
    background: #1b3a49;
    color: #d7e6ef;
    font: inherit;
    cursor: pointer;
}

.cloud-volume-actions button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
}

.cloud-volume-status {
    position: absolute;
    right: 12px;
    bottom: 12px;
    max-width: 52%;
    padding: 6px 10px;
    border-radius: 6px;
    background: rgba(12, 19, 24, 0.72);
    color: #cfe3ee;
    font-size: 12px;
}
</style>
