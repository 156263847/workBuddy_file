import type { Ellipsoid, Scene } from 'cesium';
import type { QuadtreeTile } from './quadtree-tile';

/** 瓦片经纬度范围（弧度）。 */
export interface QuadtreeTileBounds {
    west: number;
    south: number;
    east: number;
    north: number;
}

/** 瓦片加载状态：loading 等待数据，renderable 可以渲染。 */
export type QuadtreeTileState = 'loading' | 'renderable';

/** 每帧调度的统计信息。 */
export interface QuadtreePrimitiveStats {
    /** 本帧访问（遍历）的瓦片数。 */
    tilesVisited: number;
    /** 本帧被剔除的瓦片数。 */
    tilesCulled: number;
    /** 本帧进入渲染队列的瓦片数。 */
    tilesRendered: number;
    /** 本帧访问到的最大层级。 */
    maxDepthVisited: number;
    /** 本帧因等待子级数据而"凑合"渲染的瓦片数。 */
    tilesWaitingForChildren: number;
}

export interface QuadtreePrimitiveOptions {
    /** Cesium 场景，调度器从中读取相机与画布尺寸；autoUpdate 时挂载其 preRender。 */
    scene: Scene;
    /** 剖分椭球，默认 Ellipsoid.WGS84。 */
    ellipsoid?: Ellipsoid;
    /** 允许的最大屏幕空间误差（像素），越大渲染的瓦片越少。默认 2，同 Cesium 默认值。 */
    maximumScreenSpaceError?: number;
    /** 瓦片缓存上限，默认 100；不影响画面质量。 */
    tileCacheSize?: number;
    /** 等待加载的后代数量超过该值时只加载当前瓦片（先出内容再逐步细化），默认 20。 */
    loadingDescendantLimit?: number;
    /** 是否预加载被渲染瓦片的祖先，默认 true（优化缩小/平移体验）。 */
    preloadAncestors?: boolean;
    /** 是否预加载被剔除瓦片的兄弟节点，默认 false。 */
    preloadSiblings?: boolean;
    /** 最大剖分层级，默认 22（约赤道 8 厘米级，防止无限细分）。 */
    maxLevel?: number;
    /** 加载队列每帧处理时间片（毫秒），默认 5。 */
    loadTimeSlice?: number;
    /** 相机到瓦片的最大可见距离（米），超出即剔除，默认 20,000,000。 */
    maxVisibleDistance?: number;
    /** 自定义各级最大几何误差（米，瓦片跨度），默认赤道半周长按层级折半。 */
    getLevelMaximumGeometricError?: (level: number) => number;
    /** 是否允许继续细分该瓦片，默认始终允许（受 maxLevel 约束）。 */
    canRefine?: (tile: QuadtreeTile) => boolean;
    /** 加载优先级（数值小者优先），不提供则保持队列顺序。 */
    computeTileLoadPriority?: (tile: QuadtreeTile) => number;
    /** 瓦片加载回调：业务在此发起数据加载，完成后调用 tile.markRenderable()。 */
    loadTile?: (tile: QuadtreeTile) => void;
    /** 新瓦片创建（首次细分产生）时触发。 */
    onTileCreate?: (tile: QuadtreeTile) => void;
    /** 瓦片被缓存淘汰或全部重建（invalidateAllTiles）时触发，业务在此释放瓦片数据。 */
    onTileEvict?: (tile: QuadtreeTile) => void;
    /** 每帧调度完成后触发，参数为本帧进入渲染队列的瓦片（按由近到远排序）。 */
    onTileSelected?: (tiles: readonly QuadtreeTile[]) => void;
    /** 是否自动挂载 scene.preRender 逐帧调度，默认 true；false 时业务自行调用 update()。 */
    autoUpdate?: boolean;
}
