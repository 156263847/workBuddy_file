/**
 * WmcsContextMenu — Viewer 全局右键菜单（context-menu）。
 *
 * 右键地球任意位置弹出菜单，菜单项（复制/删除为动态项，置顶显示）：
 *   1. 复制属性         — 仅右键选中坐标点位时显示，复制其经纬度与高程；
 *   2. 删除当前图层     — 仅右键选中标绘图形或坐标点位时显示，只删除选中的内容；
 *   3. 查看位置         — 点击在右键位置创建一个点位，并在点位上方标注
 *                          经纬度与高程，同时触发 onViewCoordinate；
 *   4. 态势标绘         — 二级菜单（右侧带 ▸ 箭头指示），列出全部标绘图形，
 *                          点击后进入对应图形的鼠标绘制模式，默认 FineArrow；
 *   5. 图上测量         — 二级菜单：测距 / 测面 / 标点 / 标线 / 标面，
 *                          绘制期间右击结束（不弹菜单）；
 *   6. 图上标注         — 二级菜单：指示线文本 / 纯文本，点击弹出确认窗录入文本（与高度），
 *                          生成地面到指定高度的竖直线并标注文本，或纯文本标注；
 *   7. 历史标绘         — 二级菜单：外部传入的导出标绘 JSON（historyPlots），点击加载展示，可多个叠加；
 *   8. 导出JSON         — 将查看位置、图上测量、图上标注、态势标绘全部内容合并导出为 JSON 并下载到本地；
 *   9. 一键清除         — 清除本菜单创建的标绘图形、图上测量、图上标注与坐标点位，
 *                          并同时关闭标绘绘制功能；不影响其他业务图层。
 *
 * 业务方可通过 options.customItems 追加自定义菜单项（插入在态势标绘之后），
 * 回调参数携带右键位置坐标；菜单 DOM 自动定位、防溢出、点击外部关闭。
 */
import * as Cesium from 'cesium';
import {
    Cartesian2,
    Cartographic,
    defined,
    ScreenSpaceEventHandler,
    ScreenSpaceEventType,
    Viewer
} from 'cesium';
import {
    PLOT_SHAPE_LABELS,
    PLOT_SHAPE_NAMES,
    PlotDrawer,
    type PlotDrawerOptions,
    type PlotShapeName
} from '../plot';
import { DrawTool, type DrawResult, type DrawToolOptions } from '../draw-tool';
import {
    WmcsDraggablePointer,
    type DraggablePointerOptions,
    type DraggablePointerState
} from './draggable-pointer';
// 「此处标绘」在地图上生成的定位图标（上圆下尖图钉 PNG，见 src/assets/marker-here.png）。
import markerHereUrl from '../assets/marker-here.png';

/** 右键位置坐标（WGS84）。 */
export interface ContextMenuCoordinate {
    longitude: number;
    latitude: number;
    height: number;
}

/** 自定义右键菜单项。 */
export interface WmcsContextMenuItem {
    /** 唯一标识（建议业务方自行维护）。 */
    key: string;
    /** 菜单文案。 */
    label: string;
    /** 可选图标（SVG 字符串，14px 视图，stroke 继承 currentColor）。 */
    icon?: string;
    /** 点击回调，参数为右键位置的 WGS84 坐标（未命中地球表面时为 null）。 */
    action: (coordinate: ContextMenuCoordinate | null) => void;
}

/** 菜单动作类型。 */
export type WmcsContextMenuActionType =
    | 'view-coordinate' // 查看位置
    | 'select-shape'    // 选择标绘图形
    | 'copy-coordinate' // 复制属性
    | 'remove-current'  // 删除当前图层
    | 'draw-tool'       // 图上测量（测距/测面/标点/标线/标面）
    | 'annotation'      // 图上标注（指示线文本/纯文本）
    | 'export-json'     // 导出 JSON
    | 'history-plot'    // 历史标绘（导入外部标绘 JSON）
    | 'history-route'   // 历史航线项（外部历史航线列表数据）
    | 'play-animation'  // 动画模拟（态势标绘生长动画）
    | 'clear-all'       // 一键清除
    | 'custom';         // 自定义菜单项

/** 图上测量子菜单动作。 */
export type WmcsContextMenuDrawAction = 'distance' | 'area' | 'point' | 'line' | 'polygon';

/** 图上标注子菜单动作。 */
export type WmcsContextMenuAnnotationAction = 'indicator-text' | 'plain-text';

/** 导出/导入的标绘场景数据（JSON 结构）。 */
export interface WmcsSceneData {
    version: number;
    /** 查看位置点位。 */
    viewPoints: ContextMenuCoordinate[];
    /** 图上测量结果。 */
    drawResults: { type: 'point' | 'polyline' | 'polygon'; positions: ContextMenuCoordinate[] }[];
    /** 图上标注（指示线文本/纯文本）。 */
    annotations: { type: WmcsContextMenuAnnotationAction; longitude: number; latitude: number; height: number; text: string; lineHeight: number }[];
    /** 态势标绘图形。 */
    plotShapes: { shapeName: PlotShapeName; points: ContextMenuCoordinate[] }[];
}

/** 历史标绘项（外部传入的导出的标绘 JSON，点击加载展示，可多个叠加）。 */
export interface WmcsHistoryPlotItem {
    /** 唯一标识。 */
    key: string;
    /** 菜单文案。 */
    label: string;
    /** 导出的标绘 JSON（字符串或对象）。 */
    json: string | WmcsSceneData;
}

/** 历史航线项（外部传入，列表展示；点击时经 onMenuAction 带回 key/分组/业务数据）。 */
export interface WmcsHistoryRouteItem {
    /** 唯一标识。 */
    key: string;
    /** 菜单文案。 */
    label: string;
    /** 历史航线 GeoJSON（FeatureCollection，LineString 要素），点击时 SDK 会解析并绘制。 */
    data?: WmcsHistoryRouteData | string;
}

/** 历史航线 LineString 要素。 */
export interface WmcsHistoryRouteLineFeature {
    type: 'Feature';
    geometry: {
        type: 'LineString';
        /** [经度, 纬度] 或 [经度, 纬度, 高程] 点数组。 */
        coordinates: number[][];
    };
    properties?: {
        casesName?: string;
        flyIndex?: number;
        times?: Record<string, string>;
        /** 可选线条颜色（CSS 颜色字符串）；未提供时 SDK 使用固定红色。 */
        color?: string;
        [key: string]: unknown;
    };
}

/** 历史航线 GeoJSON 数据（FeatureCollection）。 */
export interface WmcsHistoryRouteData {
    type: 'FeatureCollection';
    features: WmcsHistoryRouteLineFeature[];
}

/** 历史航线分组：外部数据按云型/场景分组传入（如层状云、对流云、局地），组内为方向等航线项。 */
export interface WmcsHistoryRouteGroup {
    /** 分组名称。 */
    label: string;
    /** 该分组下的历史航线。 */
    routes: WmcsHistoryRouteItem[];
}

/** 图上标注记录（实体组 + 导出/导入元数据）。 */
interface AnnotationEntry {
    entities: Cesium.Entity[];
    meta: {
        type: WmcsContextMenuAnnotationAction;
        coordinate: ContextMenuCoordinate;
        text: string;
        height: number;
    };
}

/** 历史航线 Primitive 记录（一键清除/销毁时统一清理）。 */
interface HistoryRouteEntry {
    groupLabel: string;
    key: string;
    primitive: Cesium.GroundPolylinePrimitive;
    /** 每条 LineString 的关键点（屏幕投影命中检测用）。 */
    lines: Cesium.Cartesian3[][];
}

/** 菜单动作回调参数。 */
export interface WmcsContextMenuAction {
    /** 动作类型。 */
    type: WmcsContextMenuActionType;
    /** 右键位置坐标（view-coordinate / copy-coordinate / remove-current / clear-all / custom 时携带）。 */
    coordinate?: ContextMenuCoordinate | null;
    /** 标绘图形名（select-shape 时携带）。 */
    shape?: PlotShapeName;
    /** 自定义菜单项 key（custom 时携带）。 */
    key?: string;
    /** 删除的对象类型（remove-current 时）：shape=态势标绘图形，point=坐标点位，draw=图上测量，history-route=历史航线。 */
    removed?: 'shape' | 'point' | 'draw' | 'annotation' | 'history-route';
    /** 图上测量子菜单动作（draw-tool 时携带）。 */
    drawAction?: WmcsContextMenuDrawAction;
    /** 图上标注子菜单动作（annotation 时携带）。 */
    annotationAction?: WmcsContextMenuAnnotationAction;
    /** 历史标绘项 key（history-plot 时携带）。 */
    historyKey?: string;
    /** 历史航线项 key（history-route 时携带）。 */
    historyRouteKey?: string;
    /** 历史航线分组名（history-route 时携带）。 */
    historyRouteGroup?: string;
    /** 历史航线项外部业务数据（history-route 时携带）。 */
    historyRouteData?: unknown;
}

/** 坐标点位记录（实体 + 坐标），供复制与单独删除。 */
interface ViewPointEntry {
    entity: Cesium.Entity;
    coordinate: ContextMenuCoordinate;
}

export interface WmcsContextMenuOptions {
    /** 是否显示「查看位置」，默认 true。 */
    enableCoordinate?: boolean;
    /** 是否显示「态势标绘」二级菜单，默认 true。 */
    enablePlot?: boolean;
    /** 是否显示「航线绘制」二级菜单（八字形等航线图形），默认 true。 */
    enableRoutePlot?: boolean;
    /** 是否显示「图上测量」二级菜单（测距/测面/标点/标线/标面），默认 true。 */
    enableDrawTool?: boolean;
    /** 是否显示「图上标注」二级菜单（指示线文本/纯文本），默认 true。 */
    enableAnnotation?: boolean;
    /** 是否显示「历史标绘」二级菜单（外部传入的导出标绘 JSON），默认 true。 */
    enableHistoryPlots?: boolean;
    /** 是否显示「导出JSON」，默认 true。 */
    enableExportJson?: boolean;
    /** 历史标绘项（外部传入的导出标绘 JSON，点击后加载展示，可同时展示多个）。 */
    historyPlots?: WmcsHistoryPlotItem[];
    /** 历史航线分组（外部传入，航线绘制「历史航线」子菜单按组展示，如层状云/对流云/局地下的方向航线）。 */
    historyRoutes?: WmcsHistoryRouteGroup[];
    /** 导出 JSON 回调（导出后触发，供宿主另存到服务端/本地目录，如 playground）。 */
    onExport?: (data: WmcsSceneData) => void;
    /** 是否显示「一键清除」，默认 true。 */
    enableClear?: boolean;
    /** 是否显示「动画模拟」（对已绘制的态势标绘图形播放生长动画），默认 true。 */
    enableGrowthAnimation?: boolean;
    /** 标绘默认图形，默认 FineArrow。 */
    defaultShape?: PlotShapeName;
    /** 标绘绘制器选项（样式、分步提示等）。 */
    plot?: Omit<PlotDrawerOptions, 'defaultShape' | 'drawEnabled' | 'onDrawEnd'>;
    /** 图上测量工具选项（实体样式）。 */
    drawToolOptions?: DrawToolOptions;
    /** 查看坐标回调，未命中地球表面时坐标为 null。 */
    onViewCoordinate?: (coordinate: ContextMenuCoordinate | null) => void;
    /** 标绘绘制结束回调。 */
    onDrawEnd?: (shape: PlotShapeName, points?: any) => void;
    /** 自定义菜单项（插入在态势标绘之后、一键清除之前）。 */
    customItems?: WmcsContextMenuItem[];
    /** 菜单动作回调：点击任一菜单功能时触发，外部可据此判断点击了哪些内容。 */
    onMenuAction?: (event: WmcsContextMenuAction) => void;
    /** 是否启用默认可拖动标杆，默认 true。 */
    enableDraggablePointer?: boolean;
    /** 可拖动标杆配置；传 false 可关闭默认标杆。 */
    draggablePointer?: DraggablePointerOptions | false;
    /** 标杆拖动后的状态回调。 */
    onDraggablePointerChange?: (state: DraggablePointerState) => void;
}

const MENU_CLASS = 'wmcs-context-menu';
const SUBMENU_CLASS = 'wmcs-context-menu-sub';
const MENU_ITEM_CLASS = 'wmcs-context-menu-item';
const INFO_CLASS = 'wmcs-context-menu-info';

/** 菜单项悬停/激活高亮背景（参考样式：亮蓝）。 */
const MENU_ITEM_HOVER_BG = 'rgba(56, 130, 245, 0.92)';
/** 菜单图标颜色（浅蓝）。 */
const MENU_ICON_COLOR = 'rgba(147, 197, 253, 0.95)';

