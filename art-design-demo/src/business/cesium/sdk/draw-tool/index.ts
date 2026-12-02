/**
 * draw-tool — 图上测量工具（点位/线/面绘制与测距/测面）。
 *
 * DrawTool：CustomDataSource 管理实体；绘制期间右击结束，
 * isDrawing 供全局右键菜单避让；stop/clearAll/destroy 生命周期管理。
 */
export { DrawTool } from './draw-tool';
export type {
    DrawResult,
    DrawToolCallback,
    DrawToolEventType,
    DrawToolOptions,
    DrawToolStyles,
    DrawToolType
} from './draw-tool';
