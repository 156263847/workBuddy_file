import type { Color, Viewer } from 'cesium';

/** 可显示的天气模式；storm 同时显示雨和雷电。 */
export type WeatherEffectMode = 'none' | 'rain' | 'snow' | 'thunder' | 'storm';

export interface WeatherPrecipitationOptions {
    /** 0~1，映射到粒子发射率。 */
    intensity?: number;
    /** 粒子下落速度（米/秒）。 */
    speed?: number;
    /** 粒子区域边长（米）。 */
    area?: number;
    /** 粒子发射盒高度（米）。 */
    height?: number;
    /** 风场水平分量（米/秒，东、北方向）。 */
    wind?: { east?: number; north?: number };
    /** 粒子尺寸（像素），雨滴会按高度自动拉伸。 */
    size?: number;
    /** 粒子透明度。 */
    opacity?: number;
    color?: string | Color;
}

export interface WeatherThunderOptions {
    /** 每秒平均闪电次数。 */
    frequency?: number;
    /** 闪电亮度，0~1。 */
    intensity?: number;
    /** 单次闪电持续时间（秒）。 */
    duration?: number;
    color?: string | Color;
}

export interface WeatherEffectsOptions {
    mode?: WeatherEffectMode;
    visible?: boolean;
    /** 是否跟随相机移动粒子发射区域。 */
    followCamera?: boolean;
    rain?: WeatherPrecipitationOptions;
    snow?: WeatherPrecipitationOptions;
    thunder?: WeatherThunderOptions;
}

export interface WeatherEffectsState {
    mode: WeatherEffectMode;
    visible: boolean;
    followCamera: boolean;
    rain: Required<Omit<WeatherPrecipitationOptions, 'color' | 'wind'>> & {
        wind: { east: number; north: number };
        color: Color;
    };
    snow: Required<Omit<WeatherPrecipitationOptions, 'color' | 'wind'>> & {
        wind: { east: number; north: number };
        color: Color;
    };
    thunder: Required<Omit<WeatherThunderOptions, 'color'>> & { color: Color };
}

export type WeatherEffectsViewer = Pick<Viewer, 'scene'>;
