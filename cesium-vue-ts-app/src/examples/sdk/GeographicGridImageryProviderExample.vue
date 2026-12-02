<script setup lang="ts">
import {
    GeographicGridImageryProvider,
    WmcsViewer,
    type GeographicGridDisplayLevel,
    type GeographicGridLevelInfo
} from '@wmcs/cesium';
import { Color, ImageryLayer, Rectangle } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const gridInfo = ref<GeographicGridLevelInfo | null>(null);

let map: WmcsViewer | undefined;
let provider: GeographicGridImageryProvider | undefined;
let gridLayer: ImageryLayer | undefined;
let currentLevel: GeographicGridDisplayLevel = 4;
let removeMoveListener: (() => void) | undefined;

/**
 * 按相机高度选择当前九级级别（目标屏幕线间距 ~24px）：
 * 高度 h 时可视地面宽 ≈ 2h·tan(fov/2) = 1.15h，
 * 屏幕线间距 px = step米 / (1.15h) × canvas高(700) = step × 609 / h。
 * 令 px ≥ 24 得 h ≤ step × 25.4：
 *   9 级 1/8″(3.86m)→98m；8 级 1″(30.9m)→785m；7 级 5″(154m)→3.9km；
 *   6 级 15″(309m)→7.9km；5 级 30″(617m)→15.7km；4 级 1′(1850m)→47km；
 *   3 级 5′(9.26km)→235km；2 级 15′(27.8km)→706km；
 *   1 级 30′(55.6km)→1410km；0 级 6°(667km)→2000km 以上。
 */
const LEVEL_HEIGHT_LIMITS: ReadonlyArray<
    readonly [GeographicGridDisplayLevel, number]
> = [
    [9, 98],
    [8, 785],
    [7, 3_910],
    [6, 7_850],
    [5, 15_700],
    [4, 47_000],
    [3, 235_000],
    [2, 1_000_000],
    [1, 2_000_000],
    [0, Number.POSITIVE_INFINITY]
];

function levelForHeight(heightMeters: number): GeographicGridDisplayLevel {
    for (const [level, maxHeight] of LEVEL_HEIGHT_LIMITS) {
        if (heightMeters <= maxHeight) return level;
    }
    return 0;
}

/**
 * 按相机高度计算固定瓦片层级：目标屏幕瓦片约 256px（与 Cesium LOD
 * 目标一致）——瓦片不被过度放大，接缝处几何缝隙不会放大到可见，
 * 全屏视域内瓦片同一层级（相邻瓦片线宽/字号/颜色完全一致、无缝）。
 * 可视地面宽 ≈ 1.155h，1°≈111km。
 */
function fixedTileLevelForHeight(heightMeters: number): number {
    const visibleDegrees = (1.155 * heightMeters) / 111_000;
    const level = Math.floor(
        Math.log2(360 / ((visibleDegrees * 256) / 857)),
    );
    return Math.max(0, Math.min(level, 22));
}

function applyGridLevel(
    level: GeographicGridDisplayLevel,
    heightMeters: number,
): void {
    if (!map || !provider) return;
    // 固定瓦片层级：全屏同一层级，相邻瓦片视觉完全一致。
    const tileLevel = fixedTileLevelForHeight(heightMeters);
    if (
        level === currentLevel &&
        provider.maximumLevel === tileLevel &&
        provider.minimumLevel === Math.max(0, tileLevel - 1)
    ) {
        return;
    }
    currentLevel = level;
    provider.setGridLevel(level);
    // 最大瓦片层级上限：视域内瓦片全部该层级（视觉一致），
    // 视域外 LOD 自然变粗（瓦片少、渲染轻）。
    provider.setMaximumTileLevel(tileLevel);
    // 已加载的瓦片纹理不会自动刷新：重建影像层按新级别重新请求瓦片。
    if (gridLayer) {
        map.viewer.imageryLayers.remove(gridLayer, true);
    }
    gridLayer = new ImageryLayer(provider);
    map.viewer.imageryLayers.add(gridLayer);
}

onMounted(() => {
    if (!mapElement.value) return;

    // 不加载保障底图（内网 WMTS 400 失败会反复重试拖慢渲染），
    // 只展示九级网格层；深色地球底色衬托网格线。
    map = new WmcsViewer(mapElement.value, { navigation: true });
    map.viewer.scene.globe.baseColor = Color.fromCssColorString('#0d1b22');

    provider = new GeographicGridImageryProvider({
        color: 'rgba(255, 255, 255, 0.85)',
        canvasSize: 384, // 纹理内存比 512 降 40%，线仍清晰
        drawBorder: false, // 瓦片边框与九级线不重合，开启会交织成乱网
        labelColor: 'rgba(240, 248, 250, 0.95)',
        labelFontSize: 12
    });
    gridLayer = new ImageryLayer(provider);
    map.viewer.imageryLayers.add(gridLayer);

    map.viewer.camera.setView({
        destination: Rectangle.fromDegrees(95, 18, 128, 48)
    });

    // 相机停止移动后按高度切换当前级别（0~9）与固定瓦片层级。
    const onMoveEnd = (): void => {
        const height = map!.viewer.camera.positionCartographic.height;
        applyGridLevel(levelForHeight(height), height);
        gridInfo.value = provider!.activeGridLevelInfo;
    };
    map.viewer.camera.moveEnd.addEventListener(onMoveEnd);
    removeMoveListener = () =>
        map!.viewer.camera.moveEnd.removeEventListener(onMoveEnd);

    // 调试用：暴露实例。
    (window as { __wmcsGridImageryProvider?: GeographicGridImageryProvider })
        .__wmcsGridImageryProvider = provider;
    (window as { __wmcsMapViewer?: unknown }).__wmcsMapViewer = map.viewer;
});

onBeforeUnmount(() => {
    removeMoveListener?.();
    removeMoveListener = undefined;
    gridLayer = undefined;
    provider = undefined;
    map?.destroy();
    map = undefined;
    delete (window as { __wmcsGridImageryProvider?: GeographicGridImageryProvider })
        .__wmcsGridImageryProvider;
    delete (window as { __wmcsMapViewer?: unknown }).__wmcsMapViewer;
});
</script>

<template>
    <div class="grid-imagery-example">
        <div ref="mapElement" class="grid-imagery-example__map" />
    </div>
</template>

<style scoped>
.grid-imagery-example {
    position: relative;
    width: 100%;
    height: 100%;
}

.grid-imagery-example__map {
    width: 100%;
    height: 100%;
}

.grid-imagery-example__meta {
    color: #9fb8c6;
}
</style>
