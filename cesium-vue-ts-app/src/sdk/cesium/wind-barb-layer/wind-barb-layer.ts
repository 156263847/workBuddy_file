/**
 * 风羽图层 - 屏幕空间自适应栅格采样 + 逐点风羽几何渲染
 *
 * 核心特性：
 * 1. 屏幕空间定步长：按「符号像素尺寸 / 画布高 / 相机高度」反算采样步长，
 *    任意缩放级别下相邻风羽的屏幕间距恒定（不再依赖高度分段表）
 * 2. 采样范围自适应：整网格点数在预算内则全覆盖；超预算自动退回视口采样，保证近景密度
 * 3. 逐采样点生成标准风羽几何（杆 / 短羽 / 长羽 / 三角旗），单 DrawCommand 绘制
 * 4. 防抖刷新（相机停止移动后再重采样）
 */

import { Cartesian3, type Viewer, Math as CesiumMath } from 'cesium';
import type { WindFieldGrid } from '../wind-field-layer/types';
import type { WindBarbLayerOptions, WindBarbLayerMetadata, WindBarbSample } from './types';
import {
    GpgpuWindBarbPrimitive,
    type WindBarbSample as GpgpuWindBarbSample,
    type WindBarbColorStop,
    type WindBarbStandard
} from './gpgpu-wind-barb-primitive';

const DEFAULT_SIZE = 40;
const DEFAULT_MIN_SPEED = 0.5;
const DEFAULT_MAX_SPEED = 20;
const DEFAULT_MAX_BARBS = 20000;
/** 标准风羽为单色（深灰），传 color: undefined 可改为按风速色标着色 */
const DEFAULT_COLOR = '#333333';
const DEFAULT_CLAMP_TO_GROUND = true;
const DEFAULT_HEIGHT = 0;
const DEFAULT_DEBOUNCE_MS = 300;
const DEFAULT_FADE_DISTANCE = 0;

/** 1 度纬度对应的地面距离（米） */
const METERS_PER_DEGREE = 111_320;
/**
 * 采样精度下限：地面相邻风羽的最小间距（米）。
 * 默认 92.4 m —— 即「相机 1000 m 高度」那一档（1000 m 时屏幕间距 72 px、地面间距 92.4 m）。
 * 相机再低也不再加密：风场本身是插值出来的，92.4 m 以下没有额外信息，只会浪费采样与几何开销。
 */
const DEFAULT_MIN_SPACING = 92.4;
/** 相邻风羽的理想屏幕间距 = 符号尺寸 × 该系数（密度系数为 1 时的基准值） */
const DEFAULT_SPACING_FACTOR = 1.8;
/** 密度系数可调范围（1 = 默认间距；越大越密） */
const MIN_DENSITY = 0.2;
const MAX_DENSITY = 4;
/**
 * 采样步长上限（纬度方向，度）。
 *
 * 2.158° ≈ 240 km。屏幕间距恒定 72 px 的公式本身在高空（≈ 2600 km 起）会把步长推到 2.158° 以上，
 * 此时整张数据网格只剩十来行采样点，视觉上明显发稀（全屏也就一两百根风羽）。
 * 因此把步长锁在 2.158°：更高的相机视角不再继续放大步长，风羽密度保持住。
 */
const MAX_STEP_DEGREES = 2.158;
/** Cesium 透视相机默认 fov（60°），拿不到 frustum 时兜底 */
const DEFAULT_FOV = Math.PI / 3;

/** 默认风速色标（米/秒） */
const DEFAULT_SPEED_STOPS: WindBarbColorStop[] = [
    { value: 0, color: [0, 120, 255] },
    { value: 5, color: [0, 220, 180] },
    { value: 10, color: [60, 220, 40] },
    { value: 15, color: [255, 220, 0] },
    { value: 20, color: [255, 40, 0] }
];

interface GeoBounds {
    west: number;
    south: number;
    east: number;
    north: number;
}

/** 估算某区域在给定步长下的采样点数 */
function estimateCount(region: GeoBounds, latStep: number, lonStep: number): number {
    const cols = Math.floor((region.east - region.west) / lonStep) + 1;
    const rows = Math.floor((region.north - region.south) / latStep) + 1;
    return Math.max(0, cols) * Math.max(0, rows);
}

