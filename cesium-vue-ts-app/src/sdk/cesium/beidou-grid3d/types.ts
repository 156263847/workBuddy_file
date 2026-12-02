import type { Color } from 'cesium';
import type { GeographicGridLevel } from '../grid/grid-code';

/** 单个 3D 网格单元（体素）数据。 */
export interface BeidouGrid3DCell {
    /** 西边界经度（度）。 */
    west: number;
    /** 南边界纬度（度）。 */
    south: number;
    /** 东边界经度（度）。 */
    east: number;
    /** 北边界纬度（度）。 */
    north: number;
    /** 底部高程（米，椭球高）。 */
    bottom: number;
    /** 顶部高程（米，椭球高）。 */
    top: number;
    /** 单元颜色，缺省使用图层全局颜色。 */
    color?: string | Color;
}

/** 自动级别 LOD 区间：相机距地面高度区间 → 网格级别。 */
export interface BeidouGrid3DLevelRange {
    level: GeographicGridLevel;
    /** 区间下界（含，米）。 */
    heightMin: number;
    /** 区间上界（不含，米；Infinity 表示无上限）。 */
    heightMax: number;
}

/** 点选回调信息。 */
export interface BeidouGrid3DPickInfo {
    /** 实例索引。 */
    index: number;
    /** 完整编码：九级编码 + H 层号（如 592EE3717H1）。 */
    code: string;
    /** 高度层号（1 起）。 */
    layer: number;
    /** 体素数据。 */
    cell: BeidouGrid3DCell;
}

/** 网格重建完成信息。 */
export interface BeidouGrid3DCellsInfo {
    /** 实例总数。 */
    cellCount: number;
    /** 覆盖列数。 */
    columns: number;
    /** 覆盖行数。 */
    rows: number;
    /** 重建耗时（毫秒）。 */
    elapsedMs: number;
}

/** 屏幕空间线框样式。 */
export interface BeidouGrid3DWireframeOptions {
    /** 是否绘制线框，默认 false。 */
    show?: boolean;
    /** 线框颜色，默认与网格颜色一致。 */
    color?: string | Color;
    /** 线框透明度 0~1，默认 1（不透明）。 */
    opacity?: number;
    /** 线框宽度（像素），屏幕空间恒定宽度，默认 1。 */
    width?: number;
    /** 线框可见距离（米），超过后线框片段被丢弃，默认 5000。 */
    visibleDistance?: number;
}

export interface BeidouGrid3DOptions {
    /** 全局网格颜色，默认白色。 */
    color?: string | Color;
    /** 全局透明度 0~1，乘到每个单元颜色上，默认 0.6。 */
    opacity?: number;
    /** 线框样式。 */
    wireframe?: BeidouGrid3DWireframeOptions;
    /** 初始显隐状态，默认 true。 */
    show?: boolean;
    // ── 集成控制（提供 level 即启用内置九级规则，构造 cells 参数将被忽略） ──
    /** 对齐的九级级别，默认 4。 */
    level?: GeographicGridLevel;
    /** 聚合格倍数（每个体素覆盖 multiplier × multiplier 个基准格），默认 1。 */
    multiplier?: number;
    /** 按相机距地面高度自动切级（手动模式生效），默认 false。 */
    autoLevel?: boolean;
    /** 跟随相机视域更新覆盖范围，默认 false。 */
    followView?: boolean;
    /** 自动级别 LOD 区间表，默认 DEFAULT_BEIDOU_GRID_LEVEL_RANGES。 */
    levelRanges?: BeidouGrid3DLevelRange[];
    /** 手动模式中心，默认 { longitude: 116.4, latitude: 39.9 }。 */
    center?: { longitude: number; latitude: number };
    /** 手动模式列数，默认 5。 */
    columns?: number;
    /** 手动模式行数，默认 5。 */
    rows?: number;
    /** 跟随视域列数上限，默认 60。 */
    maxFollowColumns?: number;
    /** 跟随视域列数下限，默认 3。 */
    minFollowColumns?: number;
    /** 底面抬升（米，椭球高），默认 0。 */
    baseElevation?: number;
    /** 每层层高（米），默认 100。 */
    layerHeight?: number;
    /** 总层数，默认 1。 */
    totalLayers?: number;
    /** 展示高度层号（1 起），默认 [1]。 */
    displayLayers?: number[];
    /** 视锥剔除：只显示视锥内体素，默认 true。 */
    frustumCulling?: boolean;
    /** 点选体素高亮（左键切换），默认 false。 */
    pickEnabled?: boolean;
    /** 显示体素编码标签，默认 false。 */
    showCodes?: boolean;
    /**
     * 编码标签最大数量：超出后按展示层均分预算、层内等步长抽稀，
     * 标签仍均匀覆盖整个网格范围。默认 1000；<=0 表示不限制。
     * LabelCollection 对每个标签每帧做屏幕空间计算，体素上万时
     * 全量标签会拖垮帧率，务必保持合理上限。
     */
    maxCodeLabels?: number;
    /** 编码标签颜色，默认白色。 */
    codeColor?: string | Color;
    /** 点选高亮颜色，默认 #ff9500。 */
    highlightColor?: string | Color;
    /** 选中体素固定填充透明度，默认 0.2。 */
    selectedOpacity?: number;
    /** 级别切换回调。 */
    onLevelChange?: (level: GeographicGridLevel) => void;
    /** 点选回调（再次点击取消时为 undefined）。 */
    onPick?: (info: BeidouGrid3DPickInfo | undefined) => void;
    /** 网格重建完成回调。 */
    onCellsUpdated?: (info: BeidouGrid3DCellsInfo) => void;
    /** 可见实例数变化回调（视锥剔除后）。 */
    onVisibilityUpdated?: (visible: number) => void;
}

/** 场景最小类型（Cesium Scene 的 requestRender 接口子集）。 */
export interface SceneLike {
    requestRender(): void;
}
