/**
 * 示例注册表（P0 单一数据源）
 * ------------------------------------------------------------------
 * 门户的分组、搜索、卡片、路由全部从这里读。
 * 新增示例只需三步：写组件 → 在本文件登记一条 → 放进 views/ 目录。
 * P1 会把缩略图、代码片段、参数 schema 也挂到这里。
 */

export type ExampleStatus = 'stable' | 'beta' | 'hidden'

export interface ExampleGroup {
  slug: string
  title: string
  description: string
}

export interface ExampleEntry {
  /** 路由 /examples/:slug 的唯一标识，同时对应 views/ 下的组件文件名 */
  slug: string
  title: string
  /** 所属分组 slug */
  group: string
  /** 一句话说明 */
  summary: string
  /** 搜索与筛选用的标签 */
  tags: string[]
  /** 对应的 Cesium / SDK 能力名 */
  capability: string
  status: ExampleStatus
  /** 组内排序 */
  order: number
}

export const EXAMPLE_GROUPS: ExampleGroup[] = [
  { slug: 'quickstart', title: '快速开始', description: 'Viewer 创建与相机控制的最小示例' },
  { slug: 'basemap', title: '底图与图层', description: '影像底图切换、图层透明度管理' },
  { slug: 'entities', title: '实体与标绘', description: '点线面、图标标注、发光轨迹' },
  { slug: 'business', title: '业务场景', description: '白模拾取、围栏报警、轨迹回放' }
]

export const EXAMPLES: ExampleEntry[] = [
  {
    slug: 'viewer-basics',
    title: 'Viewer 初始化',
    group: 'quickstart',
    summary: '创建 Viewer、设置相机入场视角与场景参数',
    tags: ['viewer', '相机', '初始化'],
    capability: 'Cesium.Viewer',
    status: 'stable',
    order: 1
  },
  {
    slug: 'base-layers',
    title: '底图切换',
    group: 'basemap',
    summary: '在 Esri / OSM / 高德之间切换影像底图',
    tags: ['底图', 'imagery', '图层'],
    capability: 'ImageryLayer',
    status: 'stable',
    order: 1
  },
  {
    slug: 'entity-primitives',
    title: '点线面实体',
    group: 'entities',
    summary: '用 Entity API 绘制点、折线、多边形并绑定属性',
    tags: ['entity', '点线面', '拾取'],
    capability: 'Entity API',
    status: 'stable',
    order: 1
  },
  {
    slug: 'billboard-label',
    title: '图标标注',
    group: 'entities',
    summary: 'Billboard 与 Label 组合，随相机距离显隐',
    tags: ['billboard', 'label', '标注'],
    capability: 'Billboard / Label',
    status: 'stable',
    order: 2
  },
  {
    slug: 'polyline-glow',
    title: '发光轨迹线',
    group: 'entities',
    summary: 'PolylineGlow 材质与动态流动效果',
    tags: ['polyline', 'glow', '轨迹'],
    capability: 'PolylineGlow',
    status: 'beta',
    order: 3
  },
  {
    slug: 'building-3d',
    title: '建筑白模拾取',
    group: 'business',
    summary: '程序生成白模、三态配色与建筑编码弹窗',
    tags: ['白模', '拾取', 'cityBase'],
    capability: 'CityModule',
    status: 'stable',
    order: 1
  },
  {
    slug: 'fence-alarm',
    title: '电子围栏报警',
    group: 'business',
    summary: '射线法越界判定、边沿触发与冷却报警',
    tags: ['围栏', '报警', '射线法'],
    capability: 'FenceModule',
    status: 'stable',
    order: 2
  },
  {
    slug: 'track-replay',
    title: '轨迹回放',
    group: 'business',
    summary: 'Catmull-Rom 插值平滑航迹与车辆动画',
    tags: ['轨迹', 'Catmull-Rom', '动画'],
    capability: 'TrackModule',
    status: 'stable',
    order: 3
  }
]

export const STATUS_LABEL: Record<ExampleStatus, string> = {
  stable: '稳定',
  beta: '实验',
  hidden: '隐藏'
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

/** 全文搜索：标题 / 摘要 / 标签 / 能力名 */
export function searchExamples(query: string): ExampleEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return EXAMPLES
  return EXAMPLES.filter((item) =>
    [item.title, item.summary, item.capability, ...item.tags].join(' ').toLowerCase().includes(q)
  )
}