/** 菜单图标（14px，stroke 继承 currentColor）。 */
const ICON_PIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-5.2-7-11a7 7 0 1 1 14 0c0 5.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.4"/></svg>';
const ICON_PENCIL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3l4 4L8 20l-5 1 1-5L17 3z"/></svg>';
const ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5"/></svg>';
const ICON_REMOVE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const ICON_COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="1.5"/><path d="M5 15h-.5A1.5 1.5 0 0 1 3 13.5v-8A1.5 1.5 0 0 1 4.5 4h8A1.5 1.5 0 0 1 14 5.5V6"/></svg>';
// ── 图上测量图标 ──────────────────────────────────────────────────────
const ICON_LAYERS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/><path d="M3 18l9 5 9-5"/></svg>';
const ICON_RULER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h10M18 16h-4"/><circle cx="4" cy="8" r="1.8" fill="currentColor" stroke="none"/><circle cx="18" cy="16" r="1.8" fill="currentColor" stroke="none"/><path d="M4 8l10 8" stroke-dasharray="3 3"/></svg>';
const ICON_AREA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8.5 6.2-3.2 9.8H6.7L3.5 9.2z"/><path d="M12 3v17M3.5 9.2h17" opacity="0.55"/></svg>';
const ICON_MARK_POINT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-5.2-7-11a7 7 0 1 1 14 0c0 5.8-7 11-7 11z"/></svg>';
const ICON_MARK_LINE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18L9 9l5 6 6-9"/></svg>';
const ICON_MARK_POLYGON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8.5 6.2-3.2 9.8H6.7L3.5 9.2z"/></svg>';
const ICON_CHEVRON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
// 动画模拟（态势标绘生长动画）图标：播放三角 + 脉冲。
const ICON_ANIMATE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/><path d="M4 8v8" stroke-width="2.4"/></svg>';
// ── 图上标注图标 ──────────────────────────────────────────────────────
// 主菜单「图上标注」：标签。
const ICON_ANNOTATION = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13l-7 7-9-9V4h7z"/><circle cx="8.5" cy="8.5" r="1.5"/></svg>';
// 指示线文本：地面到高度的竖直线 + 顶端文本。
const ICON_ANNOTATION_LINE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V5"/><path d="M12 5l-4 4M12 5l4 4"/><path d="M6 16h12"/></svg>';
// 纯文本：T 形文本标注。
const ICON_ANNOTATION_TEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 5h10"/><path d="M12 5v14"/></svg>';
// ── 导出JSON / 历史标绘图标 ──────────────────────────────────────────
// 历史标绘：时钟 + 回拨箭头。
const ICON_HISTORY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>';
// 导出 JSON：向下箭头出容器。
const ICON_EXPORT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="M8 11l4 4 4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>';

// ── 标绘图形图标（子菜单，箭头类按图形特征区分） ────────────────────────
const ICON_FINE_ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h12"/><path d="M12 5l8 7-8 7z" fill="currentColor" stroke="none"/></svg>';
const ICON_ATTACK_ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h9"/><path d="M8 8l3-3M8 16l3 3"/><path d="M9 5l9 7-9 7z" fill="currentColor" stroke="none"/></svg>';
const ICON_SWALLOW_ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12l5 5M3 12l5-5"/><path d="M8 12h5"/><path d="M12 5l8 7-8 7z" fill="currentColor" stroke="none"/></svg>';
const ICON_SQUAD_ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h11M3 16h11"/><path d="M10 3.5l8 8.5-8 8.5z" fill="currentColor" stroke="none"/></svg>';
const ICON_SWALLOW_SQUAD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12l4 4M3 12l4-4"/><path d="M8 8h5M8 16h5"/><path d="M10 3.5l8 8.5-8 8.5z" fill="currentColor" stroke="none"/></svg>';
const ICON_ASSAULT_ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h9" stroke-width="3"/><path d="M13 5l7 7-7 7" stroke-width="2.4"/></svg>';
const ICON_DOUBLE_ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16"/><path d="M12 4l8 8-8 8"/><path d="M12 20l8-8-8-8"/></svg>';
const ICON_LINE_ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h14"/><path d="M13 6l6 6-6 6"/></svg>';
const ICON_CURVED_ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17Q11 3 17 9"/><path d="M11 5l6 4-6 4"/></svg>';
const ICON_CURVE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17Q12 3 21 9"/></svg>';
const ICON_FREEHAND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12c3-6 5 6 8 0s5 6 8 0"/></svg>';
const ICON_POLYGON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8.5 6.2-3.2 9.8H6.7L3.5 9.2z"/></svg>';
const ICON_RECT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="6" width="16" height="12" rx="1"/></svg>';
const ICON_TRIANGLE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4l8 15H4z"/></svg>';
const ICON_CIRCLE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/></svg>';
const ICON_ELLIPSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="12" rx="9" ry="6"/></svg>';
const ICON_LUNE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4a8.5 8.5 0 1 0 0 16 7.5 7.5 0 0 1 0-16z"/></svg>';
const ICON_GATHER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8.5" cy="9.5" r="2.2"/><circle cx="15.5" cy="9.5" r="2.2"/><circle cx="12" cy="16.5" r="2.2"/></svg>';
const ICON_EIGHT_SHAPE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l8 6-8 6M20 6l-8 6 8 6"/></svg>';
// 几字形航线：双段折线航线占位图标。
const ICON_JI_SHAPE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4c1.5 6 .5 11 4 14 2.2 1.9 5.5 1.3 10-1"/><path d="M19 6c-1.3 2.5-2.6 4.3-5 6" opacity="0.6"/></svg>';
// 主菜单「航线绘制」：纸飞机。
const ICON_ROUTE_PLAN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/></svg>';

/** 解析外部历史航线数据：对象直接使用；字符串按 URL 抓取或 JSON 解析。 */
async function resolveHistoryRouteData(
    data: string | WmcsHistoryRouteData | undefined
): Promise<WmcsHistoryRouteData | null> {
    if (typeof data === 'string') {
        const trimmed = data.trim();
        const looksLikeUrl = /^(https?:)?\/\//.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../');
        if (looksLikeUrl) {
            try {
                const resp = await fetch(trimmed);
                if (!resp.ok) return null;
                return (await resp.json()) as WmcsHistoryRouteData;
            } catch {
                return null;
            }
        }
        try {
            return JSON.parse(trimmed) as WmcsHistoryRouteData;
        } catch {
            return null;
        }
    }
    if (!data || typeof data !== 'object') return null;
    return Array.isArray(data.features) ? data : null;
}

/** 解析要素中的颜色（CSS 颜色字符串）；无效时返回 null，由调用方回退固定红色。 */
function resolveHistoryRouteColor(value: unknown): Cesium.Color | null {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
        return Cesium.Color.fromCssColorString(value.trim());
    } catch {
        return null;
    }
}

/** 兼容 Cesium 1.95（wgs84ToWindowCoordinates）与新版（worldToWindowCoordinates）的屏幕投影。 */
function worldToWindowCoordinates(
    scene: Cesium.Scene,
    cartesian: Cesium.Cartesian3
): Cesium.Cartesian2 | undefined {
    const transforms = Cesium.SceneTransforms as unknown as {
        worldToWindowCoordinates?: (s: Cesium.Scene, p: Cesium.Cartesian3, r?: Cesium.Cartesian2) => Cesium.Cartesian2 | undefined;
        wgs84ToWindowCoordinates?: (s: Cesium.Scene, p: Cesium.Cartesian3, r?: Cesium.Cartesian2) => Cesium.Cartesian2 | undefined;
    };
    const fn = transforms.worldToWindowCoordinates ?? transforms.wgs84ToWindowCoordinates;
    return fn?.(scene, cartesian);
}

/** 屏幕点到线段最近距离（像素）。 */
function distanceToSegmentSquared(
    px: number,
    py: number,
    ax: number,
    ay: number,
    bx: number,
    by: number
): number {
    const abx = bx - ax;
    const aby = by - ay;
    const apx = px - ax;
    const apy = py - ay;
    const lengthSquared = abx * abx + aby * aby;
    if (lengthSquared <= 0) {
        return apx * apx + apy * apy;
    }
    const t = Math.min(1, Math.max(0, (apx * abx + apy * aby) / lengthSquared));
    const dx = px - (ax + abx * t);
    const dy = py - (ay + aby * t);
    return dx * dx + dy * dy;
}

/** 各标绘图形的菜单图标。 */
const PLOT_SHAPE_ICONS: Record<PlotShapeName, string> = {
    FineArrow: ICON_FINE_ARROW,
    AttackArrow: ICON_ATTACK_ARROW,
    SwallowtailAttackArrow: ICON_SWALLOW_ARROW,
    SquadCombat: ICON_SQUAD_ARROW,
    SwallowtailSquadCombat: ICON_SWALLOW_SQUAD,
    AssaultDirection: ICON_ASSAULT_ARROW,
    DoubleArrow: ICON_DOUBLE_ARROW,
    StraightArrow: ICON_LINE_ARROW,
    CurvedArrow: ICON_CURVED_ARROW,
    FreehandLine: ICON_FREEHAND,
    Curve: ICON_CURVE,
    FreehandPolygon: ICON_POLYGON,
    Polygon: ICON_POLYGON,
    Reactangle: ICON_RECT,
    Triangle: ICON_TRIANGLE,
    Circle: ICON_CIRCLE,
    Ellipse: ICON_ELLIPSE,
    Lune: ICON_LUNE,
    GatheringPlace: ICON_GATHER,
    EightShape: ICON_EIGHT_SHAPE
};

/** 主菜单基础样式（宽度自适应内容，不设最小宽度）。 */
const MENU_STYLE: Partial<CSSStyleDeclaration> = {
    position: 'absolute',
    zIndex: '1001',
    overflow: 'visible',
    border: '1px solid rgba(255, 255, 255, 0.18)',
    borderRadius: '8px',
    background: 'rgba(23, 29, 39, 0.97)',
    backdropFilter: 'blur(10px)',
    boxShadow: '0 10px 28px rgba(0, 0, 0, 0.5)'
};

/** 二级子菜单基础样式。 */
const SUBMENU_STYLE: Partial<CSSStyleDeclaration> = {
    position: 'absolute',
    zIndex: '1002',
    minWidth: '152px',
    maxHeight: '348px',
    overflowY: 'auto',
    border: '1px solid rgba(255, 255, 255, 0.18)',
    borderRadius: '8px',
    background: 'rgba(23, 29, 39, 0.97)',
    backdropFilter: 'blur(10px)',
    boxShadow: '0 10px 28px rgba(0, 0, 0, 0.5)'
};

/** 菜单项基础样式。 */
const MENU_ITEM_STYLE: Partial<CSSStyleDeclaration> = {
    display: 'flex',
    alignItems: 'center',
    gap: '9px',
    width: '100%',
    padding: '9px 12px',
    border: '0',
    color: '#eef4fa',
    background: 'transparent',
    font: '12px sans-serif',
    textAlign: 'left',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    transition: 'background 0.12s ease'
};

// 查看位置在地图上生成的定位图标（上圆下尖、蓝心白边，尖端对准坐标点）。
// 直接使用包内 assets/marker-here.png（128px 高分辨率、抗锯齿、图钉完整不裁剪）。
// 用 PNG 而非 SVG：Cesium 的 createImageBitmap 无法解码 SVG 数据 URI，
// 会导致 billboard 纹理上传失败（WebGL: texSubImage2D: bad image data）而不显示。
const VIEW_POINT_MARKER_URI = markerHereUrl;

/** 注入菜单全局样式（滚动条等无法内联的部分），幂等。 */
function ensureMenuGlobalStyles(): void {
    if (typeof document === 'undefined' || document.getElementById('wmcs-context-menu-styles')) {
        return;
    }
    const style = document.createElement('style');
    style.id = 'wmcs-context-menu-styles';
    style.textContent = [
        `.${SUBMENU_CLASS}::-webkit-scrollbar { width: 6px; }`,
        `.${SUBMENU_CLASS}::-webkit-scrollbar-track { background: transparent; }`,
        `.${SUBMENU_CLASS}::-webkit-scrollbar-thumb { border-radius: 3px; background: rgba(255, 255, 255, 0.22); }`,
        `.${SUBMENU_CLASS}::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.36); }`
    ].join('');
    document.head.appendChild(style);
}

/**
 * Viewer 全局右键菜单。
 */
export class WmcsContextMenu {
    /** 内置标绘绘制器，可直接调用 selectShape/toggleDraw/clearAll 等。 */
    readonly drawer: PlotDrawer;

