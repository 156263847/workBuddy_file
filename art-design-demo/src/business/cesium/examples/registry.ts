/**
 * 示例注册表（统一单一数据源）
 * ------------------------------------------------------------------
 * 平台自建示例与 wmcs-cesium SDK 迁移示例统一登记在这里。
 * 门户分组、搜索、卡片、路由、组件加载、源码查看全部读取本文件。
 *
 * source = 'builtin' → examples/views/<Component>.vue，由承载页提供 Viewer
 * source = 'sdk'     → examples/sdk/<Component>.vue，示例自行创建 Viewer
 */

export type ExampleStatus = 'stable' | 'beta'
export type ExampleSource = 'builtin' | 'sdk'

export interface ExampleGroup {
  slug: string
  title: string
  description: string
}

export interface ExampleEntry {
  slug: string
  title: string
  group: string
  summary: string
  tags: string[]
  capability: string
  status: ExampleStatus
  order: number
  source: ExampleSource
  /** 组件文件名（不含 .vue），由 source 决定所在目录 */
  component: string
}

export const EXAMPLE_GROUPS: ExampleGroup[] = [
  { slug: 'quickstart', title: '快速上手', description: 'Viewer 创建、相机控制与信息牌' },
  { slug: 'basemap', title: '底图与图层', description: '影像底图、蒙版、区域与边界图层' },
  { slug: 'entity', title: '实体与标注', description: '点线面、图标、标牌与作业点' },
  { slug: 'plot', title: '标绘与测量', description: '军事标绘、右键菜单与图上绘制' },
  { slug: 'grid', title: '网格与瓦片', description: '北斗网格、四叉树与瓦片调度' },
  { slug: 'weather', title: '气象与特效', description: '雷达、风场、云图与天气粒子' },
  { slug: 'business', title: '业务场景', description: '白模拾取、围栏报警、轨迹与行业应用' }
]

/** 平台自建示例（承载页提供 Viewer，接入参数调试台与场景快照） */
const BUILTIN: ExampleEntry[] = [
  {
    slug: 'viewer-basics', title: 'Viewer 初始化', group: 'quickstart',
    summary: '创建 Viewer、设置相机入场视角与场景参数',
    tags: ['viewer', '相机', '初始化'], capability: 'Cesium.Viewer',
    status: 'stable', order: 1, source: 'builtin', component: 'ViewerBasics'
  },
  {
    slug: 'base-layers', title: '底图切换', group: 'basemap',
    summary: '在 Esri / OSM / 高德之间切换影像底图',
    tags: ['底图', 'imagery', '图层'], capability: 'ImageryLayer',
    status: 'stable', order: 1, source: 'builtin', component: 'BaseLayers'
  },
  {
    slug: 'entity-primitives', title: '点线面实体', group: 'entity',
    summary: '用 Entity API 绘制点、折线、多边形并绑定属性',
    tags: ['entity', '点线面', '拾取'], capability: 'Entity API',
    status: 'stable', order: 1, source: 'builtin', component: 'EntityPrimitives'
  },
  {
    slug: 'billboard-label', title: '图标标注', group: 'entity',
    summary: 'Billboard 与 Label 组合，随相机距离显隐',
    tags: ['billboard', 'label', '标注'], capability: 'Billboard / Label',
    status: 'stable', order: 2, source: 'builtin', component: 'BillboardLabel'
  },
  {
    slug: 'polyline-glow', title: '发光轨迹线', group: 'entity',
    summary: 'PolylineGlow 材质与动态流动效果',
    tags: ['polyline', 'glow', '轨迹'], capability: 'PolylineGlow',
    status: 'beta', order: 3, source: 'builtin', component: 'PolylineGlow'
  },
  {
    slug: 'building-3d', title: '建筑白模拾取', group: 'business',
    summary: '程序生成白模、三态配色与建筑编码弹窗',
    tags: ['白模', '拾取', 'cityBase'], capability: 'CityModule',
    status: 'stable', order: 1, source: 'builtin', component: 'Building3d'
  },
  {
    slug: 'fence-alarm', title: '电子围栏报警', group: 'business',
    summary: '射线法越界判定、边沿触发与冷却报警',
    tags: ['围栏', '报警', '射线法'], capability: 'FenceModule',
    status: 'stable', order: 2, source: 'builtin', component: 'FenceAlarm'
  },
  {
    slug: 'track-replay', title: '轨迹回放', group: 'business',
    summary: 'Catmull-Rom 插值平滑航迹与车辆动画',
    tags: ['轨迹', 'Catmull-Rom', '动画'], capability: 'TrackModule',
    status: 'stable', order: 3, source: 'builtin', component: 'TrackReplay'
  }
]

