import { createGuid, type Viewer } from 'cesium';
import type { RainLayerOptions, RainLayerState } from './types';

/** 参数文档默认值，reset 时还原。 */
const DEFAULTS = {
    intensity: 0.6,
    density: 0.5,
    speed: 700,
    streakLength: 20,
    wind: 0,
    color: 'rgba(174, 194, 224, 0.75)'
} as const;

/** 单个雨滴：屏幕坐标（CSS 像素）、长度与下落速度。 */
interface RainDrop {
    x: number;
    y: number;
    length: number;
    speed: number;
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

/**
 * Cesium 全屏降雨：在 Viewer 容器上叠加一个透明 canvas，用 2D 线条绘制下落雨丝。
 *
 * 不做深度重建、不做粒子系统，纯 canvas 覆盖层：开销低、参数直观，
 * 适合大范围降雨氛围。canvas 通过 ResizeObserver 跟随容器尺寸变化。
 */
export class RainLayer {
    private readonly container: HTMLElement;
    private canvas?: HTMLCanvasElement;
    private context?: CanvasRenderingContext2D;
    private resizeObserver?: ResizeObserver;
    private rafId = 0;
    private lastTime = 0;
    private drops: RainDrop[] = [];
    private width = 0;
    private height = 0;
    private state: RainLayerState;
    private destroyed = false;

    constructor(viewer: Viewer, options: RainLayerOptions = {}) {
        const container = viewer?.container;
        if (!(container instanceof HTMLElement)) {
            throw new TypeError('[RainLayer] viewer 必须是有效的 Cesium Viewer。');
        }
        this.container = container;
        this.state = this.normalizeState(options);

        this.mountCanvas();
        this.resize();
        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(container);
        this.apply();
    }

    get options(): RainLayerState {
        return { ...this.state };
    }

    get show(): boolean {
        return this.state.visible;
    }

    set show(value: boolean) {
        this.setVisible(value);
    }

    setVisible(visible: boolean): this {
        this.assertAlive();
        this.state.visible = Boolean(visible);
        this.apply();
        return this;
    }

    /** 降雨强度 0~1（影响透明度与线宽）。 */
    setIntensity(intensity: number): this {
        this.assertAlive();
        this.state.intensity = clamp(intensity, 0, 1);
        return this;
    }

    /** 雨滴密度 0~1（影响雨滴数量）。 */
    setDensity(density: number): this {
        this.assertAlive();
        this.state.density = clamp(density, 0, 1);
        this.rebuildDrops();
        return this;
    }

    /** 下落速度（像素/秒）。 */
    setSpeed(speed: number): this {
        this.assertAlive();
        this.state.speed = Math.max(0, speed);
        this.rebuildDrops();
        return this;
    }

    /** 雨丝长度（像素）。 */
    setStreakLength(length: number): this {
        this.assertAlive();
        this.state.streakLength = Math.max(0, length);
        this.rebuildDrops();
        return this;
    }

    /** 水平风偏（像素/秒，正数向右）。 */
    setWind(wind: number): this {
        this.assertAlive();
        this.state.wind = wind;
        return this;
    }

    /** 雨丝颜色。 */
    setColor(color: string): this {
        this.assertAlive();
        if (typeof color === 'string' && color) this.state.color = color;
        return this;
    }

    /** 一次性更新多个参数。 */
    setOptions(options: RainLayerOptions): this {
        this.assertAlive();
        this.state = this.normalizeState({ ...this.state, ...options });
        this.rebuildDrops();
        this.apply();
        return this;
    }

    /** 还原为文档默认值（不改变 visible）。 */
    reset(): this {
        this.assertAlive();
        this.state.intensity = DEFAULTS.intensity;
        this.state.density = DEFAULTS.density;
        this.state.speed = DEFAULTS.speed;
        this.state.streakLength = DEFAULTS.streakLength;
        this.state.wind = DEFAULTS.wind;
        this.state.color = DEFAULTS.color;
        this.rebuildDrops();
        this.apply();
        return this;
    }

    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.stopLoop();
        this.resizeObserver?.disconnect();
        this.resizeObserver = undefined;
        if (this.canvas) {
            this.canvas.remove();
            this.canvas = undefined;
            this.context = undefined;
        }
    }

    // ── 内部实现 ─────────────────────────────────────────