/** 限制密度系数到合理区间（1 = 默认间距） */
function clampDensity(density: number): number {
    if (!Number.isFinite(density) || density <= 0) return 1;
    return Math.min(MAX_DENSITY, Math.max(MIN_DENSITY, density));
}

/**
 * 风羽图层：屏幕空间自适应采样 + 标准风羽几何渲染
 *
 * 核心特性：
 * - 屏幕空间定步长：缩放时屏幕间距恒定，符号不会互相重叠也不会过于稀疏
 * - 采样范围自适应（sampleMode）：data 全网格 / viewport 视口 / auto 按预算自动切换
 * - 逐点生成标准风羽（杆 + 短羽 5kn / 长羽 10kn / 三角旗 50kn），单 DrawCommand 绘制
 * - 防抖刷新（相机停止移动后再重采样）
 */
export class WindBarbLayer {
    private readonly viewer: Viewer;
    private readonly state: {
        visible: boolean;
        size: number;
        minSpeed: number;
        maxSpeed: number;
        maxBarbs: number;
        /** 单色模式颜色；未设置时按风速色标着色 */
        color?: string;
        /** 风速分解标准（cn 中国填图规范 / wmo WMO 节制） */
        windBarbStandard: WindBarbStandard;
        clampToGround: boolean;
        height: number;
        debounceMs: number;
        autoRefresh: boolean;
        fadeDistance: number;
        sampleMode: 'auto' | 'data' | 'viewport';
        /** 采样精度下限（地面最小间距，米） */
        minSpacing: number;
        /** 相邻风羽的屏幕间距系数（= 基准 1.8 ÷ 密度系数） */
        spacingFactor: number;
    };

    // GPGPU Primitive
    private primitive?: GpgpuWindBarbPrimitive;
    
    // 原始风场网格数据
    private gridData: WindFieldGrid | null = null;
    
    // 当前渲染的采样点
    private samplesValue: WindBarbSample[] = [];
    private metadataValue: WindBarbLayerMetadata | null = null;
    
    // 相机移动监听
    private moveEndListener?: () => void;
    private refreshTimer: ReturnType<typeof setTimeout> | null = null;
    
    // 缓存上次相机高度，避免重复刷新
    private lastCameraHeight = 0;
    // 上次采样实际使用的步长与范围模式（调试 / 元数据用）
    private lastStepLat = 0;
    private lastStepLon = 0;
    private lastModeUsed: 'data' | 'viewport' = 'data';
    private lastRegion: GeoBounds | null = null;

    private destroyed = false;

    constructor(viewer: Viewer, options: WindBarbLayerOptions = {}) {
        this.viewer = viewer;
        // 显式传 color（含 undefined）视为用户指定：undefined / 空串 => 按风速色标着色
        const requestedColor = 'color' in options ? options.color : DEFAULT_COLOR;
        this.state = {
            visible: true,
            size: options.size ?? DEFAULT_SIZE,
            minSpeed: options.minSpeed ?? DEFAULT_MIN_SPEED,
            maxSpeed: options.maxSpeed ?? DEFAULT_MAX_SPEED,
            maxBarbs: options.maxBarbs ?? DEFAULT_MAX_BARBS,
            color: requestedColor || undefined,
            windBarbStandard: options.windBarbStandard ?? 'cn',
            clampToGround: options.clampToGround ?? DEFAULT_CLAMP_TO_GROUND,
            height: options.height ?? DEFAULT_HEIGHT,
            debounceMs: options.debounceMs ?? DEFAULT_DEBOUNCE_MS,
            autoRefresh: options.autoRefresh ?? true,
            fadeDistance: options.fadeDistance ?? DEFAULT_FADE_DISTANCE,
            sampleMode: options.sampleMode ?? 'auto',
            minSpacing: Math.max(0, options.minSpacing ?? DEFAULT_MIN_SPACING),
            spacingFactor:
                DEFAULT_SPACING_FACTOR / clampDensity(options.density ?? 1)
        };

        // 监听相机移动结束事件
        if (this.state.autoRefresh) {
            this.setupCameraListener();
        }
    }

