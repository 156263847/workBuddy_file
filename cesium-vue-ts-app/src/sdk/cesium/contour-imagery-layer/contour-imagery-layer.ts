/**
 * 等值面影像瓦片图层（ImageryProvider + Canvas 烘焙）
 *
 * 与 WindBarbImageryLayer 同一套思路：把标量场（温度 / 气压 / 风速 / 降水……）
 * 画成等值面填充 + 等值线，烘焙进影像瓦片，交给 Cesium 影像金字塔：
 * - 真正贴地（含地形），不是「立」在球面上的符号；
 * - 缩放自动换级，导航期间零主线程重建；
 * - 层内等值线随缩放像图片一样放大，切级恢复标准粗细。
 *
 * 叠加层级：影像是地球表面纹理，会被 GroundPrimitive 贴地矢量与有高度的模型
 * 遮挡（物理正确）。需要压低贴地矢量的场景请改用 GroundPrimitive 瓦片方案。
 */

import { ImageryLayer, type Viewer } from 'cesium';
import {
    ContourImageryProvider,
    type ContourImageryProviderOptions
} from './contour-imagery-provider';
import type {
    ContourColorStop,
    ContourImageryLayerMetadata,
    ContourImageryLayerOptions,
    ContourRenderMode,
    ScalarFieldGrid
} from './types';

const DEFAULT_LEVEL_COUNT = 10;
const DEFAULT_TILE_SIZE = 512;

export class ContourImageryLayer {
    private readonly viewer: Viewer;
    private readonly state: {
        data?: ScalarFieldGrid;
        levels?: number[];
        interval?: number;
        levelCount: number;
        mode: ContourRenderMode;
        smoothFill: boolean;
        fillOpacity: number;
        lineColor: string;
        lineWidth: number;
        showLabels: boolean;
        unit: string;
        colorStops?: ContourColorStop[];
        opacity: number;
        visible: boolean;
        tileSize: number;
        maximumLevel?: number;
        minimumLevel?: number;
        cellDivisions: number;
    };
    private provider?: ContourImageryProvider;
    private layer?: ImageryLayer;
    private destroyed = false;

    constructor(viewer: Viewer, options: ContourImageryLayerOptions = {}) {
        this.viewer = viewer;
        this.state = {
            data: options.data,
            levels: options.levels,
            interval: options.interval,
            levelCount: Math.round(options.levelCount ?? DEFAULT_LEVEL_COUNT),
            mode: options.mode ?? 'both',
            smoothFill: options.smoothFill ?? false,
            fillOpacity: Math.min(1, Math.max(0, options.fillOpacity ?? 0.85)),
            lineColor: options.lineColor ?? '#ffffff',
            lineWidth: Math.max(0.5, options.lineWidth ?? 1),
            showLabels: options.showLabels ?? false,
            unit: options.unit ?? '',
            colorStops: options.colorStops,
            opacity: Math.min(1, Math.max(0, options.opacity ?? 1)),
            visible: options.visible ?? true,
            tileSize: Math.max(128, options.tileSize ?? DEFAULT_TILE_SIZE),
            maximumLevel: options.maximumLevel,
            minimumLevel: options.minimumLevel,
            cellDivisions: Math.max(16, Math.min(160, Math.round(options.cellDivisions ?? 64)))
        };
        this.rebuild();
    }

    /** 当前 Provider（调试 / 图例 / 高级用法） */
    get imageryProvider(): ContourImageryProvider | undefined {
        return this.provider;
    }

    /** 底层 ImageryLayer */
    get imageryLayer(): ImageryLayer | undefined {
        return this.layer;
    }

    /** 更新标量场数据 */
    setData(data: ScalarFieldGrid | undefined): void {
        if (this.destroyed) return;
        this.state.data = data;
        this.rebuild();
    }

    /** 显式等值列表（升序）；传 undefined 回到 interval / levelCount 自动分级 */
    setLevels(levels: number[] | undefined): void {
        if (this.destroyed) return;
        this.state.levels = levels;
        this.rebuild();
    }

    /** 等值间隔（标量单位）；传 undefined 回到自动分级 */
    setInterval(interval: number | undefined): void {
        if (this.destroyed) return;
        this.state.interval = interval;
        if (interval !== undefined) this.state.levels = undefined;
        this.rebuild();
    }