    private readonly viewer: Viewer;
    private readonly options: WmcsContextMenuOptions;
    private readonly screenSpaceHandler: ScreenSpaceEventHandler;
    /** 图上测量工具（测距/测面/标点/标线/标面）。 */
    readonly drawTool: DrawTool;
    /** 默认可拖动标杆（锚点 + 标杆线 + 端点标注）。 */
    readonly draggablePointer?: WmcsDraggablePointer;
    /** 菜单「查看位置」创建的点位记录（一键清除/单独删除时统一管理）。 */
    private readonly viewPointEntries: ViewPointEntry[] = [];
    private readonly menuElement?: HTMLDivElement;
    private readonly submenuElement?: HTMLDivElement;
    private readonly routeSubmenuElement?: HTMLDivElement;
    private readonly routeHistorySubmenuElement?: HTMLDivElement;
    private readonly drawSubmenuElement?: HTMLDivElement;
    private readonly annotationSubmenuElement?: HTMLDivElement;
    private readonly annotationDialogElement?: HTMLDivElement;
    private readonly historySubmenuElement?: HTMLDivElement;
    /** 图上标注记录（实体组 + 元数据），供一键清除、单独删除与导出/导入。 */
    private readonly annotationEntries: AnnotationEntry[] = [];
    /** 历史航线 Primitive（点击历史航线绘制，一键清除/销毁时清理）。 */
    private readonly historyRouteEntries: HistoryRouteEntry[] = [];
    private annotationDialogAction?: WmcsContextMenuAnnotationAction;
    private annotationDialogCoordinate: ContextMenuCoordinate | null = null;
    private annotationDialogTitle?: HTMLElement;
    private annotationTextInput?: HTMLInputElement;
    private annotationHeightInput?: HTMLInputElement;
    private annotationHeightRow?: HTMLElement;
    private annotationTextError?: HTMLElement;
    private annotationHeightError?: HTMLElement;
    /** 确认窗拖动状态（按住标题栏拖动）。 */
    private annotationDialogDragStart: { x: number; y: number; left: number; top: number } | null = null;
    private annotationDialogMoveHandler?: (event: MouseEvent) => void;
    private annotationDialogUpHandler?: () => void;
    private readonly infoElement?: HTMLDivElement;
    private readonly contextMenuPreventHandler?: (event: MouseEvent) => void;
    private readonly documentClickHandler?: (event: MouseEvent) => void;
    private submenuHideTimer?: ReturnType<typeof setTimeout>;
    private infoTimer?: ReturnType<typeof setTimeout>;
    /** 相机开始移动（拖动/缩放球体）时隐藏菜单的监听器。 */
    private cameraMoveStartListener?: () => void;
    /** canvas 滚轮缩放球体时隐藏菜单的监听器。 */
    private canvasWheelListener?: (event: WheelEvent) => void;
    /** 子菜单展开时保持高亮的父菜单项。 */
    private activeParent?: HTMLButtonElement;
    /** 本次右键选中的标绘图形（用于「删除当前图层」）。 */
    private pickedShape?: ReturnType<PlotDrawer['findShapeByEntityId']>;
    /** 本次右键选中的坐标点位（用于复制与「删除当前图层」）。 */
    private pickedPoint?: ViewPointEntry;
    /** 本次右键选中的图上测量结果（用于「删除当前图层」）。 */
    private pickedDrawResult?: DrawResult;
    /** 本次右键选中的图上标注记录（用于「删除当前图层」）。 */
    private pickedAnnotation?: AnnotationEntry;
    /** 本次右键选中的历史航线 Primitive（用于「删除当前图层」）。 */
    private pickedHistoryRoute?: HistoryRouteEntry;
    /** 「删除当前图层」菜单按钮（右键选中标绘图形/坐标点位时显示）。 */
    private removeItemButton?: HTMLButtonElement;
    /** 「复制当前经纬度高度」菜单按钮（右键选中坐标点位时显示）。 */
    private copyItemButton?: HTMLButtonElement;
    /** 「导出JSON」菜单按钮（无可导出的图层内容时禁用）。 */
    private exportItemButton?: HTMLButtonElement;
    private lastCoordinate: ContextMenuCoordinate | null = null;
    private lastPosition?: Cartesian2;
    private originalContainerPosition = '';
    private adjustedContainerPosition = false;
    private destroyed = false;

    constructor(viewer: Viewer, options: WmcsContextMenuOptions = {}) {
        this.viewer = viewer;
        this.options = options;

        // 初始不进入绘制模式，只有点击「态势标绘」二级菜单项后才开始绘制。
        this.drawer = new PlotDrawer(Cesium, viewer, {
            defaultShape: options.defaultShape ?? 'FineArrow',
            drawEnabled: false,
            showTooltip: options.plot?.showTooltip ?? true,
            ...options.plot,
            onDrawEnd: (shape, points) => options.onDrawEnd?.(shape, points)
        });
        // 图上测量工具。
        this.drawTool = new DrawTool(viewer, options.drawToolOptions);
        // if (options.enableDraggablePointer !== false && options.draggablePointer !== false) {
        //     this.draggablePointer = new WmcsDraggablePointer(
        //         viewer,
        //         options.draggablePointer ?? {},
        //         options.onDraggablePointerChange
        //     );
        // }

        this.screenSpaceHandler = new ScreenSpaceEventHandler(this.viewer.scene.canvas);
        this.screenSpaceHandler.setInputAction(
            (event: ScreenSpaceEventHandler.PositionedEvent) => this.handleRightClick(event.position),
            ScreenSpaceEventType.RIGHT_CLICK
        );
        // 左键按下或单击球体时立即隐藏菜单。
        this.screenSpaceHandler.setInputAction(
            () => this.hideContextMenu(),
            ScreenSpaceEventType.LEFT_DOWN
        );
        this.screenSpaceHandler.setInputAction(
            (event: ScreenSpaceEventHandler.PositionedEvent) => this.handleLeftClick(event.position),
            ScreenSpaceEventType.LEFT_CLICK
        );
        // 拖动/缩放球体（相机开始移动）时立即隐藏菜单。
        this.cameraMoveStartListener = () => this.hideContextMenu();
        this.viewer.camera.moveStart.addEventListener(this.cameraMoveStartListener);

        if (typeof document !== 'undefined') {
            ensureMenuGlobalStyles();
            const container = this.viewer.container as HTMLElement;
            if (window.getComputedStyle(container).position === 'static') {
                this.originalContainerPosition = container.style.position;
                container.style.position = 'relative';
                this.adjustedContainerPosition = true;
            }
            this.menuElement = this.createMenuElement();
            this.submenuElement = this.createSubmenuElement();
            this.routeSubmenuElement = this.createRouteSubmenuElement();
            this.routeHistorySubmenuElement = this.createRouteHistorySubmenuElement();
            this.drawSubmenuElement = this.createDrawSubmenuElement();
            this.annotationSubmenuElement = this.createAnnotationSubmenuElement();
            this.annotationDialogElement = this.createAnnotationDialogElement();
            this.historySubmenuElement = this.createHistorySubmenuElement();
            this.infoElement = this.createInfoElement();
            container.appendChild(this.menuElement);
            container.appendChild(this.submenuElement);
            container.appendChild(this.routeSubmenuElement);
            container.appendChild(this.routeHistorySubmenuElement);
            container.appendChild(this.drawSubmenuElement);
            container.appendChild(this.annotationSubmenuElement);
            container.appendChild(this.annotationDialogElement);
            container.appendChild(this.historySubmenuElement);
            container.appendChild(this.infoElement);

            // 屏蔽浏览器默认右键菜单。
            this.contextMenuPreventHandler = (event: MouseEvent) => event.preventDefault();
            this.viewer.scene.canvas.addEventListener('contextmenu', this.contextMenuPreventHandler);
            // canvas 上滚轮缩放球体时隐藏菜单。
            this.canvasWheelListener = () => this.hideContextMenu();
            this.viewer.scene.canvas.addEventListener('wheel', this.canvasWheelListener);

            this.documentClickHandler = (event: MouseEvent) => {
                if (event.button === 2) {
                    return;
                }
                this.hideContextMenu();
            };
            document.addEventListener('click', this.documentClickHandler);
        }
    }

    hideContextMenu(): void {
        this.menuElement && (this.menuElement.style.display = 'none');
        this.submenuElement && (this.submenuElement.style.display = 'none');
        this.routeSubmenuElement && (this.routeSubmenuElement.style.display = 'none');
        this.routeHistorySubmenuElement && (this.routeHistorySubmenuElement.style.display = 'none');
        this.drawSubmenuElement && (this.drawSubmenuElement.style.display = 'none');
        this.annotationSubmenuElement && (this.annotationSubmenuElement.style.display = 'none');
        this.historySubmenuElement && (this.historySubmenuElement.style.display = 'none');
        this.annotationDialogElement && (this.annotationDialogElement.style.display = 'none');
        this.setActiveParent(undefined);
    }

