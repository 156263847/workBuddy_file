/**
 * 自动站图层（点位数据）的类型定义。
 *
 * 图层按「要素数值 + 站点名」渲染自动气象站（AWS）点位，降雨（如 PRE_1h）只是
 * 其中一个可选要素。要素值与图例在创建图层时传入，解析器只负责把接口记录转成点位。
 *
 * 按相机到点位的距离分四级显示：
 * - 过远：全部隐藏；
 * - 远景：仅圆角数值标签（背景按图例分级）；
 * - 中景：圆角数值标签 + 下方站点名；
 * - 近景：黑边圆点 + 右侧「数值 换行 站点名」。
 */

/** 自动站点位数据。 */
export interface AutoStationPoint {
    longitude: number;
    latitude: number;
    value: number;
    /** 站点名称，近景展示在数值下方、中景展示在圆角标签下方。 */
    name?: string;
}

/** 要素图例：value[i] 为第 i 档上界，颜色与阈值一一对应。 */
export interface AutoStationLegend {
    /** 分级阈值（升序）。value < value[i] 时使用 colors[i]，超出末档继续使用 colors 最后一色。 */
    value: number[];
    /** 与阈值一一对应的颜色。 */
    colors: string[];
}

/** 文字样式：字体大小、粗细、填充色与描边（均支持透明度）。 */
export interface AutoStationTextStyle {
    /** 字号（像素）。 */
    fontSize?: number;
    /** 字体粗细，默认 normal。 */
    fontWeight?: number | string;
    /** 文字填充色。 */
    color?: string;
    /** 文字填充色透明度 0~1，默认 1。 */
    colorOpacity?: number;
    /** 文字描边色。 */
    outlineColor?: string;
    /** 文字描边色透明度 0~1，默认 1。 */
    outlineOpacity?: number;
    /** 文字描边宽度（0 表示无描边）。 */
    outlineWidth?: number;
}

/** 自动站图层配置项。 */
export interface AutoStationLayerOptions {
    /** 是否显示，默认 true。 */
    visible?: boolean;
    /** 要素图例，默认使用 1/10/25/50/100 五级降水图例。 */
    legend?: AutoStationLegend;
    /** 相机到点位的切换距离（米）：小于该距离使用近景样式（圆点 + 数值换行站名），默认 25000（25km）。 */
    switchDistance?: number;
    /** 远景站名显示距离（米）：小于该距离时圆角标签下方显示站名，大于则只显示圆角标签，默认 90000（90km）。 */
    nameDistance?: number;
    /** 全部隐藏的最大距离（米）：超过该距离不显示任何样式，默认 540000（540km）。 */
    maxDistance?: number;
    /** 初始站点数据。 */
    points?: AutoStationPoint[];
    /** 数值格式化函数，默认保留两位有效小数（自动去除末尾 0）。 */
    formatValue?: (value: number) => string;
    /** 圆角标签内数值文字样式（默认 13px 加粗，颜色按背景亮度自动黑/白）。 */
    pillText?: AutoStationTextStyle;
    /** 圆角标签下方站名样式（默认 12px，白字深描边）。 */
    farName?: AutoStationTextStyle;
    /** 近景数值样式（第一行，默认 14px）。 */
    nearValue?: AutoStationTextStyle;
    /** 近景站名样式（第二行，默认 12px）。 */
    nearName?: AutoStationTextStyle;
}

/** 可运行时更新的样式配置。 */
export type AutoStationLayerStyleOptions = Pick<
    AutoStationLayerOptions,
    'pillText' | 'farName' | 'nearValue' | 'nearName'
>;