/**
 * SDK 迁移示例：slug | 标题 | 分组 | 说明 | 标签 | 能力
 * 组件名由 slug 转 PascalCase + Example 得到，避免重复维护。
 */
const SDK_ROWS: [string, string, string, string, string, string][] = [
  ['wmcs-viewer', 'WmcsViewer', 'quickstart', 'SDK 入口：创建 Viewer、默认保障底图与导航控件', 'viewer,SDK,底图', 'WmcsViewer'],
  ['basic-panel', '地理信息牌', 'quickstart', '锚定经纬度的 HTML 面板与视距显隐', '面板,标注,锚点', 'BasicPanelLayer'],
  ['div-indicator', '可拖拽信息牌', 'quickstart', '地理锚点 DIV 指示牌与拖拽交互', 'DIV,拖拽,标注', 'WmcsDivIndicator'],
  ['draggable-pointer', '拖拽指针', 'quickstart', '地球上可拖拽的指针标记', '指针,拖拽,交互', 'WmcsDraggablePointer'],

  ['mask-layer', '全球蒙版', 'basemap', '可调整颜色与透明度的地球蒙版', '蒙版,地球,材质', 'MaskLayer'],
  ['mask-layer-region', '区域挖孔蒙版', 'basemap', '按 GeoJSON 区域在蒙版上挖孔', '蒙版,GeoJSON,区域', 'MaskLayerRegion'],
  ['region-layer', '区域图层', 'basemap', '数据驱动的多边形、边界与中心名称', '区域,多边形,GeoJSON', 'RegionLayer'],
  ['geographic-grid-imagery-provider', '网格影像图层', 'basemap', '把经纬网格烘焙为影像瓦片', '网格,影像,瓦片', 'GeographicGridImageryProvider'],
  ['contour-imagery', '等值面影像', 'basemap', '标量场等值面与等值线烘焙进瓦片', '等值线,气象,瓦片', 'ContourImageryLayer'],
  ['wind-barb-imagery', '风羽影像瓦片', 'basemap', '标准风羽烘焙进影像瓦片并贴地', '风羽,影像,气象', 'WindBarbImageryLayer'],

  ['operation-point-layer', '作业点图层', 'entity', '作业点位、范围圈与右键业务菜单', '作业点,范围圈,菜单', 'OperationPointLayer'],
  ['warning-area-marker', '预警区标注', 'entity', '预警面与图标标注组合展示', '预警,标注,图标', 'WarningAreaLayer'],
  ['light-cone', '光锥图层', 'entity', 'GPU 批量光锥与拾取高亮', '光锥,实例化,拾取', 'LightConeLayer'],
  ['hemisphere-radar', '半球雷达', 'entity', '半球扫描范围与方位扇区', '雷达,扇区,扫描', 'HemisphereRadarLayer'],

  ['plot', '军事标绘', 'plot', '箭头、多边形等标绘图形与生长动画', '标绘,箭头,绘制', 'PlotDrawer'],
  ['context-menu', '全局右键菜单', 'plot', '复制属性、测距测面、清除等右键能力', '右键菜单,测量,清除', 'WmcsContextMenu'],
  ['dig-box', '四角网格体', 'plot', '由四个角点生成水平与垂直线框网格', '网格体,线框,四角点', 'DigBoxPrimitive'],
  ['eight-shape', '八形标绘', 'plot', '八形状军事标绘图形', '标绘,八 shape,图形', 'EightShape'],

  ['beidou-grid3-d', '北斗网格体', 'grid', 'GPU 实例化九级三维网格体', '北斗,网格,实例化', 'BeidouGrid3DPrimitive'],
  ['grid3-d-layer', '三维网格图层', 'grid', '水平剖分与垂直分层的 3D 网格', '网格,三维,体素', 'Grid3DLayer'],
  ['grid-instance', '实例化网格', 'grid', '单次 Draw Call 绘制视域内网格单元', '网格,实例化,性能', 'GridInstanceLayer'],
  ['ground-grid-layer', '贴地网格', 'grid', '贴地的九级经纬网格与单元格选中', '网格,贴地,编码', 'GroundGridLayer'],
  ['grid-query-view', '网格查询', 'grid', '按网格编码查询与定位单元格', '网格,编码,查询', 'getGeographicGridCode'],
  ['grid-integration-view', '网格集成', 'grid', '多种网格图层的集成展示', '网格,集成,图层', 'GridLayer'],
  ['tile-manager-integration-view', '瓦片调度集成', 'grid', '按视域增量加载与卸载网格瓦片', '瓦片,调度,LOD', 'TileManager'],
  ['quadtree-primitive', '四叉树图元', 'grid', '参考 Cesium 的 LOD 瓦片调度实现', '四叉树,LOD,瓦片', 'QuadtreePrimitive'],

  ['weather-layer', '气象场叠加', 'weather', 'Worker 预处理 + GPU 纹理的气象场填色', '气象,场,等值线', 'WeatherLayer'],
  ['wind-field', '风场数据', 'weather', '规则网格 u/v 风分量抽稀与统计', '风场,气象,数据', 'WindFieldLayer'],
  ['wind-barb', '风羽图层', 'weather', 'GPGPU 屏幕空间标准气象风羽', '风羽,气象,GPGPU', 'WindBarbLayer'],
  ['cloud-layer', '体积云层', 'weather', 'PostProcessStage 后处理体积云', '云,后处理,体积', 'CloudLayer'],
  ['rain-layer', '全屏降雨', 'weather', 'Canvas 覆盖层雨丝与阴天氛围', '降雨,Canvas,天气', 'RainLayer'],
  ['particle-rain-layer', '粒子降雨', 'weather', '局部区域粒子系统雨滴', '降雨,粒子,天气', 'ParticleRainLayer'],
  ['particle-snow-layer', '粒子降雪', 'weather', '局部区域粒子系统雪花', '降雪,粒子,天气', 'ParticleSnowLayer'],
  ['lightning-layer', '闪电雷击', 'weather', '几何主通道与后处理环境补光', '闪电,后处理,天气', 'LightningLayer'],
  ['post-process-fog-layer', '高度雾', 'weather', '沿视线解析积分的后处理高度雾', '雾,后处理,大气', 'PostProcessFogLayer'],
  ['flight-animation', '相机飞行', 'weather', 'Hermite 曲线飞行与逐帧标点', '飞行,相机,轨迹', 'FlightAnimation'],

  ['ground-work', '地面作业动画', 'business', '火箭高炮轨迹与爆炸粒子动画', '作业,火箭,高炮', 'GroundWorkAnimation'],
  ['echarts-lines-layer', '流线图层', 'business', 'Cesium 投影 + ECharts 方向粒子流线', '流线,ECharts,轨迹', 'EchartsLinesLayer'],
  ['echarts-pie-layer', '环形饼图', 'business', '锚定经纬度的 ECharts 环形饼图', '饼图,ECharts,统计', 'EchartsPieLayer']
]