    /** 释放资源：菜单、事件监听、坐标点位、标绘绘制器与图上测量工具。 */
    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.drawer.destroy();
        this.drawTool.destroy();
        this.draggablePointer?.destroy();
        this.clearViewPoints();
        this.clearAnnotations();
        this.clearHistoryRoutes();
        if (this.cameraMoveStartListener) {
            this.viewer.camera.moveStart.removeEventListener(this.cameraMoveStartListener);
            this.cameraMoveStartListener = undefined;
        }
        this.screenSpaceHandler.destroy();
        this.hideContextMenu();
        if (this.infoTimer) {
            clearTimeout(this.infoTimer);
            this.infoTimer = undefined;
        }
        if (typeof document !== 'undefined') {
            if (this.contextMenuPreventHandler) {
                this.viewer.scene.canvas.removeEventListener('contextmenu', this.contextMenuPreventHandler);
            }
            if (this.canvasWheelListener) {
                this.viewer.scene.canvas.removeEventListener('wheel', this.canvasWheelListener);
                this.canvasWheelListener = undefined;
            }
            if (this.documentClickHandler) {
                document.removeEventListener('click', this.documentClickHandler);
            }
        }
        this.menuElement?.remove();
        this.submenuElement?.remove();
        this.routeSubmenuElement?.remove();
        this.routeHistorySubmenuElement?.remove();
        this.drawSubmenuElement?.remove();
        this.annotationSubmenuElement?.remove();
        this.annotationDialogElement?.remove();
        this.historySubmenuElement?.remove();
        this.infoElement?.remove();
        if (this.annotationDialogMoveHandler) {
            document.removeEventListener('mousemove', this.annotationDialogMoveHandler);
            this.annotationDialogMoveHandler = undefined;
        }
        if (this.annotationDialogUpHandler) {
            document.removeEventListener('mouseup', this.annotationDialogUpHandler);
            this.annotationDialogUpHandler = undefined;
        }
        const container = this.viewer.container as HTMLElement;
        if (this.adjustedContainerPosition && container.style.position === 'relative') {
            container.style.position = this.originalContainerPosition;
        }
    }

    // ── 右键拾取 ────────────────────────────────────────────────────
    private handleRightClick(position: Cartesian2): void {
        // 图上测量绘制中：右键用于结束绘制，不弹出全局菜单。
        if (this.drawTool.isDrawing) {
            return;
        }
        this.lastPosition = position;
        this.lastCoordinate = this.pickCoordinate(position);
        this.pickedHistoryRoute = undefined;
        const pickedEntity = this.pickEntity(position);
        this.pickedShape = pickedEntity
            ? this.drawer.findShapeByEntityId(pickedEntity.id)
            : undefined;
        this.pickedPoint = pickedEntity
            ? this.viewPointEntries.find((entry) => entry.entity.id === pickedEntity.id)
            : undefined;
        this.pickedAnnotation = pickedEntity
            ? this.annotationEntries.find((entry) => entry.entities.some((entity) => entity.id === pickedEntity.id))
            : undefined;
        // 图上测量：scene.pick 可能被上层业务图层遮挡或编辑后失效，用 drillPick 与屏幕投影兜底。
        const pickedDraw = this.pickDrawEntity(position);
        this.pickedDrawResult = pickedDraw
            ? this.drawTool.findResultByEntityId(pickedDraw.id)
            ?? (this.drawTool.isEditControlPoint(pickedDraw.id)
                ? this.drawTool.getEditingResult()
                : undefined)
            : this.drawTool.hitTest(position);
        // 历史航线删除：仅当右键没有命中本菜单其它可删对象时再拾取，避免遮挡层误删。
        this.pickedHistoryRoute = (!this.pickedShape && !this.pickedPoint && !this.pickedAnnotation && !this.pickedDrawResult)
            ? this.pickHistoryRoute(position)
            : undefined;
        this.showContextMenu(position);
    }

    /** 拾取图上测量实体（含编辑控制点），被上层实体遮挡时 drillPick 穿透。 */
    private pickDrawEntity(position: Cartesian2): Cesium.Entity | undefined {
        const candidates = [this.viewer.scene.pick(position), ...this.viewer.scene.drillPick(position)];
        for (const picked of candidates) {
            if (!defined(picked)) continue;
            const pickedId = (picked as { id?: unknown }).id;
            const entity = pickedId instanceof Cesium.Entity ? pickedId : undefined;
            if (!entity) continue;
            if (this.drawTool.findResultByEntityId(entity.id) || this.drawTool.isEditControlPoint(entity.id)) {
                return entity;
            }
        }
        return undefined;
    }

    /** 左键点击：点击图上测量结果进入编辑模式，点击空白退出编辑。 */
    private handleLeftClick(position: Cartesian2): void {
        this.hideContextMenu();
        // 鼠标靠近编辑控制点（拖动中）→ 不退出编辑。
        if (this.drawTool.isNearEditControlPoint(position)) {
            return;
        }
        // 图上测量优先命中（可穿透遮挡图层）。
        const pickedDraw = this.pickDrawEntity(position);
        if (pickedDraw) {
            this.drawTool.enterEdit(pickedDraw.id);
            return;
        }
        // 兜底：pick 失效/遮挡时按屏幕投影命中结果。
        const hitResult = this.drawTool.hitTest(position);
        if (hitResult && hitResult.entities[0]) {
            this.drawTool.enterEdit(hitResult.entities[0].id);
            return;
        }
        // 点击空白 → 退出编辑。
        if (this.drawTool.isEditing) {
            this.drawTool.exitEdit();
        }
    }

    /** 拾取右键位置命中的 Entity。 */
    private pickEntity(position: Cartesian2): Cesium.Entity | undefined {
        const picked = this.viewer.scene.pick(position);
        if (!defined(picked)) return undefined;
        const pickedId = (picked as { id?: unknown }).id;
        return pickedId instanceof Cesium.Entity ? pickedId : undefined;
    }

    /** 拾取右键命中的历史航线 Primitive：优先 scene.pick/drillPick，失败时按屏幕线段距离兜底。 */
    private pickHistoryRoute(position: Cartesian2): HistoryRouteEntry | undefined {
        if (this.historyRouteEntries.length === 0) return undefined;
        const candidates = [this.viewer.scene.pick(position), ...this.viewer.scene.drillPick(position)];
        for (const picked of candidates) {
            if (!defined(picked)) continue;
            const pickedId = (picked as { id?: unknown }).id;
            if (typeof pickedId !== 'string') continue;
            const entry = this.historyRouteEntries.find((candidate) =>
                pickedId.startsWith(`history-route:${candidate.groupLabel}:${candidate.key}:`)
            );
            if (entry) return entry;
        }
        // 兜底：GroundPolylinePrimitive 在部分环境下 scene.pick 拿不到实例 id，按线宽投影判定。
        const scene = this.viewer.scene;
        const hitTolerancePx = 8;
        for (const entry of this.historyRouteEntries) {
            for (const positions of entry.lines) {
                for (let i = 0; i < positions.length - 1; i += 1) {
                    const a = worldToWindowCoordinates(scene, positions[i]!);
                    const b = worldToWindowCoordinates(scene, positions[i + 1]!);
                    if (!a || !b) continue;
                    const distance = distanceToSegmentSquared(
                        position.x, position.y,
                        a.x, a.y,
                        b.x, b.y
                    );
                    if (distance <= hitTolerancePx * hitTolerancePx) return entry;
                }
            }
        }
        return undefined;
    }

    private pickCoordinate(position: Cartesian2): ContextMenuCoordinate | null {
        const globe = this.viewer.scene.globe;
        if (!globe) return null;
        const cartesian = this.viewer.camera.pickEllipsoid(position, globe.ellipsoid);
        if (!defined(cartesian)) return null;
        const cartographic = Cartographic.fromCartesian(cartesian as Cesium.Cartesian3);
        return {
            longitude: Cesium.Math.toDegrees(cartographic.longitude),
            latitude: Cesium.Math.toDegrees(cartographic.latitude),
            height: cartographic.height
        };
    }

    // ── 菜单 DOM ────────────────────────────────────────────────────
    private createMenuElement(): HTMLDivElement {
        const menu = document.createElement('div');
        menu.className = MENU_CLASS;
        menu.style.display = 'none';
        Object.assign(menu.style, MENU_STYLE);
        const items: { label: string; icon?: string; submenu?: 'plot' | 'route' | 'draw' | 'annotation' | 'history'; hidden?: boolean; action: () => void }[] = [];
        // 复制属性 / 删除当前图层：置顶，仅右键选中对应内容时显示。
        items.push({ label: '复制属性', icon: ICON_COPY, hidden: true, action: () => this.handleCopyCoordinate() });
        items.push({ label: '删除当前图层', icon: ICON_REMOVE, hidden: true, action: () => this.handleRemoveCurrent() });
        if (this.options.enableCoordinate ?? true) {
            items.push({ label: '查看位置', icon: ICON_PIN, action: () => this.handleViewCoordinate() });
        }
        if (this.options.enableDrawTool ?? true) {
            items.push({ label: '图上测量', icon: ICON_LAYERS, submenu: 'draw', action: () => this.toggleDrawSubmenu() });
        }
        if (this.options.enableAnnotation ?? true) {
            items.push({ label: '图上标注', icon: ICON_ANNOTATION, submenu: 'annotation', action: () => this.toggleAnnotationSubmenu() });
        }
        if (this.options.enablePlot ?? true) {
            items.push({ label: '态势标绘', icon: ICON_PENCIL, submenu: 'plot', action: () => this.toggleSubmenu() });
        }
        if (this.options.enableRoutePlot ?? true) {
            items.push({ label: '航线绘制', icon: ICON_ROUTE_PLAN, submenu: 'route', action: () => this.toggleRouteSubmenu() });
        }
        if (this.options.enableHistoryPlots ?? true) {
            items.push({ label: '历史标绘', icon: ICON_HISTORY, submenu: 'history', action: () => this.toggleHistorySubmenu() });
        }
        if (this.options.enableExportJson ?? true) {
            items.push({ label: '导出JSON', icon: ICON_EXPORT, action: () => this.handleExportJson() });
        }
        // 动画模拟：对全部已绘制的态势标绘图形播放生长动画。
        if (this.options.enableGrowthAnimation ?? true) {
            items.push({ label: '动画模拟', icon: ICON_ANIMATE, action: () => this.handlePlayGrowthAnimation() });
        }
        // 外部自定义菜单项：插入在态势标绘/图上测量之后、一键清除之前。
        for (const custom of this.options.customItems ?? []) {
            items.push({
                label: custom.label,
                icon: custom.icon,
                action: () => {
                    custom.action(this.lastCoordinate);
                    this.options.onMenuAction?.({ type: 'custom', key: custom.key, coordinate: this.lastCoordinate });
                }
            });
        }
        if (this.options.enableClear ?? true) {
            items.push({ label: '一键清除', icon: ICON_TRASH, action: () => this.handleClearAll() });
        }

        items.forEach((item, index) => {
            const button = this.createMenuItem(item.label, item.icon);
            if (item.label === '导出JSON') {
                this.exportItemButton = button;
            }
            if (item.hidden) {
                button.style.display = 'none';
                if (item.label === '删除当前图层') {
                    this.removeItemButton = button;
                } else {
                    this.copyItemButton = button;
                }
            }
            if (item.submenu) {
                // 二级菜单指示箭头。
                const arrow = document.createElement('span');
                arrow.innerHTML = ICON_CHEVRON;
                Object.assign(arrow.style, {
                    width: '12px',
                    height: '12px',
                    flex: 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'rgba(210, 225, 240, 0.72)',
                    transition: 'color 0.12s ease'
                });
                button.appendChild(arrow);
                // 运行时读取子菜单元素（此时各子菜单均已创建）。
                button.addEventListener('mouseenter', () => this.showSubmenu(
                    index,
                    item.submenu === 'draw' ? this.drawSubmenuElement
                        : item.submenu === 'annotation' ? this.annotationSubmenuElement
                            : item.submenu === 'history' ? this.historySubmenuElement
                                : item.submenu === 'route' ? this.routeSubmenuElement
                                    : this.submenuElement
                ));
                button.addEventListener('mouseleave', () => this.scheduleHideSubmenu());
            }
            button.addEventListener('click', (event) => {
                event.stopPropagation();
                item.action();
                if (!item.submenu) {
                    this.hideContextMenu();
                }
            });
            menu.appendChild(button);
        });

        menu.addEventListener('mouseleave', () => this.scheduleHideSubmenu());
        // 滚轮落在主菜单上时隐藏菜单（球体缩放场景），子菜单保留滚动浏览。
        menu.addEventListener('wheel', () => this.hideContextMenu());
        return menu;
    }

    private createSubmenuElement(): HTMLDivElement {
        const submenu = document.createElement('div');
        submenu.className = SUBMENU_CLASS;
        submenu.style.display = 'none';
        Object.assign(submenu.style, SUBMENU_STYLE);

        for (const name of PLOT_SHAPE_NAMES) {
            const button = this.createMenuItem(PLOT_SHAPE_LABELS[name], PLOT_SHAPE_ICONS[name]);
            button.addEventListener('click', (event) => {
                event.stopPropagation();
                this.handleSelectShape(name);
                this.hideContextMenu();
            });
            submenu.appendChild(button);
        }

        submenu.addEventListener('mouseenter', () => {
            if (this.submenuHideTimer) {
                clearTimeout(this.submenuHideTimer);
                this.submenuHideTimer = undefined;
            }
        });
        submenu.addEventListener('mouseleave', () => this.scheduleHideSubmenu());
        return submenu;
    }

    /**
     * 航线绘制二级子菜单：
     *   - 八字形：进入 EightShape「新建八字」交互，单击地图放置生成八字；
     *   - 几字形：先仅展示菜单项，功能后续接入；
     *   - 历史航线：点击展开外部传入、按分组展示的历史航线三级子菜单。
     */
    private createRouteSubmenuElement(): HTMLDivElement {
        const submenu = document.createElement('div');
        submenu.className = SUBMENU_CLASS;
        submenu.style.display = 'none';
        Object.assign(submenu.style, SUBMENU_STYLE);

        const eightButton = this.createMenuItem('八字形', ICON_EIGHT_SHAPE);
        eightButton.addEventListener('click', (event) => {
            event.stopPropagation();
            this.handleSelectShape('EightShape');
            this.hideContextMenu();
        });
        submenu.appendChild(eightButton);

        // 几字形：按需求先只占位，不绑定功能。
        const jiButton = this.createMenuItem('几字形', ICON_JI_SHAPE);
        jiButton.disabled = true;
        jiButton.style.opacity = '0.5';
        jiButton.style.cursor = 'default';
        jiButton.title = '几字形功能待接入';
        submenu.appendChild(jiButton);

        // 历史航线：点击后展开外部数据（分组）三级子菜单。
        const historyButton = this.createMenuItem('历史航线', ICON_HISTORY);
        const arrow = document.createElement('span');
        arrow.innerHTML = ICON_CHEVRON;
        Object.assign(arrow.style, {
            width: '12px',
            height: '12px',
            flex: 'none',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'rgba(210, 225, 240, 0.72)',
            transition: 'color 0.12s ease'
        });
        historyButton.appendChild(arrow);
        historyButton.addEventListener('click', (event) => {
            event.stopPropagation();
            this.toggleRouteHistorySubmenu();
        });
        submenu.appendChild(historyButton);

        submenu.addEventListener('mouseenter', () => {
            if (this.submenuHideTimer) {
                clearTimeout(this.submenuHideTimer);
                this.submenuHideTimer = undefined;
            }
        });
        submenu.addEventListener('mouseleave', () => this.scheduleHideSubmenu());
        return submenu;
    }

    /** 历史航线三级子菜单容器（内容由 renderRouteHistorySubmenu 按分组渲染）。 */
    private createRouteHistorySubmenuElement(): HTMLDivElement {
        const submenu = document.createElement('div');
        submenu.className = SUBMENU_CLASS;
        submenu.style.display = 'none';
        Object.assign(submenu.style, SUBMENU_STYLE);
        this.renderRouteHistorySubmenu(submenu);

        submenu.addEventListener('mouseenter', () => {
            if (this.submenuHideTimer) {
                clearTimeout(this.submenuHideTimer);
                this.submenuHideTimer = undefined;
            }
        });
        submenu.addEventListener('mouseleave', () => this.scheduleHideSubmenu());
        return submenu;
    }

    /** 历史航线子菜单：外部分组数据，组名做分段标题，组内航线可点击。 */
    private renderRouteHistorySubmenu(submenu: HTMLDivElement): void {
        submenu.innerHTML = '';
        const groups = this.options.historyRoutes ?? [];
        const hasItems = groups.some((group) => group.routes.length > 0);
        if (!hasItems) {
            const placeholder = this.createMenuItem('暂无历史航线', undefined);
            placeholder.style.color = 'rgba(210, 225, 240, 0.55)';
            placeholder.style.cursor = 'default';
            submenu.appendChild(placeholder);
            return;
        }
        for (const group of groups) {
            if (group.routes.length === 0) continue;
            const header = document.createElement('div');
            header.textContent = group.label;
            Object.assign(header.style, {
                width: '100%',
                boxSizing: 'border-box',
                padding: '8px 12px 3px',
                color: 'rgba(147, 197, 253, 0.82)',
                font: '11px sans-serif',
                letterSpacing: '0.5px',
                whiteSpace: 'nowrap',
                pointerEvents: 'none',
                userSelect: 'none'
            });
            submenu.appendChild(header);
            for (const item of group.routes) {
                const button = this.createMenuItem(item.label, ICON_HISTORY);
                button.addEventListener('click', (event) => {
                    event.stopPropagation();
                    void this.handleHistoryRoute(group, item);
                    this.hideContextMenu();
                });
                submenu.appendChild(button);
            }
        }
    }

    /** 图上测量二级子菜单：测距 / 测面 / 标点 / 标线 / 标面。 */
    private createDrawSubmenuElement(): HTMLDivElement {
        const submenu = document.createElement('div');
        submenu.className = SUBMENU_CLASS;
        submenu.style.display = 'none';
        Object.assign(submenu.style, SUBMENU_STYLE);

        const entries: { label: string; icon: string; action: WmcsContextMenuDrawAction }[] = [
            { label: '测距', icon: ICON_RULER, action: 'distance' },
            { label: '测面', icon: ICON_AREA, action: 'area' },
            { label: '标点', icon: ICON_MARK_POINT, action: 'point' },
            { label: '标线', icon: ICON_MARK_LINE, action: 'line' },
            { label: '标面', icon: ICON_MARK_POLYGON, action: 'polygon' }
        ];
        for (const entry of entries) {
            const button = this.createMenuItem(entry.label, entry.icon);
            button.addEventListener('click', (event) => {
                event.stopPropagation();
                this.handleDrawAction(entry.action);
                this.hideContextMenu();
            });
            submenu.appendChild(button);
        }

        submenu.addEventListener('mouseenter', () => {
            if (this.submenuHideTimer) {
                clearTimeout(this.submenuHideTimer);
                this.submenuHideTimer = undefined;
            }
        });
        submenu.addEventListener('mouseleave', () => this.scheduleHideSubmenu());
        return submenu;
    }

    /** 图上标注二级子菜单：指示线文本 / 纯文本。 */
    private createAnnotationSubmenuElement(): HTMLDivElement {
        const submenu = document.createElement('div');
        submenu.className = SUBMENU_CLASS;
        submenu.style.display = 'none';
        Object.assign(submenu.style, SUBMENU_STYLE);

        const entries: { label: string; icon: string; action: WmcsContextMenuAnnotationAction }[] = [
            { label: '指示线文本', icon: ICON_ANNOTATION_LINE, action: 'indicator-text' },
            { label: '纯文本', icon: ICON_ANNOTATION_TEXT, action: 'plain-text' }
        ];
        for (const entry of entries) {
            const button = this.createMenuItem(entry.label, entry.icon);
            button.addEventListener('click', (event) => {
                event.stopPropagation();
                // 先收起菜单（含隐藏对话框），再弹出标注确认窗，避免被 hideContextMenu 立即关闭。
                this.hideContextMenu();
                this.handleAnnotationAction(entry.action);
            });
            submenu.appendChild(button);
        }

        submenu.addEventListener('mouseenter', () => {
            if (this.submenuHideTimer) {
                clearTimeout(this.submenuHideTimer);
                this.submenuHideTimer = undefined;
            }
        });
        submenu.addEventListener('mouseleave', () => this.scheduleHideSubmenu());
        return submenu;
    }

    /** 历史标绘二级子菜单：外部传入的导出标绘 JSON，点击加载展示（可多个叠加）。 */
    private createHistorySubmenuElement(): HTMLDivElement {
        const submenu = document.createElement('div');
        submenu.className = SUBMENU_CLASS;
        submenu.style.display = 'none';
        Object.assign(submenu.style, SUBMENU_STYLE);

        const items = this.options.historyPlots ?? [];
        if (items.length === 0) {
            const placeholder = this.createMenuItem('暂无历史标绘', undefined);
            placeholder.style.color = 'rgba(210, 225, 240, 0.55)';
            placeholder.style.cursor = 'default';
            submenu.appendChild(placeholder);
        }
        for (const item of items) {
            const button = this.createMenuItem(item.label, ICON_HISTORY);
            button.addEventListener('click', (event) => {
                event.stopPropagation();
                void this.handleHistoryPlot(item);
                this.hideContextMenu();
            });
            submenu.appendChild(button);
        }

        submenu.addEventListener('mouseenter', () => {
            if (this.submenuHideTimer) {
                clearTimeout(this.submenuHideTimer);
                this.submenuHideTimer = undefined;
            }
        });
        submenu.addEventListener('mouseleave', () => this.scheduleHideSubmenu());
        return submenu;
    }

    private createMenuItem(label: string, iconSvg?: string): HTMLButtonElement {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = MENU_ITEM_CLASS;
        Object.assign(button.style, MENU_ITEM_STYLE);

        // 左侧图标（未提供时隐藏，不占布局）。
        const icon = document.createElement('span');
        Object.assign(icon.style, {
            width: '14px',
            height: '14px',
            flex: 'none',
            display: iconSvg ? 'inline-flex' : 'none',
            alignItems: 'center',
            justifyContent: 'center',
            color: MENU_ICON_COLOR,
            transition: 'color 0.12s ease'
        });
        icon.innerHTML = iconSvg ?? '';
        button.appendChild(icon);

        // 文字（flex 占满，让右侧箭头靠右）。
        const text = document.createElement('span');
        text.textContent = label;
        Object.assign(text.style, {
            flex: '1',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            transition: 'color 0.12s ease'
        });
        button.appendChild(text);

        const highlight = (hovered: boolean) => {
            button.style.background = hovered ? MENU_ITEM_HOVER_BG : 'transparent';
            icon.style.color = hovered ? '#ffffff' : MENU_ICON_COLOR;
            text.style.color = hovered ? '#ffffff' : '';
        };
        button.addEventListener('mouseenter', () => highlight(true));
        button.addEventListener('mouseleave', () => {
            if (this.activeParent === button) {
                return;
            }
            highlight(false);
        });
        return button;
    }

    private createInfoElement(): HTMLDivElement {
        const info = document.createElement('div');
        info.className = INFO_CLASS;
        info.style.display = 'none';
        Object.assign(info.style, {
            position: 'absolute',
            zIndex: '1003',
            padding: '7px 11px',
            border: '1px solid rgba(255, 255, 255, 0.18)',
            borderRadius: '8px',
            color: '#f4f8fa',
            font: '12px sans-serif',
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
            background: 'rgba(23, 29, 39, 0.96)',
            backdropFilter: 'blur(10px)',
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.5)'
        });
        return info;
    }

    // ── 菜单行为 ────────────────────────────────────────────────────
    private handleViewCoordinate(): void {
        if (this.lastCoordinate) {
            // 在右键位置创建点位，并在点位上方标注经纬度与高程。
            this.createViewPoint(this.lastCoordinate);
            this.options.onViewCoordinate?.(this.lastCoordinate);
        } else {
            this.options.onViewCoordinate?.(null);
            this.showCoordinateInfo(null);
        }
        this.options.onMenuAction?.({ type: 'view-coordinate', coordinate: this.lastCoordinate });
    }

    /** 在地球上创建点位实体，并标注经纬度与高程。 */
    private createViewPoint(coordinate: ContextMenuCoordinate): void {
        const position = Cesium.Cartesian3.fromDegrees(
            coordinate.longitude,
            coordinate.latitude,
            coordinate.height
        );
        const entity = this.viewer.entities.add({
            position,
            // 上圆下尖的定位图标（蓝心白边图钉，尖端对准坐标点）。
            billboard: {
                image: VIEW_POINT_MARKER_URI,
                width: 20,
                height: 20,
                verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            },
            label: {
                text: `经度：${coordinate.longitude.toFixed(6)}°\n纬度：${coordinate.latitude.toFixed(6)}°\n高度：${coordinate.height.toFixed(1)} m`,
                font: '12px sans-serif',
                fillColor: Cesium.Color.WHITE,
                showBackground: true,
                backgroundColor: new Cesium.Color(0.06, 0.1, 0.13, 0.85),
                backgroundPadding: new Cesium.Cartesian2(8, 6),
                pixelOffset: new Cesium.Cartesian2(0, -32),
                verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
        this.viewPointEntries.push({ entity, coordinate });
    }

    /** 移除单个坐标点位。 */
    private removeViewPoint(entry: ViewPointEntry): void {
        const index = this.viewPointEntries.indexOf(entry);
        if (index >= 0) {
            this.viewPointEntries.splice(index, 1);
        }
        this.viewer.entities.remove(entry.entity);
    }

    /** 移除全部坐标点位。 */
    private clearViewPoints(): void {
        for (const entry of this.viewPointEntries) {
            this.viewer.entities.remove(entry.entity);
        }
        this.viewPointEntries.length = 0;
    }

    private handleSelectShape(name: PlotShapeName): void {
        // 与图上测量互斥：进入态势标绘时结束图上测量会话。
        if (this.drawTool.isDrawing) {
            this.drawTool.stop();
        }
        this.drawer.selectShape(name);
        if (!this.drawer.drawEnabled) {
            this.drawer.toggleDraw();
        }
        this.options.onMenuAction?.({ type: 'select-shape', shape: name, coordinate: this.lastCoordinate });
    }

    /** 点击历史航线项：解析 GeoJSON 并用 GroundPolylinePrimitive 绘制对应线路。 */
    private async handleHistoryRoute(
        group: WmcsHistoryRouteGroup,
        item: WmcsHistoryRouteItem
    ): Promise<void> {
        // 与态势标绘/图上测量互斥：加载历史航线前退出当前绘制会话。
        if (this.drawTool.isDrawing) {
            this.drawTool.stop();
        }
        if (this.drawer.drawEnabled) {
            this.drawer.toggleDraw();
        }
        const routeData = await resolveHistoryRouteData(item.data);
        if (!routeData) {
            console.warn('[WmcsContextMenu] 历史航线 GeoJSON 解析失败', group.label, item.key);
            this.options.onMenuAction?.({
                type: 'history-route',
                historyRouteGroup: group.label,
                historyRouteKey: item.key,
                historyRouteData: item.data,
                coordinate: this.lastCoordinate
            });
            return;
        }
        // 同一分组/key 已绘制过则不重复叠加（一键清除后仍可再次绘制）。
        const loaded = this.historyRouteEntries.some(
            (entry) => entry.groupLabel === group.label && entry.key === item.key
        );
        if (!loaded) {
            const result = this.createHistoryRoutePrimitive(group.label, item.key, routeData);
            if (result) {
                this.viewer.scene.groundPrimitives.add(result.primitive);
                this.historyRouteEntries.push({
                    groupLabel: group.label,
                    key: item.key,
                    primitive: result.primitive,
                    lines: result.lines
                });
                this.viewer.scene.requestRender();
            }
        }
        this.options.onMenuAction?.({
            type: 'history-route',
            historyRouteGroup: group.label,
            historyRouteKey: item.key,
            historyRouteData: routeData,
            coordinate: this.lastCoordinate
        });
    }

    /** 按 GeoJSON LineString 要素创建贴地折线 Primitive（多条线路同文件用不同颜色区分）。 */
    private createHistoryRoutePrimitive(
        groupLabel: string,
        key: string,
        data: WmcsHistoryRouteData
    ): { primitive: Cesium.GroundPolylinePrimitive; lines: Cesium.Cartesian3[][] } | undefined {
        const instances: Cesium.GeometryInstance[] = [];
        const lines: Cesium.Cartesian3[][] = [];
        data.features.forEach((feature, index) => {
            const geometry = feature?.geometry;
            if (!geometry || geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates)) return;
            const positions: Cesium.Cartesian3[] = [];
            for (const coordinate of geometry.coordinates) {
                if (!Array.isArray(coordinate) || coordinate.length < 2) continue;
                const longitude = Number(coordinate[0]);
                const latitude = Number(coordinate[1]);
                if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) continue;
                positions.push(Cesium.Cartesian3.fromDegrees(longitude, latitude));
            }
            if (positions.length < 2) return;
            lines.push(positions);
            // 颜色优先取要素 JSON 中返回的 color；未返回/无效时固定红色，不随机取色。
            const jsonColor = resolveHistoryRouteColor(feature.properties?.color);
            const color = jsonColor ?? Cesium.Color.RED;
            instances.push(new Cesium.GeometryInstance({
                id: `history-route:${groupLabel}:${key}:${index}`,
                geometry: new Cesium.GroundPolylineGeometry({
                    positions,
                    width: 2.5
                }),
                attributes: {
                    color: Cesium.ColorGeometryInstanceAttribute.fromColor(color.withAlpha(0.92))
                }
            }));
        });
        if (instances.length === 0) return undefined;
        return {
            primitive: new Cesium.GroundPolylinePrimitive({
                geometryInstances: instances,
                appearance: new Cesium.PolylineColorAppearance({ translucent: true }),
                asynchronous: false
            }),
            lines
        };
    }

    /** 清除全部历史航线 Primitive。 */
    private clearHistoryRoutes(): void {
        const collection = this.viewer.scene.groundPrimitives;
        for (const entry of this.historyRouteEntries) {
            const primitive = entry.primitive;
            if (primitive.isDestroyed()) continue;
            if (collection.contains(primitive)) {
                collection.remove(primitive);
            }
            if (!primitive.isDestroyed()) {
                primitive.destroy();
            }
        }
        this.historyRouteEntries.length = 0;
        this.viewer.scene.requestRender();
    }

    /** 删除单条已绘制历史航线（对应一次菜单点击）。 */
    private removeHistoryRouteEntry(entry: HistoryRouteEntry): void {
        const primitive = entry.primitive;
        const collection = this.viewer.scene.groundPrimitives;
        if (!primitive.isDestroyed()) {
            if (collection.contains(primitive)) {
                collection.remove(primitive);
            }
            if (!primitive.isDestroyed()) {
                primitive.destroy();
            }
        }
        const index = this.historyRouteEntries.indexOf(entry);
        if (index >= 0) {
            this.historyRouteEntries.splice(index, 1);
        }
        this.viewer.scene.requestRender();
    }

    /** 图上测量子菜单动作：测距/测面/标点/标线/标面。 */
    private handleDrawAction(action: WmcsContextMenuDrawAction): void {
        // 与态势标绘互斥：进入图上测量时关闭态势标绘绘制。
        if (this.drawer.drawEnabled) {
            this.drawer.toggleDraw();
        }
        switch (action) {
            case 'distance':
                this.drawTool.measureDistance();
                break;
            case 'area':
                this.drawTool.measureArea();
                break;
            case 'point':
                this.drawTool.draw('Point');
                break;
            case 'line':
                this.drawTool.draw('Polyline');
                break;
            case 'polygon':
                this.drawTool.draw('Polygon');
                break;
            default:
                break;
        }
        this.options.onMenuAction?.({ type: 'draw-tool', drawAction: action, coordinate: this.lastCoordinate });
    }

    // ── 图上标注 ────────────────────────────────────────────────────
    /** 图上标注子菜单动作：指示线文本 / 纯文本。 */
    private handleAnnotationAction(action: WmcsContextMenuAnnotationAction): void {
        if (this.lastCoordinate) {
            this.showAnnotationDialog(action, this.lastCoordinate);
        }
        this.options.onMenuAction?.({ type: 'annotation', annotationAction: action, coordinate: this.lastCoordinate });
    }

    /** 弹出图上标注输入确认窗。 */
    private showAnnotationDialog(action: WmcsContextMenuAnnotationAction, coordinate: ContextMenuCoordinate): void {
        if (!this.annotationDialogElement) return;
        this.annotationDialogAction = action;
        this.annotationDialogCoordinate = coordinate;
        if (this.annotationDialogTitle) {
            this.annotationDialogTitle.textContent = action === 'indicator-text' ? '指示线文本标注' : '纯文本标注';
        }
        if (this.annotationHeightRow) {
            this.annotationHeightRow.style.display = action === 'indicator-text' ? 'flex' : 'none';
        }
        if (this.annotationTextInput) this.annotationTextInput.value = '';
        if (this.annotationHeightInput) this.annotationHeightInput.value = '';
        // 清空上次校验错误。
        this.setAnnotationFieldError(this.annotationTextInput, this.annotationTextError, false, '');
        this.setAnnotationFieldError(this.annotationHeightInput, this.annotationHeightError, false, '');
        this.annotationDialogElement.style.display = 'block';
        // 弹窗居中于容器（定位由 left/top 控制，支持拖动）。
        const container = this.viewer.container as HTMLElement;
        const dialogW = this.annotationDialogElement.offsetWidth;
        const dialogH = this.annotationDialogElement.offsetHeight;
        this.annotationDialogElement.style.left = `${Math.max(0, (container.clientWidth - dialogW) / 2)}px`;
        this.annotationDialogElement.style.top = `${Math.max(0, (container.clientHeight - dialogH) / 2)}px`;
        if (this.annotationTextInput) this.annotationTextInput.focus();
    }

    private hideAnnotationDialog(): void {
        this.annotationDialogElement && (this.annotationDialogElement.style.display = 'none');
    }

    /** 确认窗「确定」：先校验（类似 el-form rules），通过后生成标注。 */
    private handleAnnotationDialogConfirm(): void {
        // 校验不通过则不生成。
        if (!this.validateAnnotationDialog()) {
            return;
        }
        const action = this.annotationDialogAction;
        const coordinate = this.annotationDialogCoordinate;
        const text = this.annotationTextInput?.value.trim() ?? '';
        const height = parseFloat(this.annotationHeightInput?.value ?? '') || 0;
        this.hideAnnotationDialog();
        this.annotationDialogAction = undefined;
        this.annotationDialogCoordinate = null;
        if (!action || !coordinate) return;
        if (action === 'indicator-text') {
            this.generateIndicatorLineText(coordinate, text, height);
        } else {
            this.generatePlainText(coordinate, text);
        }
    }

    /** 校验确认窗录入（类似 el-form rules）：文本必填；指示线文本高度必填且大于 0。 */
    private validateAnnotationDialog(): boolean {
        let valid = true;
        const text = this.annotationTextInput?.value.trim() ?? '';
        const textEmpty = !text;
        this.setAnnotationFieldError(this.annotationTextInput, this.annotationTextError, textEmpty, '请输入标注文本');
        if (textEmpty) valid = false;

        if (this.annotationDialogAction === 'indicator-text') {
            const heightStr = this.annotationHeightInput?.value.trim() ?? '';
            const h = parseFloat(heightStr);
            const heightEmpty = heightStr === '';
            const heightInvalid = heightEmpty || !isFinite(h) || h <= 0;
            this.setAnnotationFieldError(
                this.annotationHeightInput,
                this.annotationHeightError,
                heightInvalid,
                heightEmpty ? '请输入高度' : '高度需大于 0'
            );
            if (heightInvalid) valid = false;
        }
        return valid;
    }

    /** 设置某字段的校验错误提示（红边框 + 错误文案）。 */
    private setAnnotationFieldError(
        input: HTMLInputElement | undefined,
        errorEl: HTMLElement | undefined,
        hasError: boolean,
        message: string
    ): void {
        if (!input || !errorEl) return;
        errorEl.textContent = hasError ? message : '';
        errorEl.style.display = hasError ? 'block' : 'none';
        input.style.borderColor = hasError ? 'rgba(255, 90, 90, 0.9)' : 'rgba(255, 255, 255, 0.22)';
    }

    /** 创建图上标注文本实体（统一样式：加粗白字 + 深色描边 + 鲜明蓝色背景）。 */
    private createAnnotationLabelEntity(
        position: Cesium.Cartesian3,
        text: string,
        heightReference: Cesium.HeightReference,
        pixelOffsetY: number
    ): Cesium.Entity {
        const entity = this.viewer.entities.add({
            position,
            label: {
                text,
                font: 'bold 15px "Microsoft YaHei", "PingFang SC", sans-serif',
                fillColor: Cesium.Color.WHITE,
                outlineColor: new Cesium.Color(0.03, 0.09, 0.18, 0.9),
                outlineWidth: 3,
                style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                showBackground: true,
                // 鲜明蓝色背景，突出显示。
                backgroundColor: Cesium.Color.fromCssColorString('#2f8cff').withAlpha(0.95),
                backgroundPadding: new Cesium.Cartesian2(12, 8),
                pixelOffset: new Cesium.Cartesian2(0, pixelOffsetY),
                verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                heightReference,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
        return entity;
    }

    /** 指示线文本：从地面到指定高度生成竖直线，并在顶端标注文本。 */
    private generateIndicatorLineText(coordinate: ContextMenuCoordinate, text: string, height: number): void {
        const { longitude, latitude } = coordinate;
        const groundHeight = coordinate.height;
        const topHeight = groundHeight + Math.max(0, height);
        const group: Cesium.Entity[] = [];
        if (height > 0) {
            const line = this.viewer.entities.add({
                polyline: {
                    positions: [
                        Cesium.Cartesian3.fromDegrees(longitude, latitude, groundHeight),
                        Cesium.Cartesian3.fromDegrees(longitude, latitude, topHeight)
                    ],
                    width: 2,
                    material: Cesium.Color.fromCssColorString('#ffd166')
                }
            });
            group.push(line);
        }
        const label = this.createAnnotationLabelEntity(
            Cesium.Cartesian3.fromDegrees(longitude, latitude, topHeight),
            text,
            Cesium.HeightReference.NONE,
            -8
        );
        group.push(label);
        this.annotationEntries.push({
            entities: group,
            meta: { type: 'indicator-text', coordinate, text, height }
        });
    }

    /** 纯文本：在右键位置添加文本标注（无需高度）。 */
    private generatePlainText(coordinate: ContextMenuCoordinate, text: string): void {
        const entity = this.createAnnotationLabelEntity(
            Cesium.Cartesian3.fromDegrees(coordinate.longitude, coordinate.latitude, coordinate.height),
            text,
            Cesium.HeightReference.CLAMP_TO_GROUND,
            -10
        );
        this.annotationEntries.push({
            entities: [entity],
            meta: { type: 'plain-text', coordinate, text, height: 0 }
        });
    }

    /** 移除全部图上标注实体。 */
    private clearAnnotations(): void {
        for (const entry of this.annotationEntries) {
            for (const entity of entry.entities) {
                this.viewer.entities.remove(entity);
            }
        }
        this.annotationEntries.length = 0;
    }

    /** 移除单个图上标注记录（竖直线 + 文本，或纯文本）。 */
    private removeAnnotation(entry: AnnotationEntry): void {
        const index = this.annotationEntries.indexOf(entry);
        if (index >= 0) {
            this.annotationEntries.splice(index, 1);
        }
        for (const entity of entry.entities) {
            this.viewer.entities.remove(entity);
        }
    }

    /** 图上标注输入确认窗（录入文本/高度）。 */
    private createAnnotationDialogElement(): HTMLDivElement {
        const dialog = document.createElement('div');
        dialog.className = 'wmcs-context-menu-dialog';
        dialog.style.display = 'none';
        Object.assign(dialog.style, {
            position: 'absolute',
            zIndex: '1004',
            width: '260px',
            padding: '14px 16px',
            border: '1px solid rgba(255, 255, 255, 0.18)',
            borderRadius: '8px',
            background: 'rgba(23, 29, 39, 0.97)',
            backdropFilter: 'blur(10px)',
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.5)',
            color: '#eef4fa',
            font: '12px sans-serif'
        });
        // 点击对话框不冒泡（避免触发外部点击关闭）。
        dialog.addEventListener('click', (event) => event.stopPropagation());

        const title = document.createElement('div');
        title.style.cssText = 'font-size:13px;font-weight:600;margin-bottom:12px;cursor:move;user-select:none;';
        dialog.appendChild(title);
        this.annotationDialogTitle = title;
        // 按住标题栏可拖动确认窗。
        title.addEventListener('mousedown', (event) => {
            if (event.button !== 0 || !this.annotationDialogElement) return;
            this.annotationDialogDragStart = {
                x: event.clientX,
                y: event.clientY,
                left: this.annotationDialogElement.offsetLeft,
                top: this.annotationDialogElement.offsetTop
            };
            event.preventDefault();
        });

        const rowStyle = 'display:flex;align-items:center;margin-bottom:10px;';
        const labelStyle = 'width:76px;flex:none;color:#b9c8d8;';
        const inputStyle = 'flex:1;min-width:0;padding:5px 8px;border:1px solid rgba(255,255,255,0.22);border-radius:4px;background:rgba(255,255,255,0.06);color:#eef4fa;font:12px sans-serif;outline:none;';
        const errorStyle = 'color:#ff7a7a;font-size:11px;line-height:1.4;margin:2px 0 6px 76px;';
        const btnStyle = 'padding:5px 14px;border:1px solid rgba(255,255,255,0.22);border-radius:4px;background:transparent;color:#eef4fa;font:12px sans-serif;cursor:pointer;';

        // 文本。
        const textRow = document.createElement('div');
        textRow.style.cssText = rowStyle;
        const textLabel = document.createElement('span');
        textLabel.textContent = '文本';
        textLabel.style.cssText = labelStyle;
        const textInput = document.createElement('input');
        textInput.type = 'text';
        textInput.style.cssText = inputStyle;
        textInput.placeholder = '请输入标注文本';
        textRow.appendChild(textLabel);
        textRow.appendChild(textInput);
        dialog.appendChild(textRow);
        const textError = document.createElement('div');
        textError.style.cssText = errorStyle;
        textError.style.display = 'none';
        dialog.appendChild(textError);
        this.annotationTextInput = textInput;
        this.annotationTextError = textError;
        // 输入时清除该字段的错误提示。
        textInput.addEventListener('input', () => this.setAnnotationFieldError(textInput, textError, false, ''));

        // 高度（仅指示线文本需要）。
        const heightRow = document.createElement('div');
        heightRow.style.cssText = rowStyle;
        const heightLabel = document.createElement('span');
        heightLabel.textContent = '高度（米）';
        heightLabel.style.cssText = labelStyle;
        const heightInput = document.createElement('input');
        heightInput.type = 'number';
        heightInput.style.cssText = inputStyle;
        heightInput.placeholder = '请输入高度';
        heightRow.appendChild(heightLabel);
        heightRow.appendChild(heightInput);
        dialog.appendChild(heightRow);
        const heightError = document.createElement('div');
        heightError.style.cssText = errorStyle;
        heightError.style.display = 'none';
        dialog.appendChild(heightError);
        this.annotationHeightRow = heightRow;
        this.annotationHeightInput = heightInput;
        this.annotationHeightError = heightError;
        // 输入时清除该字段的错误提示。
        heightInput.addEventListener('input', () => this.setAnnotationFieldError(heightInput, heightError, false, ''));

        // 按钮。
        const btnRow = document.createElement('div');
        btnRow.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:14px;';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.textContent = '取消';
        cancelBtn.style.cssText = btnStyle;
        cancelBtn.style.color = '#b9c8d8';
        cancelBtn.addEventListener('click', () => this.hideAnnotationDialog());
        btnRow.appendChild(cancelBtn);
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.textContent = '确定';
        okBtn.style.cssText = btnStyle;
        okBtn.style.background = MENU_ITEM_HOVER_BG;
        okBtn.style.color = '#ffffff';
        okBtn.addEventListener('click', () => this.handleAnnotationDialogConfirm());
        btnRow.appendChild(okBtn);
        dialog.appendChild(btnRow);

        // 回车确认。
        textInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') this.handleAnnotationDialogConfirm();
        });
        heightInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') this.handleAnnotationDialogConfirm();
        });

        // 拖动：跟随鼠标移动（限制在容器内），松手结束。
        this.annotationDialogMoveHandler = (event: MouseEvent) => {
            const start = this.annotationDialogDragStart;
            if (!start || !this.annotationDialogElement) return;
            const container = this.viewer.container as HTMLElement;
            const dx = event.clientX - start.x;
            const dy = event.clientY - start.y;
            const maxLeft = Math.max(0, container.clientWidth - this.annotationDialogElement.offsetWidth);
            const maxTop = Math.max(0, container.clientHeight - this.annotationDialogElement.offsetHeight);
            this.annotationDialogElement.style.left = `${Math.max(0, Math.min(maxLeft, start.left + dx))}px`;
            this.annotationDialogElement.style.top = `${Math.max(0, Math.min(maxTop, start.top + dy))}px`;
        };
        this.annotationDialogUpHandler = () => {
            this.annotationDialogDragStart = null;
        };
        document.addEventListener('mousemove', this.annotationDialogMoveHandler);
        document.addEventListener('mouseup', this.annotationDialogUpHandler);

        return dialog;
    }

    // ── 导出 JSON / 历史标绘 ────────────────────────────────────────
    /** 是否还有可导出的图层内容（查看位置/图上测量/图上标注/态势标绘）。 */
    private hasExportableContent(): boolean {
        return this.viewPointEntries.length > 0
            || this.drawTool.getResults().length > 0
            || this.annotationEntries.length > 0
            || this.drawer.getCompletedShapesInfo().length > 0;
    }

    /** 刷新「导出JSON」按钮可用状态（无内容时置灰禁用）。 */
    private updateExportButtonState(): void {
        const button = this.exportItemButton;
        if (!button) return;
        const enabled = this.hasExportableContent();
        button.disabled = !enabled;
        button.style.opacity = enabled ? '1' : '0.45';
        button.style.cursor = enabled ? 'pointer' : 'not-allowed';
        button.style.pointerEvents = enabled ? 'auto' : 'none';
        button.style.color = enabled ? '#eef4fa' : 'rgba(210, 225, 240, 0.45)';
    }

    /** 导出全部菜单绘制内容（查看位置/图上测量/图上标注/态势标绘）为 JSON，交由宿主处理（不触发浏览器下载）。 */
    private handleExportJson(): void {
        // 无可导出的内容时不导出。
        if (!this.hasExportableContent()) {
            return;
        }
        const data = this.exportScene();
        // 交由宿主处理（如保存到服务端/本地目录），不再触发浏览器下载。
        this.options.onExport?.(data);
        this.options.onMenuAction?.({ type: 'export-json' });
    }

    /** Cartesian3 转经纬度坐标。 */
    private cartesianToCoordinate(position: Cesium.Cartesian3): ContextMenuCoordinate {
        const cartographic = Cesium.Cartographic.fromCartesian(position);
        return {
            longitude: Cesium.Math.toDegrees(cartographic.longitude),
            latitude: Cesium.Math.toDegrees(cartographic.latitude),
            height: cartographic.height
        };
    }

    /** 点击历史标绘项：解析并加载该 JSON 到地图（不清除已有内容，可多个叠加展示）。 */
    private async handleHistoryPlot(item: WmcsHistoryPlotItem): Promise<void> {
        const data = await this.resolveHistoryJson(item);
        if (!data) {
            console.warn('[WmcsContextMenu] 历史标绘 JSON 解析/加载失败', item.key);
            return;
        }
        this.applySceneData(data);
        this.options.onMenuAction?.({ type: 'history-plot', historyKey: item.key, coordinate: this.lastCoordinate });
    }

    /** 解析历史标绘 JSON：对象直接使用；URL 路径抓取；JSON 字符串解析。 */
    private async resolveHistoryJson(item: WmcsHistoryPlotItem): Promise<WmcsSceneData | null> {
        if (typeof item.json === 'object') {
            return item.json;
        }
        const raw = item.json.trim();
        const looksLikeUrl = /^(https?:)?\/\//.test(raw) || raw.startsWith('/') || raw.startsWith('./') || raw.startsWith('../');
        if (looksLikeUrl) {
            try {
                const resp = await fetch(raw);
                if (!resp.ok) return null;
                return (await resp.json()) as WmcsSceneData;
            } catch {
                return null;
            }
        }
        try {
            return JSON.parse(raw) as WmcsSceneData;
        } catch {
            return null;
        }
    }

    /** 更新历史标绘子菜单项（外部传入的导出标绘 JSON 变化时调用，如扫描目录后追加）。 */
    setHistoryPlots(items: WmcsHistoryPlotItem[]): void {
        this.options.historyPlots = items;
        const submenu = this.historySubmenuElement;
        if (!submenu) return;
        submenu.innerHTML = '';
        if (items.length === 0) {
            const placeholder = this.createMenuItem('暂无历史标绘', undefined);
            placeholder.style.color = 'rgba(210, 225, 240, 0.55)';
            placeholder.style.cursor = 'default';
            submenu.appendChild(placeholder);
        }
        for (const item of items) {
            const button = this.createMenuItem(item.label, ICON_HISTORY);
            button.addEventListener('click', (event) => {
                event.stopPropagation();
                void this.handleHistoryPlot(item);
                this.hideContextMenu();
            });
            submenu.appendChild(button);
        }
    }

    /** 更新历史航线分组（外部历史航线数据变化时调用，如接口返回后按层状云/对流云/局地分组）。 */
    setHistoryRoutes(groups: WmcsHistoryRouteGroup[]): void {
        this.options.historyRoutes = groups;
        const submenu = this.routeHistorySubmenuElement;
        if (!submenu) return;
        submenu.innerHTML = '';
        this.renderRouteHistorySubmenu(submenu);
    }

    /** 导出当前全部图层内容为场景 JSON（查看位置/图上测量/图上标注/态势标绘）。 */
    exportScene(): WmcsSceneData {
        return {
            version: 1,
            viewPoints: this.viewPointEntries.map((entry) => ({ ...entry.coordinate })),
            drawResults: this.drawTool.getResults().map((result) => ({
                type: result.type,
                positions: result.keyPositions.map((position) => this.cartesianToCoordinate(position))
            })),
            annotations: this.annotationEntries.map((entry) => ({
                type: entry.meta.type,
                longitude: entry.meta.coordinate.longitude,
                latitude: entry.meta.coordinate.latitude,
                height: entry.meta.coordinate.height,
                text: entry.meta.text,
                lineHeight: entry.meta.height
            })),
            plotShapes: this.drawer.getCompletedShapesInfo()
        };
    }

    /** 导入场景 JSON 到地图（不清除已有内容，可多个叠加展示）。 */
    importScene(data: WmcsSceneData): void {
        this.applySceneData(data);
    }

    /** 将导出的场景 JSON 数据渲染到地图（查看位置/图上测量/图上标注/态势标绘）。 */
    private applySceneData(data: WmcsSceneData): void {
        for (const point of data.viewPoints ?? []) {
            this.createViewPoint(point);
        }
        for (const annotation of data.annotations ?? []) {
            const coordinate: ContextMenuCoordinate = {
                longitude: annotation.longitude,
                latitude: annotation.latitude,
                height: annotation.height
            };
            if (annotation.type === 'indicator-text') {
                this.generateIndicatorLineText(coordinate, annotation.text, annotation.lineHeight);
            } else {
                this.generatePlainText(coordinate, annotation.text);
            }
        }
        for (const drawResult of data.drawResults ?? []) {
            this.drawTool.addResultFromPositions(drawResult.type, drawResult.positions);
        }
        for (const shape of data.plotShapes ?? []) {
            this.drawer.addShapeFromPoints(shape.shapeName, shape.points);
        }
        this.viewer.scene.requestRender();
    }

    private handleClearAll(): void {
        // 只清除本菜单创建的图形：先关闭标绘绘制功能（清除当前绘制会话），
        // 再统一清除已绘制图形、图上测量与坐标点位；不影响其他业务图层。
        if (this.drawer.drawEnabled) {
            this.drawer.toggleDraw();
        }
        this.drawer.clearAll();
        this.drawTool.clearAll();
        this.clearViewPoints();
        this.clearAnnotations();
        this.clearHistoryRoutes();
        this.draggablePointer?.clear();
        this.options.onMenuAction?.({ type: 'clear-all' });
    }

    /** 动画模拟：对全部已绘制的态势标绘图形播放生长动画。 */
    private handlePlayGrowthAnimation(): void {
        this.drawer.startGrowthAnimationAll({ duration: 2000, delay: 300, callback: () => { } });
        this.options.onMenuAction?.({ type: 'play-animation', coordinate: this.lastCoordinate });
    }

    /** 删除当前右键选中的标绘图形、历史航线、坐标点位、图上测量或图上标注（仅选中的内容）。 */
    private handleRemoveCurrent(): void {
        let removed: 'shape' | 'history-route' | 'point' | 'draw' | 'annotation' | undefined;
        if (this.pickedHistoryRoute) {
            this.removeHistoryRouteEntry(this.pickedHistoryRoute);
            this.pickedHistoryRoute = undefined;
            removed = 'history-route';
        } else if (this.pickedShape) {
            this.drawer.removeShape(this.pickedShape);
            this.pickedShape = undefined;
            removed = 'shape';
        } else if (this.pickedPoint) {
            this.removeViewPoint(this.pickedPoint);
            this.pickedPoint = undefined;
            removed = 'point';
        } else if (this.pickedDrawResult) {
            this.drawTool.removeResult(this.pickedDrawResult);
            this.pickedDrawResult = undefined;
            removed = 'draw';
        } else if (this.pickedAnnotation) {
            this.removeAnnotation(this.pickedAnnotation);
            this.pickedAnnotation = undefined;
            removed = 'annotation';
        }
        this.viewer.scene.requestRender();
        if (removed) {
            this.options.onMenuAction?.({ type: 'remove-current', removed, coordinate: this.lastCoordinate });
        }
    }

    /** 复制当前选中点位的经纬度与高程（无弹出提示）。 */
    private handleCopyCoordinate(): void {
        if (!this.pickedPoint) return;
        const { longitude, latitude, height } = this.pickedPoint.coordinate;
        const text = `经度：${longitude.toFixed(6)}°，纬度：${latitude.toFixed(6)}°，高度：${height.toFixed(1)} m`;
        this.copyToClipboard(text);
        this.options.onMenuAction?.({
            type: 'copy-coordinate',
            coordinate: this.pickedPoint.coordinate
        });
    }

    private copyToClipboard(text: string): void {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(text).catch(() => undefined);
            return;
        }
        // 兼容非安全上下文：降级为临时 textarea 复制。
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
    }

    private toggleSubmenu(): void {
        const visible = this.submenuElement && this.submenuElement.style.display !== 'none';
        if (visible) {
            this.scheduleHideSubmenu();
        } else if (this.menuElement) {
            // 动态查找「态势标绘」按钮的实际索引（菜单项可能被开关/隐藏影响）。
            const items = this.menuElement.querySelectorAll<HTMLButtonElement>(`.${MENU_ITEM_CLASS}`);
            const plotIndex = Array.from(items).findIndex(
                (button) => button.textContent?.includes('态势标绘')
            );
            if (plotIndex >= 0) {
                this.showSubmenu(plotIndex, this.submenuElement);
            }
        }
    }

    /** 图上测量子菜单开关（点击主菜单项时展开/收起）。 */
    private toggleDrawSubmenu(): void {
        const visible = this.drawSubmenuElement && this.drawSubmenuElement.style.display !== 'none';
        if (visible) {
            this.scheduleHideSubmenu();
        } else if (this.menuElement) {
            const items = this.menuElement.querySelectorAll<HTMLButtonElement>(`.${MENU_ITEM_CLASS}`);
            const drawIndex = Array.from(items).findIndex(
                (button) => button.textContent?.includes('图上测量')
            );
            if (drawIndex >= 0) {
                this.showSubmenu(drawIndex, this.drawSubmenuElement);
            }
        }
    }

    /** 图上标注子菜单开关（点击主菜单项时展开/收起）。 */
    private toggleAnnotationSubmenu(): void {
        const visible = this.annotationSubmenuElement && this.annotationSubmenuElement.style.display !== 'none';
        if (visible) {
            this.scheduleHideSubmenu();
        } else if (this.menuElement) {
            const items = this.menuElement.querySelectorAll<HTMLButtonElement>(`.${MENU_ITEM_CLASS}`);
            const annIndex = Array.from(items).findIndex(
                (button) => button.textContent?.includes('图上标注')
            );
            if (annIndex >= 0) {
                this.showSubmenu(annIndex, this.annotationSubmenuElement);
            }
        }
    }

    /** 历史标绘子菜单开关（点击主菜单项时展开/收起）。 */
    private toggleHistorySubmenu(): void {
        const visible = this.historySubmenuElement && this.historySubmenuElement.style.display !== 'none';
        if (visible) {
            this.scheduleHideSubmenu();
        } else if (this.menuElement) {
            const items = this.menuElement.querySelectorAll<HTMLButtonElement>(`.${MENU_ITEM_CLASS}`);
            const historyIndex = Array.from(items).findIndex(
                (button) => button.textContent?.includes('历史标绘')
            );
            if (historyIndex >= 0) {
                this.showSubmenu(historyIndex, this.historySubmenuElement);
            }
        }
    }

    /** 航线绘制子菜单开关（点击主菜单项时展开/收起）。 */
    private toggleRouteSubmenu(): void {
        const visible = this.routeSubmenuElement && this.routeSubmenuElement.style.display !== 'none';
        if (visible) {
            this.scheduleHideSubmenu();
        } else if (this.menuElement) {
            const items = this.menuElement.querySelectorAll<HTMLButtonElement>(`.${MENU_ITEM_CLASS}`);
            const routeIndex = Array.from(items).findIndex(
                (button) => button.textContent?.includes('航线绘制')
            );
            if (routeIndex >= 0) {
                this.showSubmenu(routeIndex, this.routeSubmenuElement);
            }
        }
    }

    /** 历史航线子菜单开关：点击「历史航线」时在航线绘制子菜单右侧展开/收起。 */
    private toggleRouteHistorySubmenu(): void {
        const visible = this.routeHistorySubmenuElement && this.routeHistorySubmenuElement.style.display !== 'none';
        if (visible) {
            this.scheduleHideSubmenu();
        } else if (this.routeSubmenuElement) {
            const items = this.routeSubmenuElement.querySelectorAll<HTMLButtonElement>(`.${MENU_ITEM_CLASS}`);
            const historyIndex = Array.from(items).findIndex(
                (button) => button.textContent?.includes('历史航线')
            );
            if (historyIndex >= 0) {
                this.showRouteHistorySubmenu(items[historyIndex]);
            }
        }
    }

    /** 在航线绘制二级子菜单右侧定位并展开历史航线三级子菜单。 */
    private showRouteHistorySubmenu(parent?: HTMLButtonElement): void {
        if (this.submenuHideTimer) {
            clearTimeout(this.submenuHideTimer);
            this.submenuHideTimer = undefined;
        }
        if (!this.routeHistorySubmenuElement || !parent || !this.routeSubmenuElement) return;
        this.routeHistorySubmenuElement.style.display = 'grid';

        const containerRect = this.viewer.container.getBoundingClientRect();
        const sourceRect = this.routeSubmenuElement.getBoundingClientRect();
        const parentRect = parent.getBoundingClientRect();
        const submenuWidth = this.routeHistorySubmenuElement.offsetWidth;
        const submenuHeight = this.routeHistorySubmenuElement.offsetHeight;

        // 水平：默认展开在航线绘制子菜单右侧，空间不足时翻转到左侧。
        const fitsRight = sourceRect.right + 4 + submenuWidth <= containerRect.right - 4;
        let left: number;
        if (fitsRight) {
            left = sourceRect.right + 4 - containerRect.left;
        } else {
            left = sourceRect.left - containerRect.left - submenuWidth - 4;
        }

        // 垂直：与「历史航线」菜单项顶部对齐，空间不足时向上展开。
        const parentTop = parentRect.top - containerRect.top;
        const parentBottom = parentRect.bottom - containerRect.top;
        const containerBottom = this.viewer.container.clientHeight - 4;
        let top: number;
        if (parentTop + submenuHeight <= containerBottom) {
            top = parentTop;
        } else if (parentBottom - submenuHeight >= 4) {
            top = parentBottom - submenuHeight;
        } else {
            top = Math.max(4, containerBottom - submenuHeight);
        }
        this.routeHistorySubmenuElement.style.left = `${Math.max(4, left)}px`;
        this.routeHistorySubmenuElement.style.top = `${top}px`;
    }

    private showSubmenu(parentIndex: number, submenuElement: HTMLDivElement | undefined): void {
        if (this.submenuHideTimer) {
            clearTimeout(this.submenuHideTimer);
            this.submenuHideTimer = undefined;
        }
        if (!this.menuElement || !submenuElement) return;
        const items = this.menuElement.querySelectorAll<HTMLButtonElement>(`.${MENU_ITEM_CLASS}`);
        const parent = items[parentIndex];
        if (!parent) return;
        this.setActiveParent(parent);

        // 切换子菜单时先隐藏其它子菜单，避免多个子菜单同时显示。
        this.submenuElement && (this.submenuElement.style.display = 'none');
        this.routeSubmenuElement && (this.routeSubmenuElement.style.display = 'none');
        this.routeHistorySubmenuElement && (this.routeHistorySubmenuElement.style.display = 'none');
        this.drawSubmenuElement && (this.drawSubmenuElement.style.display = 'none');
        this.annotationSubmenuElement && (this.annotationSubmenuElement.style.display = 'none');
        this.historySubmenuElement && (this.historySubmenuElement.style.display = 'none');
        submenuElement.style.display = 'grid';
        const containerRect = this.viewer.container.getBoundingClientRect();
        const menuRect = this.menuElement.getBoundingClientRect();
        const parentRect = parent.getBoundingClientRect();
        const submenuWidth = submenuElement.offsetWidth;
        const submenuHeight = submenuElement.offsetHeight;

        // 水平：默认展开在主菜单右侧，右侧空间不足时翻转到左侧。
        const fitsRight = menuRect.right + 4 + submenuWidth <= containerRect.right - 4;
        let left: number;
        if (fitsRight) {
            left = menuRect.right + 4 - containerRect.left;
        } else {
            left = Math.max(4, menuRect.left - containerRect.left - submenuWidth - 4);
        }

        // 垂直：子菜单与主菜单同为容器内 absolute 定位，顶部必须相对容器计算。
        // 优先与父菜单项顶部对齐；底部空间不足时改为底部对齐父项向上展开，
        // 保证子菜单始终紧贴父菜单项，不出现大幅错位。
        const parentTop = parentRect.top - containerRect.top;
        const parentBottom = parentRect.bottom - containerRect.top;
        const containerBottom = this.viewer.container.clientHeight - 4;
        let top: number;
        if (parentTop + submenuHeight <= containerBottom) {
            top = parentTop;
        } else if (parentBottom - submenuHeight >= 4) {
            top = parentBottom - submenuHeight;
        } else {
            top = Math.max(4, containerBottom - submenuHeight);
        }
        submenuElement.style.left = `${Math.max(4, left)}px`;
        submenuElement.style.top = `${top}px`;
    }

    /** 设置子菜单展开期间保持高亮的父菜单项。 */
    private setActiveParent(parent?: HTMLButtonElement): void {
        if (this.activeParent && this.activeParent !== parent) {
            this.activeParent.style.background = 'transparent';
            const icon = this.activeParent.querySelector<HTMLElement>('span');
            const text = this.activeParent.querySelector<HTMLElement>('span:nth-child(2)');
            if (icon) icon.style.color = MENU_ICON_COLOR;
            if (text) text.style.color = '';
        }
        if (parent) {
            parent.style.background = MENU_ITEM_HOVER_BG;
            const icon = parent.querySelector<HTMLElement>('span');
            const text = parent.querySelector<HTMLElement>('span:nth-child(2)');
            if (icon) icon.style.color = '#ffffff';
            if (text) text.style.color = '#ffffff';
        }
        this.activeParent = parent;
    }

    private scheduleHideSubmenu(): void {
        if (this.submenuHideTimer) {
            clearTimeout(this.submenuHideTimer);
        }
        this.submenuHideTimer = setTimeout(() => {
            this.submenuElement && (this.submenuElement.style.display = 'none');
            this.routeSubmenuElement && (this.routeSubmenuElement.style.display = 'none');
            this.routeHistorySubmenuElement && (this.routeHistorySubmenuElement.style.display = 'none');
            this.drawSubmenuElement && (this.drawSubmenuElement.style.display = 'none');
            this.annotationSubmenuElement && (this.annotationSubmenuElement.style.display = 'none');
            this.historySubmenuElement && (this.historySubmenuElement.style.display = 'none');
            this.setActiveParent(undefined);
            this.submenuHideTimer = undefined;
        }, 160);
    }

    private showContextMenu(position: Cartesian2): void {
        if (!this.menuElement) return;
        this.menuElement.style.display = 'grid';
        this.submenuElement && (this.submenuElement.style.display = 'none');
        this.routeSubmenuElement && (this.routeSubmenuElement.style.display = 'none');
        this.routeHistorySubmenuElement && (this.routeHistorySubmenuElement.style.display = 'none');
        this.drawSubmenuElement && (this.drawSubmenuElement.style.display = 'none');
        this.annotationSubmenuElement && (this.annotationSubmenuElement.style.display = 'none');
        this.historySubmenuElement && (this.historySubmenuElement.style.display = 'none');
        this.annotationDialogElement && (this.annotationDialogElement.style.display = 'none');
        // 打开菜单时刷新「导出JSON」可用状态（无内容时置灰禁用）。
        this.updateExportButtonState();
        // 仅右键选中坐标点位时显示「复制当前经纬度高度」；
        // 选中标绘图形或坐标点位时显示「删除当前图层」。
        if (this.copyItemButton) {
            this.copyItemButton.style.display = this.pickedPoint ? 'flex' : 'none';
        }
        if (this.removeItemButton) {
            this.removeItemButton.style.display = (this.pickedShape || this.pickedHistoryRoute || this.pickedPoint || this.pickedDrawResult || this.pickedAnnotation) ? 'flex' : 'none';
        }
        const canvasRect = this.viewer.scene.canvas.getBoundingClientRect();
        const containerRect = this.viewer.container.getBoundingClientRect();
        const left = position.x + canvasRect.left - containerRect.left + 8;
        const top = position.y + canvasRect.top - containerRect.top + 8;
        this.menuElement.style.left = `${Math.max(4, Math.min(left, this.viewer.container.clientWidth - this.menuElement.offsetWidth - 4))}px`;
        this.menuElement.style.top = `${Math.max(4, Math.min(top, this.viewer.container.clientHeight - this.menuElement.offsetHeight - 4))}px`;
    }

    private showCoordinateInfo(coordinate: ContextMenuCoordinate | null): void {
        if (!this.infoElement || !this.lastPosition) return;
        if (this.infoTimer) {
            clearTimeout(this.infoTimer);
            this.infoTimer = undefined;
        }
        this.infoElement.textContent = coordinate
            ? `经度：${coordinate.longitude.toFixed(6)}°，纬度：${coordinate.latitude.toFixed(6)}°，高度：${coordinate.height.toFixed(1)} m`
            : '无法获取坐标（未命中地球表面）';
        const canvasRect = this.viewer.scene.canvas.getBoundingClientRect();
        const containerRect = this.viewer.container.getBoundingClientRect();
        this.infoElement.style.display = 'block';
        const left = this.lastPosition.x + canvasRect.left - containerRect.left + 12;
        const top = this.lastPosition.y + canvasRect.top - containerRect.top + 12;
        this.infoElement.style.left = `${Math.max(4, Math.min(left, this.viewer.container.clientWidth - this.infoElement.offsetWidth - 4))}px`;
        this.infoElement.style.top = `${Math.max(4, Math.min(top, this.viewer.container.clientHeight - this.infoElement.offsetHeight - 4))}px`;

        this.infoTimer = setTimeout(() => {
            this.infoElement && (this.infoElement.style.display = 'none');
            this.infoTimer = undefined;
        }, 3000);
    }
}

