/**
 * plot — 军事标绘模块（由 cesium-plot-js 移植）。
 *
 * 每个图形为独立类，构造函数统一为：
 *   new 类名(cesium: Cesium, viewer: Cesium.Viewer, style?: PolygonStyle | LineStyle)
 *
 * 实例方法：
 *   hide / show / flash / startGrowthAnimation / remove / on / off
 *
 * 事件：drawStart / drawUpdate / drawEnd / editStart / editEnd
 */

// ─── arrow：箭头类（polygon 类型） ───────────────────────────────────────
export { default as FineArrow } from './arrow/fine-arrow';
export { default as AttackArrow } from './arrow/attack-arrow';
export { default as SwallowtailAttackArrow } from './arrow/swallowtail-attack-arrow';
export { default as SquadCombat } from './arrow/squad-combat';
export { default as SwallowtailSquadCombat } from './arrow/swallowtail-squad-combat';
export { default as StraightArrow } from './arrow/straight-arrow';
export { default as CurvedArrow } from './arrow/curved-arrow';
export { default as AssaultDirection } from './arrow/assault-direction';
export { default as DoubleArrow } from './arrow/double-arrow';

// ─── line：线类 ─────────────────────────────────────────────────────────
export { default as FreehandLine } from './line/freehand-line';
export { default as Curve } from './line/curve';
export {
    default as EightShape,
    EightCharacter,
    EightShapeFactory,
    type EightShapeCoordinate,
    type EightShapeExport,
    type EightShapePoints
} from './line/eight-shape';

// ─── polygon：面类 ──────────────────────────────────────────────────────
export { default as Polygon } from './polygon/polygon';
export { default as Reactangle } from './polygon/rectangle';
export { default as Triangle } from './polygon/triangle';
export { default as Circle } from './polygon/circle';
export { default as Ellipse } from './polygon/ellipse';
export { default as Lune } from './polygon/lune';
export { default as GatheringPlace } from './polygon/gatheringPlace';
export { default as FreehandPolygon } from './polygon/freehand-polygon';

// ─── 统一管理器 ──────────────────────────────────────────────────────────
// PlotDrawer：20 种标绘图形统一创建/切换/清除/绘制开关 + 内置分步悬浮提示；
// PLOT_SHAPE_NAMES / PLOT_SHAPE_LABELS / PLOT_SHAPE_HINTS：图形清单、中文名、分步提示。
export {
    PLOT_SHAPE_HINTS,
    PLOT_SHAPE_LABELS,
    PLOT_SHAPE_NAMES,
    PlotDrawer,
    type PlotDrawerOptions,
    type PlotShapeName
} from './drawer';

// ─── 类型 ───────────────────────────────────────────────────────────────
export type {
    EventType,
    EventListener,
    GeometryStyle,
    GrowthAnimationOpts,
    LineStyle,
    PolygonStyle,
    State,
    VisibleAnimationOpts
} from './interface';
