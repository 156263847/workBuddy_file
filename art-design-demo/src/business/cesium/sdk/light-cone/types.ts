import type { Cartesian2 } from 'cesium';

/** 光锥锚点，使用 WGS84 经纬度与椭球高。 */
export interface LightConePosition {
    longitude: number;
    latitude: number;
    /** 锥体底面高程，单位：米，默认 0。 */
    height?: number;
}

/** 相机与光锥之间的可见距离范围。 */
export interface LightConeDistanceDisplayCondition {
    near?: number;
    far?: number;
}

export interface LightConeHighlightStyle {
    /** hover 为悬浮高亮，click 为单击选中高亮。 */
    event?: 'hover' | 'click';
    color?: string;
}

/** 光锥样式，长度单位均为米。 */
export interface LightConeStyle {
    color?: string;
    opacity?: number;
    radius?: number;
    height?: number;
    slices?: number;
    distanceDisplayCondition?: LightConeDistanceDisplayCondition;
    /** false 可关闭图层默认高亮。 */
    highlight?: LightConeHighlightStyle | false;
}

/** 单个光锥业务数据。 */
export interface LightConeData {
    id: string;
    name?: string;
    position: LightConePosition;
    style?: LightConeStyle;
    show?: boolean;
    properties?: Record<string, unknown>;
}

export interface LightConeEvent {
    data: LightConeData;
    screenPosition: Cartesian2;
}

export interface LightConeLayerOptions {
    style?: LightConeStyle;
    show?: boolean;
    opacity?: number;
    onClick?: (event: LightConeEvent | undefined) => void;
    onHoverChange?: (event: LightConeEvent | undefined) => void;
    onContextMenu?: (event: LightConeEvent | undefined) => void;
}

/** 下一次地图单击创建光锥时采用的初始数据。 */
export interface LightConeDrawOptions {
    id?: string;
    name?: string;
    style?: LightConeStyle;
    properties?: Record<string, unknown>;
}

export type LightConePatch = Partial<Omit<LightConeData, 'id' | 'position' | 'style'>> & {
    position?: Partial<LightConePosition>;
    style?: LightConeStyle;
};

/** 可持久化的光锥集合格式。 */
export interface LightConeCollection {
    type: 'LightConeCollection';
    version: 1;
    data: LightConeData[];
}