    /** 获取当前采样点 */
    get samples(): WindBarbSample[] {
        return this.samplesValue;
    }

    /** 获取图层元数据 */
    get metadata(): WindBarbLayerMetadata | null {
        return this.metadataValue;
    }

    /** 设置风场网格数据，触发首次渲染 */
    setData(grid: WindFieldGrid): void {
        if (this.destroyed) return;
        this.gridData = grid;
        this.refreshByCamera(true);
    }

    /**
     * 根据当前相机重新采样风场数据
     *
     * 流程：
     * 1. 屏幕空间反算步长（相邻风羽屏幕间距 ≈ size × 1.8）
     * 2. 按 sampleMode 决定采样范围：整网格 / 视口（auto 模式下超预算自动退回视口）
     * 3. 若该范围仍超 maxBarbs，等步长整体放大（不会局部空缺）
     *
     * @param force 为 true 时忽略「高度未变化」的判断，强制重采样（换数据 / 改配置时用）
     */
    refreshByCamera(force = false): void {
        if (this.destroyed || !this.gridData) {
            return;
        }

        const camera = this.viewer.camera;
        const height = camera.positionCartographic.height;

        const dataBounds: GeoBounds = { ...this.gridData.bounds };

        // 1) 屏幕空间基准步长（纬度方向，单位度），已包含采样精度下限（默认 92.4 m ≈ 相机 1000 m 高度）
        // 注意：不做「不小于数据分辨率」的截断——近景（尤其 <100km 高度）需要插值加密，
        // 否则步长会被数据分辨率（如 0.11°≈12km）钉死，风羽在画面上留下几百像素的空档。
        const latStep = this.screenStepDegrees(height);

        // 2) 采样范围：整网格点数在预算内则全覆盖；超预算（auto）或指定 viewport 时退回视口
        let region = dataBounds;
        let modeUsed: 'data' | 'viewport' = 'data';

        const wantViewport =
            this.state.sampleMode === 'viewport' ||
            (this.state.sampleMode === 'auto' &&
                this.estimateCountFor(dataBounds, latStep) > this.state.maxBarbs);

        if (wantViewport) {
            const view = this.viewRectangle() ?? this.fallbackRegion(height);
            if (view) {
                region = view;
                modeUsed = 'viewport';
            }
        }

        // 3) 变化判断：高度变化 >10%，或采样范围移动超过 1/5 步长
        const heightChanged = Math.abs(height - this.lastCameraHeight) > Math.max(1, this.lastCameraHeight * 0.1);
        const moveThreshold = Math.max(1e-6, latStep * 0.2);
        const regionChanged =
            !this.lastRegion ||
            Math.abs(region.west - this.lastRegion.west) > moveThreshold ||
            Math.abs(region.east - this.lastRegion.east) > moveThreshold ||
            Math.abs(region.south - this.lastRegion.south) > moveThreshold ||
            Math.abs(region.north - this.lastRegion.north) > moveThreshold;

        if (!force && !heightChanged && !regionChanged && this.samplesValue.length > 0) {
            return; // 无需刷新
        }

        this.lastCameraHeight = height;

        // 4) 经向补偿：高纬度 1° 经度的地面距离更小，步长相应放大，保证横纵地面间距一致
        const withLonStep = (r: GeoBounds, stepLat: number): number => {
            const centerLat = (r.south + r.north) / 2;
            const lonScale = Math.max(0.15, Math.cos(CesiumMath.toRadians(centerLat)));
            return stepLat / lonScale;
        };

        // 5) 超预算：优先缩小采样范围（保证近处密度），而不是把整体步长放大
        let fitted = this.fitStepsToLimit(region, latStep, withLonStep(region, latStep));
        if (modeUsed === 'viewport' && fitted.k > 1) {
            const shrunk = this.shrinkRegion(region, 1 / fitted.k);
            if (shrunk) {
                region = shrunk;
                fitted = this.fitStepsToLimit(region, latStep, withLonStep(region, latStep));
            }
        }

        this.lastRegion = { ...region };

        const samples = this.sampleGrid(region, fitted.latStep, fitted.lonStep);
        this.samplesValue = samples;
        this.lastStepLat = fitted.latStep;
        this.lastStepLon = fitted.lonStep;
        this.lastModeUsed = modeUsed;
        this.createPrimitive(); // 创建或更新 Primitive
        this.updateMetadata();
    }

