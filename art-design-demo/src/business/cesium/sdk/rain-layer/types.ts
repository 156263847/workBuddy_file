/**
 * 全屏降雨（Canvas 覆盖层）的配置项。
 *
 * 在 Cesium Viewer 容器上叠加一个全屏透明 canvas，用 2D 线条绘制下落雨丝。
 * 相比后处理雨丝，本实现开销低、可控性强，适合大范围降雨氛围。
 */
export interface RainLayerOptions {
    /** 是否显示，默认 true。 */
    visible?: boolean;
    /** 降雨强度 0~1，默认 0.6（影响雨丝透明度与线宽）。 */
    intensity?: number;
    /** 雨滴密度 0~1（影响雨滴数量），默认 0.5。 */
    density?: number;
    /** 下落速度（像素/秒），默认 700。 */
    speed?: number;
    /** 雨丝长度（像素），默认 20。 */
    streakLength?: number;
    /** 水平风偏（像素/秒，正数向右），默认 0。 */
    wind?: number;
    /** 雨丝颜色，默认 rgba(174, 194, 224, 0.75)。 */
    color?: string;
}

/** 全屏降雨的运行时状态快照。 */
export interface RainLayerState {
    visible: boolean;
    intensity: number;
    density: number;
    speed: number;
    streakLength: number;
    wind: number;
    color: string;
}
