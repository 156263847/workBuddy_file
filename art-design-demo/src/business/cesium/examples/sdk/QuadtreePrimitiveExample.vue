<script setup lang="ts">
import { QuadtreePrimitive, WmcsViewer } from '@wmcs/cesium';
import { Color, Rectangle } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

function colorForLevel(level: number): Color {
    return LEVEL_COLORS[Math.min(level, LEVEL_COLORS.length - 1)]!;
}

/** 不同层级瓦片的边框颜色，直观展示 LOD 细分效果。 */
const LEVEL_COLORS = [
    Color.fromCssColorString('#ff5252'),
    Color.fromCssColorString('#ff8f00'),
    Color.fromCssColorString('#ffd600'),
    Color.fromCssColorString('#7cb342'),
    Color.fromCssColorString('#29b6f6'),
    Color.fromCssColorString('#7e57c2')
];

const mapElement = ref<HTMLElement>();
const stats = ref({ visited: 0, rendered: 0, maxDepth: 0, waiting: 0 });

let map: WmcsViewer | undefined;
let quadtree: QuadtreePrimitive | undefined;

onMounted(() => {
    if (!mapElement.value) return;
    map = new WmcsViewer(mapElement.value, { navigation: true });

    quadtree = new QuadtreePrimitive({
        scene: map.viewer.scene,
        maximumScreenSpaceError: 24,
        // 模拟异步瓦片数据加载：300ms 后标记可渲染，
        // 期间调度器会先渲染祖先瓦片「凑合」，直观展示 LOD 接替过程。
        loadTile: (tile) => {
            window.setTimeout(() => tile.markRenderable(), 300);
        },
        onTileSelected: (tiles) => {
            // 每帧整批重建瓦片边框实体（避免渲染循环内逐个增删引发索引异常）。
            map!.viewer.entities.removeAll();
            for (const tile of tiles) {
                map!.viewer.entities.add({
                    rectangle: {
                        coordinates: Rectangle.fromRadians(tile.bounds.west, tile.bounds.south, tile.bounds.east, tile.bounds.north),
                        fill: false,
                        outline: true,
                        outlineColor: colorForLevel(tile.level).withAlpha(tile.renderable ? 0.9 : 0.4),
                        outlineWidth: 1.5
                    }
                });
            }
            stats.value = {
                visited: quadtree!.stats.tilesVisited,
                rendered: quadtree!.stats.tilesRendered,
                maxDepth: quadtree!.stats.maxDepthVisited,
                waiting: quadtree!.stats.tilesWaitingForChildren
            };
        }
    });

    // 初始视角：中国区域，相机较近让根瓦片 SSE 不足、从根层逐步细分。
    map.viewer.camera.setView({
        destination: Rectangle.fromDegrees(95, 18, 128, 48)
    });

    // 调试用：暴露实例供控制台验证调度行为。
    (window as { __wmcsQuadtree?: QuadtreePrimitive }).__wmcsQuadtree = quadtree;
    (window as { __wmcsMapViewer?: unknown }).__wmcsMapViewer = map.viewer;
    (window as { __wmcsZoomChina?: () => void }).__wmcsZoomChina = () => {
        map?.viewer.camera.setView({
            destination: Rectangle.fromDegrees(103, 28, 112, 36)
        });
    };
});

onBeforeUnmount(() => {
    quadtree?.destroy();
    quadtree = undefined;
    map?.destroy();
    map = undefined;
    delete (window as { __wmcsQuadtree?: QuadtreePrimitive }).__wmcsQuadtree;
    delete (window as { __wmcsMapViewer?: unknown }).__wmcsMapViewer;
    delete (window as { __wmcsZoomChina?: () => void }).__wmcsZoomChina;
});
</script>

<template>
    <div class="quadtree-example">
        <div class="quadtree-example__stats" aria-live="polite">
            <span>访问 {{ stats.visited }}</span>
            <span>渲染 {{ stats.rendered }}</span>
            <span>最大层级 {{ stats.maxDepth }}</span>
            <span>等待子级 {{ stats.waiting }}</span>
        </div>
        <div ref="mapElement" class="quadtree-example__map" />
    </div>
</template>

<style scoped>
.quadtree-example {
    position: relative;
    width: 100%;
    height: 100%;
}

.quadtree-example__map {
    width: 100%;
    height: 100%;
}

.quadtree-example__stats {
    position: absolute;
    z-index: 5;
    top: 12px;
    right: 12px;
    display: flex;
    gap: 12px;
    padding: 8px 12px;
    border-radius: 6px;
    background: rgb(16 24 22 / 78%);
    box-shadow: 0 4px 14px rgb(0 0 0 / 28%);
    color: #d9e5e1;
    font-family: Consolas, monospace;
    font-size: 11px;
    backdrop-filter: blur(6px);
}
</style>
