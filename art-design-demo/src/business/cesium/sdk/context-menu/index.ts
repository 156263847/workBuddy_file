/**
 * context-menu — Viewer 全局右键菜单。
 *
 * 仅依赖 plot 目录的公开出口（index.ts），不直接触碰内部实现。
 */
export { WmcsContextMenu, fetchHistoryPlots, saveSceneToServer } from './context-menu';
export { WmcsDraggablePointer } from './draggable-pointer';
export type {
    DraggablePointerCoordinate,
    DraggablePointerOptions,
    DraggablePointerState
} from './draggable-pointer';
export type {
    ContextMenuCoordinate,
    WmcsContextMenuAction,
    WmcsContextMenuActionType,
    WmcsContextMenuAnnotationAction,
    WmcsContextMenuDrawAction,
    WmcsContextMenuItem,
    WmcsContextMenuOptions,
    WmcsHistoryRouteData,
    WmcsHistoryRouteLineFeature,
    WmcsHistoryRouteGroup,
    WmcsHistoryRouteItem,
    WmcsHistoryPlotItem,
    WmcsSceneData
} from './context-menu';