    /**
     * 视口矩形拿不到时的兜底范围：以相机地面点为中心、边长为天底覆盖范围 3 倍的窗口
     * （贴地飞行或相机仰视时 computeViewRectangle 可能返回空）
     */
    private fallbackRegion(height: number): GeoBounds | null {
        if (!this.gridData) return null;
        const frustum = this.viewer.camera.frustum as unknown as { fov?: number };
        const fov = typeof frustum?.fov === 'number' && frustum.fov > 0 ? frustum.fov : DEFAULT_FOV;
        const halfLat = Math.max(
            (Math.max(height, 1) * Math.tan(fov / 2)) / METERS_PER_DEGREE,
            this.state.minSpacing / METERS_PER_DEGREE
        );

        const carto = this.viewer.camera.positionCartographic;
        const lon = CesiumMath.toDegrees(carto.longitude);
        const lat = CesiumMath.toDegrees(carto.latitude);
        const halfLon = halfLat / Math.max(0.15, Math.cos(carto.latitude));

        const bounds = this.gridData.bounds;
        const region: GeoBounds = {
            west: Math.max(bounds.west, lon - halfLon),
            east: Math.min(bounds.east, lon + halfLon),
            south: Math.max(bounds.south, lat - halfLat),
            north: Math.min(bounds.north, lat + halfLat)
        };
        if (!(region.east > region.west) || !(region.north > region.south)) return null;
        return region;
    }

    /**
     * 围绕相机地面点收缩采样范围（用于倾斜视角 / 低空：视口矩形会一直延伸到地平线，
     * 远处（亚像素）区域会吃掉点数预算，导致近处被抽稀）。收缩后越靠后的区域不再绘制。
     */
    private shrinkRegion(region: GeoBounds, factor: number): GeoBounds | null {
        const carto = this.viewer.camera.positionCartographic;
        const lonC = Math.min(
            Math.max(CesiumMath.toDegrees(carto.longitude), region.west),
            region.east
        );
        const latC = Math.min(
            Math.max(CesiumMath.toDegrees(carto.latitude), region.south),
            region.north
        );
        const halfLon = ((region.east - region.west) / 2) * factor;
        const halfLat = ((region.north - region.south) / 2) * factor;

        const shrunk: GeoBounds = {
            west: Math.max(region.west, lonC - halfLon),
            east: Math.min(region.east, lonC + halfLon),
            south: Math.max(region.south, latC - halfLat),
            north: Math.min(region.north, latC + halfLat)
        };
        if (!(shrunk.east > shrunk.west) || !(shrunk.north > shrunk.south)) return null;
        return shrunk;
    }

    /**
     * 屏幕空间反算采样步长（度）
     * 天底视角下屏幕竖向覆盖地面 = 2·h·tan(fov/2)，
     * 因此「每像素对应多少米」= 2·h·tan(fov/2)/画布高，
     * 目标屏幕间距（像素）× 该值即为风羽在地面的间距。
     *
     * 结果受两个约束：
     * - 下限 `minSpacing`（默认 92.4 m ≈ 相机 1000 m 高度那一档）：相机再低也不再加密；
     * - 上限 `MAX_STEP_DEGREES`（2.158°）：相机再高也不再变稀。
     */
    private screenStepDegrees(height: number): number {
        const canvasHeight = this.viewer.canvas?.clientHeight || 900;
        const frustum = this.viewer.camera.frustum as unknown as { fov?: number };
        const fov = typeof frustum?.fov === 'number' && frustum.fov > 0 ? frustum.fov : DEFAULT_FOV;
        const metersPerPixel = (2 * Math.max(height, 1) * Math.tan(fov / 2)) / canvasHeight;
        const targetPixels = Math.max(4, this.state.size) * this.state.spacingFactor;
        const byScreen = (targetPixels * metersPerPixel) / METERS_PER_DEGREE;

        // 采样精度下限：地面最小间距（米）→ 度
        const floorStep = this.state.minSpacing / METERS_PER_DEGREE;
        return Math.min(Math.max(byScreen, floorStep), MAX_STEP_DEGREES);
    }

