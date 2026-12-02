/**
 * 风羽影像瓦片图层（ImageryProvider + PNG 方案）
 *
 * 把标准风羽符号烘焙进影像瓦片，交给 Cesium 影像管线：
 * - 真正贴地（含地形），不再「立」在球面上；
 * - 瓦片金字塔 LOD：缩放自动换级，导航期间零主线程重建；
 * - 与现有 WindBarbLayer（GPGPU 屏幕空间符号）并存，互不影响。
 *
 * 叠加层级说明：影像贴在地球表面纹理层，会被 GroundPrimitive 贴地矢量与
 * 有高度的模型遮挡（物理正确的遮挡）。需要压过贴地矢量时改用 GroundPrimitive
 * 瓦片方案，不在本组件范围内。
 */

import { ImageryLayer, type Viewer } from 'cesium';
import type { WindFieldGrid } from '../wind-field-layer/types';
import type { WindBarbStandard } from '../wind-barb-layer/gpgpu-wind-barb-primitive';
import {
    WindBarbImageryProvider,
    type WindBarbImageryProviderOptions
} from './wind-barb-imagery-provider';
import type {
    WindBarbColorStopOption,
    WindBarbImageryLayerMetadata,
    WindBarbImageryLayerOptions
} from './types';

const DEFAULT_SIZE = 32;
const DEFAULT_SPACING = 64;
const DEFAULT_MIN_SPEED = 0.5;
const DEFAULT_MAX_SPEED = 20;
const DEFAULT_TILE_SIZE = 512;

export class WindBarbImageryLayer {
    private readonly viewer: Viewer;
    private readonly state: {
        grid?: WindFieldGrid;
        size: number;
        spacing: number;
        minSpeed: number;
        maxSpeed: number;
        color?: string;
        colorStops?: WindBarbColorStopOption[];
        standard: WindBarbStandard;
        opacity: number;
        visible: boolean;
        tileSize: number;
        maximumLevel?: number;
        minimumLevel?: number;
    };
    private provider?: WindBarbImageryProvider;
    private layer?: ImageryLayer;
    private destroyed = false;

    constructor(viewer: Viewer, options: WindBarbImageryLayerOptions = {}) {
        this.viewer = viewer;
        this.state = {
            grid: options.data,
            size: Math.max(8, options.size ?? DEFAULT_SIZE),
            spacing: Math.max(8, options.spacing ?? DEFAULT_SPACING),
            minSpeed: Math.max(0, options.minSpeed ?? DEFAULT_MIN_SPEED),
            maxSpeed: Math.max(1e-3, options.maxSpeed ?? DEFAULT_MAX_SPEED),
            color: options.color,
            colorStops: options.colorStops,
            standard: options.windBarbStandard ?? 'cn',
            opacity: Math.min(1, Math.max(0, options.opacity ?? 1)),
            visible: options.visible ?? true,
            tileSize: Math.max(128, options.tileSize ?? DEFAULT_TILE_SIZE),
            maximumLevel: options.maximumLevel,
            minimumLevel: options.minimumLevel
        };
        this.rebuild();
    }

    /** 当前 Provider（调试 / 高级用法） */
    get imageryProvider(): WindBarbImageryProvider | undefined {
        return this.provider;
    }

    /** 底层 ImageryLayer */
    get imageryLayer(): ImageryLayer | undefined {
        return this.layer;
    }

    /** 更新风场数据 */
    setData(grid: WindFieldGrid | undefined): void {
        if (this.destroyed) return;
        this.state.grid = grid;
        this.rebuild();
    }

    /** 符号尺寸（屏幕像素） */
    setSize(size: number): void {
        if (this.destroyed) return;
        const next = Math.max(8, size);
        if (next === this.state.size) return;
        this.state.size = next;
        // 间距不应小于符号尺寸，否则符号互相重叠
        this.state.spacing = Math.max(this.state.spacing, next);
        this.rebuild();
    }