function pascalFromSlug(slug: string): string {
  const core = slug
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
  return `${core}Example`
}

const SDK: ExampleEntry[] = SDK_ROWS.map(
  ([slug, title, group, summary, tags, capability], index) => ({
    slug,
    title,
    group,
    summary,
    tags: tags.split(','),
    capability,
    status: 'stable' as const,
    order: index + 1,
    source: 'sdk' as const,
    component: pascalFromSlug(slug)
  })
)

export const EXAMPLES: ExampleEntry[] = [...BUILTIN, ...SDK]

export const STATUS_LABEL: Record<ExampleStatus, string> = {
  stable: '稳定',
  beta: '实验'
}

export const SOURCE_LABEL: Record<ExampleSource, string> = {
  builtin: '平台',
  sdk: 'SDK'
}

/** 按 slug 取示例，供动态路由与承载页使用 */
export function findExample(slug: string): ExampleEntry | undefined {
  return EXAMPLES.find((item) => item.slug === slug)
}

/** 按分组归类并保持 order 顺序，供门户导航使用 */
export function groupExamples(): (ExampleGroup & { items: ExampleEntry[] })[] {
  return EXAMPLE_GROUPS.map((group) => ({
    ...group,
    items: EXAMPLES.filter((item) => item.group === group.slug).sort((a, b) => a.order - b.order)
  }))
}

/** 全文搜索：标题 / 摘要 / 标签 / 能力 / 来源 */
export function searchExamples(query: string): ExampleEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return EXAMPLES
  return EXAMPLES.filter((item) =>
    [item.title, item.summary, item.capability, SOURCE_LABEL[item.source], ...item.tags]
      .join(' ')
      .toLowerCase()
      .includes(q)
  )
}

/** 承载页用它定位组件文件，两处示例共用同一套加载逻辑 */
export function componentGlobKey(entry: ExampleEntry): string {
  return entry.source === 'sdk'
    ? `../../examples/sdk/${entry.component}.vue`
    : `../../examples/views/${entry.component}.vue`
}
