import type { Color } from 'cesium';

export interface WeatherBounds { west: number; south: number; east: number; north: number; }
export interface WeatherGrid {
    width: number;
    height: number;
    bounds: WeatherBounds;
    values: ArrayLike<number>;
    u?: ArrayLike<number>;
    v?: ArrayLike<number>;
    noDataValue?: number;
}
export interface WeatherColorStop {
    value: number;
    color: string | Color | readonly [number, number, number, number?];
}
export interface WeatherWindSample { longitude: number; latitude: number; direction: number; speed: number; }
export interface WeatherLayerOptions {
    opacity?: number;
    visible?: boolean;
    height?: number;
    minValue?: number;
    maxValue?: number;
    colorStops?: WeatherColorStop[];
    contourLevels?: number[];
    contourColor?: string | Color;
    contourWidth?: number;
    showContours?: boolean;
    showContourLabels?: boolean;
    showWind?: boolean;
    maxWindSamples?: number;
    windColor?: string | Color;
    windScale?: number;
    maxTextureSize?: number;
    maxContourGridSize?: number;
    workerUrl?: string | URL;
    id?: string;
    frame?: WeatherFrameOptions;
}
export interface WeatherFrameOptions {
    show?: boolean;
    top?: boolean;
    right?: boolean;
    bottom?: boolean;
    left?: boolean;
    color?: string | Color;
    width?: number;
}
export interface WeatherLayerMetadata { width: number; height: number; bounds: WeatherBounds; min: number | null; max: number | null; valid: number; }
