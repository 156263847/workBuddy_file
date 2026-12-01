<script setup lang="ts">
import { WmcsContextMenu, WmcsViewer, PLOT_SHAPE_LABELS, fetchHistoryPlots, saveSceneToServer, type WmcsHistoryPlotItem, type WmcsHistoryRouteGroup, type WmcsSceneData } from '@wmcs/cesium';
import { Cartesian3, Color } from 'cesium';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const mapElement = ref<HTMLElement>();
const lastAction = ref('在地球上点击右键打开菜单');
const actionLog = ref<string[]>([]);
let map: WmcsViewer | undefined;
let contextMenu: WmcsContextMenu | undefined;

// 菜单动作标签，用于展示 onMenuAction 回调。
const ACTION_LABELS: Record<string, string> = {
    'view-coordinate': '查看位置',
    'select-shape': '选择标绘图形',
    'copy-coordinate': '复制属性',
    'remove-current': '删除当前图层',
    'export-json': '导出JSON',
    'history-plot': '历史标绘',
    'history-route': '历史航线',
    'play-animation': '动画模拟',
    'clear-all': '一键清除',
    custom: '自定义项'
};

// 演示用的历史标绘（外部传入的导出标绘 JSON，点击加载展示，可多个叠加）。
const HISTORY_DEMO: WmcsSceneData = {
    version: 1,
    viewPoints: [{ longitude: 116.6, latitude: 39.4, height: 0 }],
    drawResults: [{
        type: 'polyline',
        positions: [
            { longitude: 116.2, latitude: 39.3, height: 0 },
            { longitude: 116.5, latitude: 39.2, height: 0 },
            { longitude: 116.8, latitude: 39.3, height: 0 }
        ]
    }],
    annotations: [{ type: 'plain-text', longitude: 116.55, latitude: 39.65, height: 0, text: '历史标注', lineHeight: 0 }],
    plotShapes: [{ shapeName: 'Circle', points: [{ longitude: 116.35, latitude: 39.55, height: 0 }, { longitude: 116.65, latitude: 39.55, height: 0 }] }]
};

// 演示用的历史航线分组（外部传入，航线绘制 → 历史航线 三级子菜单按组分段展示）。
// 目录结构约定：assets/planeline/{cengzhuangyun|duiliuyun|judi}/{方向}.geojson，一个目录一个分类。
const PLANELINE_GROUP_LABELS: Record<string, string> = {
    cengzhuangyun: '层状云',
    duiliuyun: '对流云',
    judi: '局地'
};
const PLANELINE_DIRECTION_LABELS: Record<string, string> = {
    xibei: '西北',
    xinan: '西南',
    zhengbei: '正北',
    zhengdong: '正东',
    zhengnna: '正南',
    zhengxi: '正西',
    pianbei: '偏北',
    piandong: '偏东',
    piannan: '偏南',
    pianxi: '偏西'
};
const planelineModules = import.meta.glob('../../assets/planeline/**/*.{geojson,json}', {
    eager: true,
    query: '?url',
    import: 'default'
});
const HISTORY_ROUTES: WmcsHistoryRouteGroup[] = (() => {
    const groups = new Map<string, WmcsHistoryRouteGroup>();
    for (const [path, data] of Object.entries(planelineModules)) {
        const match = path.match(/planeline[/\\]([^/\\]+)[/\\]([^/\\]+)\.(?:geojson|json)$/);
        if (!match) continue;
        const groupName = match[1] ?? '';
        const direction = match[2] ?? '';
        if (!groupName || !direction) continue;
        const groupLabel = PLANELINE_GROUP_LABELS[groupName] ?? groupName;
        const directionLabel = PLANELINE_DIRECTION_LABELS[direction] ?? direction;
        let group = groups.get(groupLabel);
        if (!group) {
            group = { label: groupLabel, routes: [] };
            groups.set(groupLabel, group);
        }
        group.routes.push({
            key: `${groupLabel}-${directionLabel}`,
            label: directionLabel,
            // query: '?url' 使 glob 导出为 URL 字符串；Vite 类型对 eager + import:'default' 推断为 unknown，此处断言为 string。
            data: data as string
        });
    }
    return Array.from(groups.values());
})();
// 删除当前图层的对象类型标签。
const REMOVED_LABELS: Record<string, string> = {
    point: '坐标点位',
    annotation: '图上标注',
    shape: '标绘图形',
    draw: '标绘图形',
    'history-route': '历史航线'
};

// 历史标绘列表 = 演示项 + SDK 扫描目录（/api/plot-list）追加的文件。
async function buildHistoryPlots() {
    const scanned = await fetchHistoryPlots('/api/plot-list');
    return [
        { key: 'demo-history', label: '示例历史标绘（可叠加）', json: HISTORY_DEMO },
        ...scanned
    ];
}

// 初始历史标绘（演示项 + 服务端已有文件），挂载时一次性获取。
let basePlots: WmcsHistoryPlotItem[] = [];