    /** 自动分级级数 */
    setLevelCount(count: number): void {
        if (this.destroyed) return;
        const next = Math.max(2, Math.min(40, Math.round(count)));
        if (next === this.state.levelCount) return;
        this.state.levelCount = next;
        this.state.levels = undefined;
        this.state.interval = undefined;
        this.rebuild();
    }

    /** 渲染模式：填充 / 仅等值线 / 两者 */
    setMode(mode: ContourRenderMode): void {
        if (this.destroyed) return;
        if (mode === this.state.mode) return;
        this.state.mode = mode;
        this.rebuild();
    }

    /** 填充风格：true 连续渐变，false 分级色带 */
    setSmoothFill(smooth: boolean): void {
        if (this.destroyed) return;
        if (smooth === this.state.smoothFill) return;
        this.state.smoothFill = smooth;
        this.rebuild();
    }

    /** 填充不透明度 */
    setFillOpacity(opacity: number): void {
        if (this.destroyed) return;
        const next = Math.min(1, Math.max(0, opacity));
        if (next === this.state.fillOpacity) return;
        this.state.fillOpacity = next;
        this.rebuild();
    }

    /** 等值线颜色 */
    setLineColor(color: string): void {
        if (this.destroyed) return;
        if (color === this.state.lineColor) return;
        this.state.lineColor = color;
        this.rebuild();
    }

    /** 等值线宽（屏幕像素） */
    setLineWidth(width: number): void {
        if (this.destroyed) return;
        const next = Math.max(0.5, width);
        if (next === this.state.lineWidth) return;
        this.state.lineWidth = next;
        this.rebuild();
    }

    /** 是否沿线标注数值 */
    setShowLabels(show: boolean): void {
        if (this.destroyed) return;
        if (show === this.state.showLabels) return;
        this.state.showLabels = show;
        this.rebuild();
    }

    /** 自定义色带 */
    setColorStops(stops: ContourColorStop[] | undefined): void {
        if (this.destroyed) return;
        this.state.colorStops = stops;
        this.rebuild();
    }

    /** 图层不透明度（只改混合，不重建瓦片） */
    setOpacity(opacity: number): void {
        if (this.destroyed) return;
        this.state.opacity = Math.min(1, Math.max(0, opacity));
        if (this.layer) this.layer.alpha = this.state.opacity;
    }

    /** 显示 / 隐藏（保留瓦片缓存） */
    setVisible(visible: boolean): void {
        if (this.destroyed) return;
        this.state.visible = visible;
        if (this.layer) this.layer.show = visible;
    }

    /** 清空缓存并重建（强制重绘） */
    refresh(): void {
        if (this.destroyed) return;
        this.rebuild();
    }

    /** 元数据（状态栏使用） */
    get metadata(): ContourImageryLayerMetadata | undefined {
        if (!this.provider || !this.layer) return undefined;
        const stats = this.provider.getStats();
        return {
            ...stats,
            layerIndex: this.viewer.imageryLayers.indexOf(this.layer),
            lastLevel: this.provider.lastLevel
        };
    }

    /** 图例色带（分级填充的真实颜色） */
    getLegendBands(): Array<{ from: number; to: number; color: string }> {
        return this.provider?.getLegendBands() ?? [];
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.removeLayer();
        this.provider = undefined;
    }

    // ------------------------------------------------------------------

    private rebuild(): void {
        if (this.destroyed) return;
        this.removeLayer();
        const options: ContourImageryProviderOptions = {
            data: this.state.data,
            levels: this.state.levels,
            interval: this.state.interval,
            levelCount: this.state.levelCount,
            mode: this.state.mode,
            smoothFill: this.state.smoothFill,
            fillOpacity: this.state.fillOpacity,
            lineColor: this.state.lineColor,
            lineWidth: this.state.lineWidth,
            showLabels: this.state.showLabels,
            unit: this.state.unit,
            colorStops: this.state.colorStops,
            tileSize: this.state.tileSize,
            maximumLevel: this.state.maximumLevel,
            minimumLevel: this.state.minimumLevel,
            cellDivisions: this.state.cellDivisions
        };
        this.provider = new ContourImageryProvider(options);
        const layer = new ImageryLayer(this.provider);
        layer.alpha = this.state.opacity;
        layer.show = this.state.visible;
        this.viewer.imageryLayers.add(layer);
        this.viewer.imageryLayers.raiseToTop(layer);
        this.layer = layer;
    }

    private removeLayer(): void {
        if (!this.layer) return;
        this.viewer.imageryLayers.remove(this.layer, true);
        this.layer = undefined;
    }
}
