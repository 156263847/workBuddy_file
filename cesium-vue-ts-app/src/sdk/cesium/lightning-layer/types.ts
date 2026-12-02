import type { Color } from 'cesium';

/** 圆形雷击区域：中心经纬度 + 半径（米）。 */
export interface LightningCircle {
    type: 'circle';
    lon: number;
    lat: number;
    radius: number;
}

/** 矩形雷击区域：经纬度包围盒。 */
export interface LightningBBox {
    type: 'bbox';
    minLon: number;
    minLat: number;
    maxLon: number;
    maxLat: number;
}

/** 雷击区域：圆形或经纬度矩形二选一。 */
export type LightningRegion = LightningCircle | LightningBBox;

/** 一次雷击的起止点与业务侧联动所需信息。 */
export interface LightningStrikeInfo {
    /** 云底起点（经纬度 + 高度）。 */
    start: { lon: number; lat: number; height: number };
    /** 地面落点（经纬度 + 高度）。 */
    end: { lon: number; lat: number; height: number };
    /** 相机到落点的距离（米），业务层可按 distance / 343 计算雷声延迟。 */
    distance: number;
    intensity: number;
    timestamp: number;
}

/**
 * 闪电图层的配置项。
 *
 * 主通道是程序化生成的折线几何（中点位移/分形噪声 + 递归分支），
 * 以屏幕空间恒定像素宽度的发光带状三角形绘制；环境补光由 PostProcessStage 完成。
 */
export interface LightningLayerOptions {
    /** 是否显示，默认 true。 */
    visible?: boolean;
    /** 雷击区域；不传时默认以当前相机经纬度为中心、边长约 6000 米的矩形区域。 */
    region?: LightningRegion | null;
    /** 云底高度（米，相对椭球面）：闪电起点，默认 1500。 */
    cloudBaseHeight?: number;
    /** 落点高度（米，相对椭球面），默认 0。 */
    groundHeight?: number;
    /** 单次雷击的闪电条数（1~3），默认 1。 */
    boltCount?: number;
    /** 主通道折线分段数，默认 96。 */
    segments?: number;
    /** 折线抖动强度 0~1，默认 0.35。 */
    jitter?: number;
    /** 分支递归深度，默认 1。 */
    branchDepth?: number;
    /** 每层的分支数量，默认 3。 */
    branches?: number;
    /** 核心通道线宽（像素），默认 1.8。 */
    thickness?: number;
    /** 外层光晕总宽度（像素），默认 26。 */
    glowWidth?: number;
    /** 核心颜色，默认冷白 rgb(242, 247, 255)。 */
    color?: string | Color;
    /** 光晕颜色，默认蓝色 rgb(0, 94, 255)。 */
    glowColor?: string | Color;
    /** 闪电亮度 0~1，默认 1。 */
    intensity?: number;
    /** 平均触发频率（次/秒），0 表示只手动触发，默认 0.15。 */
    frequency?: number;
    /** 单次雷击的回击次数（2~4），默认 3。 */
    returnStrokes?: number;
    /** 单次回击的亮度包络时长（秒），默认 0.16。 */
    strikeDuration?: number;
    /** 全屏环境补光强度 0~1，0 表示关闭，默认 0.35。 */
    screenFlash?: number;
    /** 环境补光半径（像素），默认 900。 */
    screenFlashRadius?: number;
    /** 全屏补光开始衰减的近距离（米）：落点在此距离以内为全量补光，默认 2000。 */
    screenFlashNear?: number;
    /** 全屏补光完全消失的远距离（米）：落点超过此距离时屏幕不闪，默认 9000。 */
    screenFlashFar?: number;
    /** 距离渐隐半径（米），默认 40000。 */
    fadeDistance?: number;
    /** 每次雷击（主回击开始）时的回调，用于播放雷声等联动。 */
    onStrike?: (info: LightningStrikeInfo) => void;
}

/** 闪电图层的运行时状态快照。 */
export interface LightningLayerState {
    visible: boolean;
    region: LightningRegion;
    cloudBaseHeight: number;
    groundHeight: number;
    boltCount: number;
    segments: number;
    jitter: number;
    branchDepth: number;
    branches: number;
    thickness: number;
    glowWidth: number;
    color: Color;
    glowColor: Color;
    intensity: number;
    frequency: number;
    returnStrokes: number;
    strikeDuration: number;
    screenFlash: number;
    screenFlashRadius: number;
    screenFlashNear: number;
    screenFlashFar: number;
    fadeDistance: number;
}
