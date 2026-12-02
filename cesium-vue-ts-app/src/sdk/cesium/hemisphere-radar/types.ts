/** 半球雷达中心点，角度单位为度，高程单位为米。 */
export interface HemisphereRadarPosition {
    longitude: number;
    latitude: number;
    altitude?: number;
}

/** 单值表示球体，三元组依次表示东西、南北、垂直方向半径。 */
export type HemisphereRadarRadii = number | [x: number, y: number, z: number];

export type HemisphereRadarMaterialType = 'solid' | 'wave' | 'electric' | 'scroll';

export interface HemisphereRadarStyle {
    /** 外半径，单位：米。 */
    radii: HemisphereRadarRadii;
    /** 内半径，设置后生成空心雷达罩。 */
    innerRadii?: HemisphereRadarRadii;
    /** 锥角从局部向上轴开始计算，默认 0 度。 */
    minimumConeDegree?: number;
    /** 90 度表示上半球，默认 90 度。 */
    maximumConeDegree?: number;
    /** 水平方位裁剪起点，默认 0 度。 */
    minimumClockDegree?: number;
    /** 水平方位裁剪终点，默认 360 度。 */
    maximumClockDegree?: number;
    color?: string;
    opacity?: number;
    materialType?: HemisphereRadarMaterialType;
    /** 动态材质速度，默认 1。 */
    speed?: number;
    /** 动态材质条纹/波纹数量，默认 6。 */
    count?: number;
    fill?: boolean;
    outline?: boolean;
    outlineColor?: string;
    outlineOpacity?: number;
    subdivisions?: number;
    stackPartitions?: number;
    slicePartitions?: number;
}

export interface HemisphereRadarScanPlaneOptions {
    id?: string;
    show?: boolean;
    /** heading 绕本地垂直轴扫描；pitch 绕本地横轴扫描。 */
    axis?: 'heading' | 'pitch';
    /** 扫描起始角度。 */
    startAngle?: number;
    /** 往返扫描的最小角度，默认 0。 */
    minimumAngle?: number;
    /** 往返扫描的最大角度，heading 默认 360，pitch 默认 180。 */
    maximumAngle?: number;
    /** 扫描角速度，单位：度/秒。 */
    speed?: number;
    /** 扫描扇面宽度，单位：度，默认 3。 */
    width?: number;
    innerRadii?: HemisphereRadarRadii;
    minimumConeDegree?: number;
    maximumConeDegree?: number;
    color?: string;
    opacity?: number;
    outline?: boolean;
    outlineColor?: string;
}

export interface HemisphereRadarData {
    id: string;
    name?: string;
    position: HemisphereRadarPosition;
    style: HemisphereRadarStyle;
    scanPlanes?: HemisphereRadarScanPlaneOptions[];
    label?: boolean | string;
    properties?: Record<string, unknown>;
}

export interface HemisphereRadarUpdate {
    name?: string;
    position?: Partial<HemisphereRadarPosition>;
    style?: Partial<HemisphereRadarStyle>;
    scanPlanes?: HemisphereRadarScanPlaneOptions[];
    label?: boolean | string;
    properties?: Record<string, unknown>;
}

export interface HemisphereRadarSelectEvent {
    data: HemisphereRadarData;
    screenPosition: { x: number; y: number };
}

export interface HemisphereRadarLayerOptions {
    show?: boolean;
    opacity?: number;
    scanEnabled?: boolean;
    highlightColor?: string;
    onSelect?: (event: HemisphereRadarSelectEvent | undefined) => void;
    onContextMenu?: (event: HemisphereRadarSelectEvent) => void;
}

export interface HemisphereRadarDrawOptions {
    id?: string;
    name?: string;
    style?: Partial<HemisphereRadarStyle>;
    scanPlanes?: HemisphereRadarScanPlaneOptions[];
    label?: boolean | string;
    properties?: Record<string, unknown>;
}

export interface HemisphereRadarGeoJSONFeatureCollection {
    type: 'FeatureCollection';
    features: Array<{
        type: 'Feature';
        id: string;
        geometry: {
            type: 'Point';
            coordinates: [number, number, number];
        };
        properties: {
            name?: string;
            style: HemisphereRadarStyle;
            scanPlanes?: HemisphereRadarScanPlaneOptions[];
            label?: boolean | string;
            attributes?: Record<string, unknown>;
        };
    }>;
}
