import type { Color, Scene } from 'cesium';

/** 三维网格底面角点，按顺时针或逆时针排列。高度单位为椭球高（米）。 */
export interface DigBoxPoint {
    longitude: number;
    latitude: number;
    height?: number;
}

export interface DigBoxOptions {
    /** 水平经度方向分格数，默认 1。 */
    columns?: number;
    /** 水平纬度方向分格数，默认 1。 */
    rows?: number;
    layers?: number;
    /** 顶部相对底面的高度（米）。 */
    height?: number;
    color?: string | Color;
    opacity?: number;
    width?: number;
    show?: boolean;
    /** 四个侧向边框（南/东/北/西）的独立显隐。 */
    frameVisibility?: Partial<Record<'south' | 'east' | 'north' | 'west', boolean>>;
    /** 边框颜色，默认跟随 color。 */
    frameColor?: string | Color;
    /** 高度标尺是否显示，默认 true。 */
    showHeightAxis?: boolean;
    /** 高度刻度文字是否显示，默认 true。可独立于坐标轴线控制。 */
    showHeightLabels?: boolean;
    /** 高度标尺刻度间隔（米），默认 3000。 */
    heightTickInterval?: number;
    /** 需要强调的高度层（米），默认 [4000, 4500]。 */
    highlightHeights?: number[];
    /** 强调层边框与标签颜色，默认红色。 */
    highlightColor?: string | Color;
}

export interface DigBoxSceneLike {
    primitives: Scene['primitives'];
    requestRender?: () => void;
}