    /** 按给定的经向步长，估算某区域（含经向 cos 补偿后）的点数 */
    private estimateCountFor(region: GeoBounds, latStep: number): number {
        const centerLat = (region.south + region.north) / 2;
        const lonScale = Math.max(0.15, Math.cos(CesiumMath.toRadians(centerLat)));
        const lonStep = latStep / lonScale;
        return estimateCount(region, latStep, lonStep);
    }

    /** 若区域点数超过 maxBarbs，则同时放大经纬步长（迭代 4 次足够收敛）；k 为放大倍数 */
    private fitStepsToLimit(
        region: GeoBounds,
        latStep: number,
        lonStep: number
    ): { latStep: number; lonStep: number; k: number } {
        const spanLon = Math.max(1e-9, region.east - region.west);
        const spanLat = Math.max(1e-9, region.north - region.south);
        let k = 1;
        for (let i = 0; i < 4; i += 1) {
            const cols = Math.floor(spanLon / (lonStep * k)) + 1;
            const rows = Math.floor(spanLat / (latStep * k)) + 1;
            const total = cols * rows;
            if (total <= this.state.maxBarbs) break;
            k *= Math.sqrt(total / this.state.maxBarbs) * 1.02;
        }
        return { latStep: latStep * k, lonStep: lonStep * k, k };
    }

    /** 当前视口在经纬度上的范围；取不到（相机看太空等）时返回 null */
    private viewRectangle(): GeoBounds | null {
        const rect = this.viewer.camera.computeViewRectangle();
        if (!rect) return null;
        const view: GeoBounds = {
            west: CesiumMath.toDegrees(rect.west),
            south: CesiumMath.toDegrees(rect.south),
            east: CesiumMath.toDegrees(rect.east),
            north: CesiumMath.toDegrees(rect.north)
        };
        // 跨 180° 经线或退化时不做裁剪
        if (!(view.east > view.west) || !(view.north > view.south)) return null;

        const bounds = this.gridData!.bounds;
        const clipped: GeoBounds = {
            west: Math.max(view.west, bounds.west),
            south: Math.max(view.south, bounds.south),
            east: Math.min(view.east, bounds.east),
            north: Math.min(view.north, bounds.north)
        };
        if (!(clipped.east > clipped.west) || !(clipped.north > clipped.south)) return null;
        return clipped;
    }

    /**
     * 在指定区域按经纬步长采样
     *
     * 网格相位全局对齐：采样点锚定在「经纬度 0 起步的全局网格」上，
     * 而不是从采样区域西/南边界起步。这样相机平移时，视口窗口在固定网格上滑动，
     * 已生成的风羽纹丝不动，只有边缘增减——否则每次重采样整片风羽都会换位置（视觉上"晃"）。
     */
    private sampleGrid(region: GeoBounds, latStep: number, lonStep: number): WindBarbSample[] {
        if (!this.gridData) {
            return [];
        }

        const samples: WindBarbSample[] = [];
        const latStart = Math.floor(region.south / latStep) * latStep;
        const lonStart = Math.floor(region.west / lonStep) * lonStep;

        for (let i = 0; ; i += 1) {
            const lat = latStart + i * latStep;
            if (lat > region.north) break;
            if (lat < region.south) continue;

            for (let j = 0; ; j += 1) {
                const lon = lonStart + j * lonStep;
                if (lon > region.east) break;
                if (lon < region.west) continue;

                // 双线性插值获取该位置的 uv 值
                const interpolated = this.bilinearInterpolate(lon, lat);
                if (!interpolated) continue;

                const { u: uVal, v: vVal } = interpolated;
                const speed = Math.sqrt(uVal * uVal + vVal * vVal);

                // 过滤低于最小风速的点
                if (speed < this.state.minSpeed) continue;

                // 风向：风 coming FROM 的方向（气象惯例）
                const direction = Math.atan2(-uVal, -vVal);
                const normalizedDirection = direction < 0 ? direction + 2 * Math.PI : direction;

                samples.push({
                    longitude: lon,
                    latitude: lat,
                    speed,
                    direction: normalizedDirection
                });

                // 限制最大数量
                if (samples.length >= this.state.maxBarbs) {
                    return samples;
                }
            }
        }

        return samples;
    }