    /** 相邻符号间距（屏幕像素）：越小越密 */
    setSpacing(spacing: number): void {
        if (this.destroyed) return;
        const next = Math.max(this.state.size, spacing);
        if (next === this.state.spacing) return;
        this.state.spacing = next;
        this.rebuild();
    }

    /** 最小显示风速（m/s） */
    setMinSpeed(minSpeed: number): void {
        if (this.destroyed) return;
        const next = Math.max(0, minSpeed);
        if (next === this.state.minSpeed) return;
        this.state.minSpeed = next;
        this.rebuild();
    }

    /** 色标上限风速（m/s） */
    setMaxSpeed(maxSpeed: number): void {
        if (this.destroyed) return;
        const next = Math.max(1e-3, maxSpeed);
        if (next === this.state.maxSpeed) return;
        this.state.maxSpeed = next;
        this.rebuild();
    }

    /** 单色；传 undefined 恢复按风速色标 */
    setColor(color: string | undefined): void {
        if (this.destroyed) return;
        if (color === this.state.color) return;
        this.state.color = color;
        this.rebuild();
    }

    /** 风速分解标准 */
    setWindBarbStandard(standard: WindBarbStandard): void {
        if (this.destroyed) return;
        const next: WindBarbStandard = standard === 'wmo' ? 'wmo' : 'cn';
        if (next === this.state.standard) return;
        this.state.standard = next;
        this.rebuild();
    }

    /** 不透明度（不重建瓦片，只改图层混合） */
    setOpacity(opacity: number): void {
        if (this.destroyed) return;
        this.state.opacity = Math.min(1, Math.max(0, opacity));
        if (this.layer) this.layer.alpha = this.state.opacity;
    }

    /** 显示 / 隐藏（保留缓存） */
    setVisible(visible: boolean): void {
        if (this.destroyed) return;
        this.state.visible = visible;
        if (this.layer) this.layer.show = visible;
    }

    /** 清空瓦片缓存并重建图层（强制重画） */
    refresh(): void {
        if (this.destroyed) return;
        this.rebuild();
    }

    /** 元数据（状态栏展示用） */
    get metadata(): WindBarbImageryLayerMetadata | undefined {
        if (!this.provider || !this.layer) return undefined;
        const stats = this.provider.getStats();
        return {
            maxLevel: stats.maxLevel,
            minLevel: stats.minLevel,
            spacingDegrees: stats.spacingDegrees,
            barbsPerTile: stats.barbsPerTile,
            tileCount: stats.tileCount,
            estimatedBarbs: stats.estimatedBarbs,
            layerIndex: this.viewer.imageryLayers.indexOf(this.layer)
        };
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.removeLayer();
        this.provider = undefined;
    }

    // ------------------------------------------------------------------

    /** 重建：样式/数据变化一律新建 provider + layer（瓦片按需懒生成） */
    private rebuild(): void {
        if (this.destroyed) return;
        this.removeLayer();
        const options: WindBarbImageryProviderOptions = {
            grid: this.state.grid,
            size: this.state.size,
            spacing: this.state.spacing,
            tileSize: this.state.tileSize,
            minSpeed: this.state.minSpeed,
            maxSpeed: this.state.maxSpeed,
            color: this.state.color,
            colorStops: this.state.colorStops,
            windBarbStandard: this.state.standard,
            maximumLevel: this.state.maximumLevel,
            minimumLevel: this.state.minimumLevel
        };
        this.provider = new WindBarbImageryProvider(options);
        const layer = new ImageryLayer(this.provider);
        layer.alpha = this.state.opacity;
        layer.show = this.state.visible;
        this.viewer.imageryLayers.add(layer);
        // 置顶：在底图（及其他影像图层）之上
        this.viewer.imageryLayers.raiseToTop(layer);
        this.layer = layer;
    }

    private removeLayer(): void {
        if (!this.layer) return;
        this.viewer.imageryLayers.remove(this.layer, true);
        this.layer = undefined;
    }
}