/**
 * 从历史标绘列表接口抓取标绘项，供「历史标绘」子菜单使用。
 * 列表接口返回 [{ key?, label?, url? | json? }, ...]，其中 url 为标绘 JSON 的可访问地址。
 */
export async function fetchHistoryPlots(url: string): Promise<WmcsHistoryPlotItem[]> {
    const resp = await fetch(url);
    if (!resp.ok) return [];
    let list: { key?: string; label?: string; url?: string; json?: string | WmcsSceneData }[];
    try {
        list = (await resp.json()) as typeof list;
    } catch {
        return [];
    }
    // 打包部署到纯静态托管时，接口可能不可用或被网关统一包装成非数组，
    // 一律降级为空列表，避免在下方 .filter 处抛错阻断示例。
    if (!Array.isArray(list)) return [];
    return list
        .filter((item) =>
            item.key !== undefined || item.label !== undefined || item.url !== undefined || item.json !== undefined
        )
        .map((item, index) => ({
            key: item.key ?? `history-${index}`,
            label: item.label ?? item.key ?? `历史标绘 ${index + 1}`,
            json: (item.json ?? item.url) as string | WmcsSceneData
        }));
}

/**
 * 将导出的标绘 JSON 保存到服务端接口（如写入目录），返回保存的文件名。
 * 接口约定：POST { filename?, json } → { ok?, filename? }。
 */
export async function saveSceneToServer(
    url: string,
    data: WmcsSceneData,
    filename?: string
): Promise<string> {
    const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, json: data })
    });
    if (!resp.ok) {
        throw new Error(`保存标绘 JSON 失败：${resp.status}`);
    }
    const result = (await resp.json()) as { filename?: string };
    return result.filename ?? filename ?? '';
}
