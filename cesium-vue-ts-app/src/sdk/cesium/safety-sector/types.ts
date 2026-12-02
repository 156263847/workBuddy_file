import type { Color } from 'cesium';

/** 后端接口常见的数值形态，归一化后统一转换为 number。 */
export type SafetySectorNumeric = number | string;

export interface SafetySectorCenterInput {
    longitude: SafetySectorNumeric;
    latitude: SafetySectorNumeric;
    altitude?: SafetySectorNumeric;
    code?: string;
}

export interface SafetySectorInput {
    id?: string | number;
    areaCode?: string;
    code?: string;
    tool?: string;
    minElevation: SafetySectorNumeric;
    maxElevation: SafetySectorNumeric;
    startAzimuth: SafetySectorNumeric;
    endAzimuth: SafetySectorNumeric;
}

export interface SafetySectorTracePointInput {
    targetX: SafetySectorNumeric;
    elevationAngle: SafetySectorNumeric;
}

/** 弹窗/接口数据传给图层的原始数据。 */
export interface SafetySectorDataInput {
    center: SafetySectorCenterInput;
    equipmentType?: string;
    sectors?: SafetySectorInput[];
    cannonTrace?: SafetySectorTracePointInput[];
    rocketTrace?: SafetySectorTracePointInput[];
}

export interface SafetySectorCenter {
    longitude: number;
    latitude: number;
    altitude: number;
    code?: string;
}

export interface SafetySector {
    id: string;
    areaCode?: string;
    code?: string;
    tool?: string;
    minElevation: number;
    maxElevation: number;
    startAzimuth: number;
    endAzimuth: number;
}

export interface SafetySectorTracePoint {
    distance: number;
    elevation: number;
}

/** 图层内部使用的、已完成校验和数值转换的数据。 */
export interface SafetySectorData {
    center: SafetySectorCenter;
    equipmentType: string;
    sectors: SafetySector[];
    cannonTrace: SafetySectorTracePoint[];
    rocketTrace: SafetySectorTracePoint[];
}

export interface SafetySectorStyle {
    sectorColor?: string | Color;
    sectorOpacity?: number;
    sectorOutlineColor?: string | Color;
    sectorOutlineWidth?: number;
    labelColor?: string | Color;
    labelFont?: string;
}

export interface SafetySectorLayerOptions extends SafetySectorStyle {
    show?: boolean;
    /** 无弹道数据时的射界半径，单位：米。 */
    fallbackRadius?: number;
    /** 距离标尺刻度，单位：米。默认 1km 至 10km。 */
    scaleDistances?: number[];
    idPrefix?: string;
}