// 本次会话导出 JSON 后追加的历史标绘项（参考 wmcs-bj：导出成功即携带数据对象插入菜单，
// 不依赖 /api/plot-list 扫描，也不依赖文件是否已落盘到静态目录，点击即可渲染展示）。
let exportedPlots: WmcsHistoryPlotItem[] = [];

/** 导出成功后将本次场景追加到历史标绘并刷新菜单（按 key 去重）。 */
function appendExportedPlot(filename: string, data: WmcsSceneData): void {
    const name = String(filename || '').trim().replace(/\.json$/i, '') || `标绘导出-${Date.now()}`;
    if (exportedPlots.some((p) => p.key === name)) return;
    exportedPlots = [
        ...exportedPlots,
        { key: name, label: name, json: data }
    ];
    contextMenu?.setHistoryPlots([...basePlots, ...exportedPlots]);
}

onMounted(async () => {
    if (!mapElement.value) return;

    map = new WmcsViewer(mapElement.value, { navigation: true });
    map.viewer.scene.globe.baseColor = Color.fromCssColorString('#24536b');
    map.viewer.camera.setView({
        destination: Cartesian3.fromDegrees(116.8, 39.6, 1_100_000)
    });

    // 示例常驻业务图层：「一键清除」只清除菜单标绘创建的图形，
    // 不影响这些区域多边形。
    const regions = map.createRegionLayer({ fillColor: '#e8a05c', lineColor: '#e8a05c' });
    // regions.addRegion({
    //     id: 'beijing-region',
    //     positions: [
    //         { longitude: 115.6, latitude: 39.5 },
    //         { longitude: 117.0, latitude: 39.5 },
    //         { longitude: 117.0, latitude: 40.3 },
    //         { longitude: 115.6, latitude: 40.3 }
    //     ]
    // });
    // regions.addRegion({
    //     id: 'tianjin-region',
    //     positions: [
    //         { longitude: 116.9, latitude: 38.9 },
    //         { longitude: 117.8, latitude: 38.9 },
    //         { longitude: 117.8, latitude: 39.3 },
    //         { longitude: 116.9, latitude: 39.3 }
    //     ]
    // });

    // 右键菜单：复制/删除（动态）/ 查看标绘点位 / 态势标绘（二级菜单）/
    // 一键清除（只清除菜单创建的内容并关闭标绘）。
    basePlots = await buildHistoryPlots();
    contextMenu = map.createContextMenu({
        // 本示例只用右键菜单能力，不创建可拖动标杆（SDK 默认会创建，这里显式关闭）。
        enableDraggablePointer: false,
        onViewCoordinate: (coordinate) => {
            lastAction.value = coordinate
                ? `坐标：${coordinate.longitude.toFixed(6)}°, ${coordinate.latitude.toFixed(6)}°, ${coordinate.height.toFixed(1)} m`
                : '无法获取坐标（未命中地球表面）';
        },
        onDrawEnd: (shape) => {
            lastAction.value = `${PLOT_SHAPE_LABELS[shape]} 绘制完成，可继续右键标绘更多图形`;
        },
        historyPlots: basePlots,
        historyRoutes: HISTORY_ROUTES,
        // 导出 JSON：保存到 playground 目录；并参考 wmcs-bj 把本次场景立即追加进
        // 历史标绘（携带数据对象，点击即渲染，无需刷新扫描列表/等文件落盘）。
        onExport: async (data) => {
            try {
                const filename = await saveSceneToServer('/api/save-plot', data);
                lastAction.value = `已导出 JSON 到 playground：${filename}`;
                appendExportedPlot(filename, data);
            } catch {
                lastAction.value = '导出 JSON 到 playground 失败';
            }
        },
        onMenuAction: (event) => {
            const label = ACTION_LABELS[event.type] ?? event.type;
            const detail = event.type === 'select-shape'
                ? `：${PLOT_SHAPE_LABELS[event.shape ?? 'FineArrow']}`
                : event.type === 'remove-current'
                    ? `：${REMOVED_LABELS[event.removed ?? ''] ?? '标绘图形'}`
                    : event.type === 'history-plot'
                        ? `：${event.historyKey ?? ''}`
                        : event.type === 'history-route'
                            ? `：${event.historyRouteGroup ?? ''} · ${event.historyRouteKey ?? ''}`
                            : event.type === 'custom'
                                ? `：${event.key ?? ''}`
                                : '';
            actionLog.value = [`${label}${detail}`, ...actionLog.value].slice(0, 4);
        }
    });
});

onBeforeUnmount(() => {
    contextMenu = undefined;
    map?.destroy();
    map = undefined;
});
</script>

<template>
    <div class="context-menu-example">
        <div ref="mapElement" class="context-menu-example__map" />
    </div>
</template>

<style scoped>
.context-menu-example,
.context-menu-example__map {
    width: 100%;
}

.context-menu-example {
    position: relative;
    height: 100%;
    overflow: hidden;
    background: #101820;
}

.context-menu-example__map {
    height: 100%;
}
</style>