    /**
     * 双线性插值获取指定经纬度位置的 uv 值
     */
    private bilinearInterpolate(lon: number, lat: number): { u: number; v: number } | null {
        if (!this.gridData) return null;

        const { width, height, bounds, u, v } = this.gridData;

        // 计算在网格中的浮点索引
        const xFloat = ((lon - bounds.west) / (bounds.east - bounds.west)) * (width - 1);
        const yFloat = ((bounds.north - lat) / (bounds.north - bounds.south)) * (height - 1);

        // 边界检查
        if (xFloat < 0 || xFloat >= width - 1 || yFloat < 0 || yFloat >= height - 1) {
            return null;
        }

        // 取四个相邻格点
        const x0 = Math.floor(xFloat);
        const x1 = x0 + 1;
        const y0 = Math.floor(yFloat);
        const y1 = y0 + 1;

        // 计算插值权重
        const wx = xFloat - x0;
        const wy = yFloat - y0;

        // 四个格点的索引
        const idx00 = y0 * width + x0;
        const idx10 = y0 * width + x1;
        const idx01 = y1 * width + x0;
        const idx11 = y1 * width + x1;

        // 双线性插值
        const uVal = (1 - wx) * (1 - wy) * u[idx00]! + 
                     wx * (1 - wy) * u[idx10]! + 
                     (1 - wx) * wy * u[idx01]! + 
                     wx * wy * u[idx11]!;

        const vVal = (1 - wx) * (1 - wy) * v[idx00]! + 
                     wx * (1 - wy) * v[idx10]! + 
                     (1 - wx) * wy * v[idx01]! + 
                     wx * wy * v[idx11]!;

        return { u: uVal, v: vVal };
    }

    /** 从采样点数组设置数据 */
    setSamples(samples: WindBarbSample[]): void {
        if (this.destroyed) return;
        this.samplesValue = samples;
        this.createPrimitive();
        this.updateMetadata();
    }

    /** 设置风羽可见性 */
    setVisible(visible: boolean): void {
        if (this.destroyed) return;
        this.state.visible = visible;
        if (this.primitive) {
            this.primitive.show = visible;
        }
    }

    /** 设置风羽尺寸（立即改变符号大小，采样间距随之防抖重算，避免符号互相重叠） */
    setSize(size: number): void {
        if (this.destroyed) return;
        this.state.size = size;
        if (this.primitive) {
            this.primitive.setBarbSize(size);
        }
        this.scheduleRefresh();
    }

    /** 设置最小风速（过滤在采样阶段进行，需要重新采样） */
    setMinSpeed(minSpeed: number): void {
        if (this.destroyed) return;
        this.state.minSpeed = minSpeed;
        this.refreshByCamera(true);
    }

    /** 设置最大风羽数量（影响抽稀步长，需要重新采样） */
    setMaxBarbs(maxBarbs: number): void {
        if (this.destroyed) return;
        this.state.maxBarbs = maxBarbs;
        this.refreshByCamera(true);
    }

    /**
     * 设置采样精度下限（地面相邻风羽的最小间距，米）
     * 默认 92.4（≈ 相机 1000 m 高度那一档）；传 0 表示不设下限（极低高度仍按屏幕间距加密）
     */
    setMinSpacing(meters: number): void {
        if (this.destroyed) return;
        this.state.minSpacing = Math.max(0, meters);
        this.refreshByCamera(true);
    }

    /**
     * 设置风羽密集程度（密度系数，1 = 默认间距 = size × 1.8）
     *
     * 系数直接作用于屏幕上的相邻间距：2 → 间距减半（数量约 4 倍），0.5 → 间距翻倍。
     * 与 `setSize` 的区别：size 改变符号本身的像素大小，density 只改采样间距。
     */
    setDensity(density: number): void {
        if (this.destroyed) return;
        this.state.spacingFactor = DEFAULT_SPACING_FACTOR / clampDensity(density);
        this.refreshByCamera(true);
    }