    private mountCanvas(): void {
        const canvas = document.createElement('canvas');
        canvas.setAttribute('aria-hidden', 'true');
        canvas.id = `wmcs-rain-${createGuid()}`;
        canvas.style.position = 'absolute';
        canvas.style.left = '0';
        canvas.style.top = '0';
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        canvas.style.pointerEvents = 'none';
        canvas.style.zIndex = '1';
        this.canvas = canvas;
        this.container.appendChild(canvas);
        this.context = canvas.getContext('2d') ?? undefined;
    }

    private resize(): void {
        if (!this.canvas || !this.context) return;
        const rect = this.container.getBoundingClientRect();
        const width = Math.max(1, Math.floor(rect.width));
        const height = Math.max(1, Math.floor(rect.height));
        if (width === this.width && height === this.height) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        this.width = width;
        this.height = height;
        this.canvas.width = Math.floor(width * dpr);
        this.canvas.height = Math.floor(height * dpr);
        this.context.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.rebuildDrops();
    }

    private rebuildDrops(): void {
        // 雨滴数量随密度缩放；每个雨滴的速度与长度围绕当前参数随机抖动
        const count = Math.floor(240 * this.state.density);
        this.drops = new Array<RainDrop>(count);
        for (let i = 0; i < count; i++) {
            const jitter = 0.7 + Math.random() * 0.6;
            this.drops[i] = {
                x: Math.random() * Math.max(this.width, 1),
                y: Math.random() * Math.max(this.height, 1),
                length: this.state.streakLength * jitter,
                speed: this.state.speed * jitter
            };
        }
    }

    private startLoop(): void {
        if (this.rafId || !this.canvas) return;
        this.lastTime = performance.now();
        this.rafId = requestAnimationFrame(this.tick);
    }

    private stopLoop(): void {
        if (this.rafId) {
            cancelAnimationFrame(this.rafId);
            this.rafId = 0;
        }
    }

    private readonly tick = (now: number): void => {
        if (this.destroyed) return;
        this.rafId = requestAnimationFrame(this.tick);
        const context = this.context;
        if (!context || !this.state.visible) return;

        const delta = clamp((now - this.lastTime) / 1000, 0, 0.05);
        this.lastTime = now;
        const wind = this.state.wind;

        context.clearRect(0, 0, this.width, this.height);
        context.strokeStyle = this.state.color;
        context.lineWidth = Math.max(0.5, 1.2 * this.state.intensity);
        context.lineCap = 'round';
        context.beginPath();

        const speedScale = 0.5 + 0.5 * this.state.intensity;
        for (const drop of this.drops) {
            drop.y += drop.speed * speedScale * delta;
            drop.x += wind * delta;

            if (drop.y - drop.length > this.height) {
                drop.y = -drop.length - Math.random() * this.height * 0.4;
                drop.x = Math.random() * this.width;
            }
            if (drop.x < -drop.length * 2) drop.x = this.width + drop.length;
            if (drop.x > this.width + drop.length * 2) drop.x = -drop.length;

            // 风偏让雨丝倾斜：时间 = 长度 / 速度，水平位移 = 风 × 时间
            const lean = this.state.speed > 0 ? (wind * drop.length) / drop.speed : 0;
            context.moveTo(drop.x - lean, drop.y - drop.length);
            context.lineTo(drop.x, drop.y);
        }
        context.stroke();
    };

    private normalizeState(options: RainLayerOptions): RainLayerState {
        return {
            visible: options.visible !== false,
            intensity: clamp(options.intensity ?? DEFAULTS.intensity, 0, 1),
            density: clamp(options.density ?? DEFAULTS.density, 0, 1),
            speed: Math.max(0, options.speed ?? DEFAULTS.speed),
            streakLength: Math.max(0, options.streakLength ?? DEFAULTS.streakLength),
            wind: options.wind ?? DEFAULTS.wind,
            color: options.color && options.color.trim() ? options.color : DEFAULTS.color
        };
    }

    private apply(): void {
        if (this.state.visible) {
            this.startLoop();
        } else {
            this.stopLoop();
            this.context?.clearRect(0, 0, this.width, this.height);
        }
    }

    private assertAlive(): void {
        if (this.destroyed) throw new Error('[RainLayer] 图层已销毁。');
    }
}

/** 便于示例页面直接创建一套全屏降雨。 */
export function createRainDemo(viewer: Viewer, options: RainLayerOptions = {}): RainLayer {
    return new RainLayer(viewer, options);
}
