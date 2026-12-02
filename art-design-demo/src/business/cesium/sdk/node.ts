/**
 * @wmcs/cesium Node 安全入口。
 *
 * 这里只导出不依赖 DOM、Canvas、WebGL 和 Viewer 的纯计算能力，避免 Node 运行时
 * 加载浏览器样式和图层实现。新增导出前必须确认其模块顶层没有浏览器副作用。
 */
export {
  GEOGRAPHIC_GRID_DEFINITIONS,
  GEOGRAPHIC_LEVEL0,
  getGeographicGridCell,
  getGeographicGridCode,
  getGeographicGridDefinition,
  type GeographicGridCell,
  type GeographicGridDefinition,
  type GeographicGridDisplayLevel,
  type GeographicGridLevel,
  type GeographicLevel0Definition
} from './grid/grid-code';

export {
  gridGeometryToCells,
  gridGeometryToPoints,
  pointInPolygon,
  type GridCoordinate,
  type GridGeometry,
  type GridGeometryType,
  type GridQueryCell
} from './beidou-grid3d/grid-query';
