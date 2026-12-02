/** Mars3D CloudPrimitive 兼容的位置参数：[经度, 纬度, 椭球高]。 */
export type CloudPrimitivePosition = readonly [longitude: number, latitude: number, height: number];

/** 单团积云显示参数，与 Cesium CumulusCloud / Mars3D CloudPrimitive 语义一致。 */
export interface CloudPrimitiveOptions {
    /** 云团中心位置。 */
    position: CloudPrimitivePosition;
    /** 云广告牌宽度（米），默认 5500。 */
    scaleX?: number;
    /** 云广告牌高度（米），默认 1000。 */
    scaleY?: number;
    /** 云体形状包围椭球 X 半径，默认 50。 */
    maximumSizeX?: number;
    /** 云体形状包围椭球 Y 半径，默认 15。 */
    maximumSizeY?: number;
    /** 云体形状包围椭球 Z 半径，默认 13。 */
    maximumSizeZ?: number;
    /** 云截面深度，推荐 0.2~0.7，默认 0.3。 */
    slice?: number;
    /** 亮度，0~1，默认 1。 */
    brightness?: number;
    /** 透明度，0~1，默认 1。 */
    opacity?: number;
    /** 噪声细节，推荐 8/16/32，默认 16。 */
    noiseDetail?: number;
    /** 是否初始显示，默认 true。 */
    show?: boolean;
}