    /** 设置风羽颜色；传 undefined 恢复按风速色标着色 */
    setColor(color: string | undefined): void {
        if (this.destroyed) return;
        this.state.color = color;
        this.createPrimitive();
    }

    /**
     * 设置风速分解标准（'cn' 中国填图规范 / 'wmo' WMO 节制）
     * 只影响风羽几何形状，不需要重采样，直接重建图元
     */
    setWindBarbStandard(standard: WindBarbStandard): void {
        if (this.destroyed) return;
        this.state.windBarbStandard = standard === 'wmo' ? 'wmo' : 'cn';
        this.createPrimitive();
    }

    /** 销毁图层 */
    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;

        // 清除定时器
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }

        // 移除相机监听
        if (this.moveEndListener) {
            this.viewer.camera.moveEnd.removeEventListener(this.moveEndListener);
            this.moveEndListener = undefined;
        }

        // 销毁 Primitive
        if (this.primitive) {
            this.viewer.scene.primitives.remove(this.primitive);
            this.primitive.destroy();
            this.primitive = undefined;
        }

        this.samplesValue = [];
        this.metadataValue = null;
        this.gridData = null;
    }

    /** 设置相机移动监听 */
    private setupCameraListener(): void {
        this.moveEndListener = () => {
            if (this.destroyed || !this.gridData) return;
            this.scheduleRefresh();
        };

        this.viewer.camera.moveEnd.addEventListener(this.moveEndListener);
    }

    /** 防抖重采样（相机移动、尺寸变化等共用） */
    private scheduleRefresh(): void {
        if (this.destroyed || !this.gridData) return;
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
        }
        this.refreshTimer = setTimeout(() => {
            this.refreshTimer = null;
            this.refreshByCamera();
        }, this.state.debounceMs);
    }

    /** 创建或更新 GPGPU Primitive */
    private createPrimitive(): void {
        if (this.destroyed) return;

        if (this.samplesValue.length === 0) {
            // 没有采样点，只需移除旧的 Primitive
            if (this.primitive && !this.primitive.isDestroyed()) {
                this.viewer.scene.primitives.remove(this.primitive);
            }
            this.primitive = undefined;
            return;
        }

        // 将采样点转换为 GPGPU 格式
        const gpgpuSamples: GpgpuWindBarbSample[] = this.samplesValue.map(sample => {
            const position = Cartesian3.fromDegrees(
                sample.longitude,
                sample.latitude,
                this.state.height
            );
            return {
                position,
                speed: sample.speed,
                direction: sample.direction
            };
        });

        // 创建色标
        const stops: WindBarbColorStop[] = DEFAULT_SPEED_STOPS;

        // 先创建新的 Primitive
        const newPrimitive = new GpgpuWindBarbPrimitive({
            samples: gpgpuSamples,
            minSpeed: this.state.minSpeed,
            maxSpeed: this.state.maxSpeed,
            stops,
            barbSize: this.state.size,
            opacity: 0.9,
            fadeDistance: this.state.fadeDistance,
            color: this.state.color,
            windBarbStandard: this.state.windBarbStandard
        });

        // 新 Primitive 需要继承当前可见性状态
        newPrimitive.show = this.state.visible;

        // 先添加到场景
        this.viewer.scene.primitives.add(newPrimitive);

        // 再移除旧的 Primitive（避免渲染中断）
        if (this.primitive && !this.primitive.isDestroyed()) {
            this.viewer.scene.primitives.remove(this.primitive);
        }

        this.primitive = newPrimitive;
    }

    /** 更新元数据 */
    private updateMetadata(): void {
        this.metadataValue = {
            count: this.samplesValue.length,
            gridWidth: this.gridData?.width,
            gridHeight: this.gridData?.height,
            stepLat: this.lastStepLat,
            stepLon: this.lastStepLon,
            sampleModeUsed: this.lastModeUsed
        };
    }
}
