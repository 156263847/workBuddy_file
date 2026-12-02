/**
 * 场景配置（唯一可调参数入口）
 * ------------------------------------------------------------------
 * 换项目时只改本文件；业务模块不读其他配置源。
 * 坐标系全链路 WGS84。若底图换成高德 / 腾讯（GCJ-02），业务点会整体
 * 偏移 300–600 米，必须先纠偏。
 */

import type { BaseLayerType, LonLat } from '@demo/types'

export const CENTER = { lon: 116.3975, lat: 39.9087 } as const

export const CAMPUS_SPAN = { lon: 0.0468, lat: 0.0362 } as const

/** 电子围栏顶点环（射线法判定，支持凹多边形） */
export const FENCE_RING: LonLat[] = [
  [116.3933, 39.9069],
  [116.4017, 39.9069],
  [116.4025, 39.9099],
  [116.3993, 39.9117],
  [116.3945, 39.9113],
  [116.3925, 39.9089]
]

/** 巡检路线航点，会被 Catmull-Rom 插值成平滑曲线 */
export const ROUTE: LonLat[] = [
  [116.394, 39.9077],
  [116.397, 39.9072],
  [116.4005, 39.9076],
  [116.402, 39.9093],
  [116.401, 39.9102],
  [116.399, 39.911],
  [116.3958, 39.9112],
  [116.3938, 39.9098],
  [116.3932, 39.9085]
]

/** 相机入场视角：高空斜俯瞰 */
export const CAMERA_HOME = {
  lon: CENTER.lon,
  lat: CENTER.lat - 0.01383,
  height: 4200,
  heading: 0,
  pitch: -70
} as const

export const BASE_LAYER: BaseLayerType = 'esri'

/** 全站色板：一个色相 + 一个语义色，其余为白 / 灰阶 */
export const THEME = {
  primary: '#35D0DA',
  primaryDeep: '#1B8F99',
  model: '#FFFFFF',
  modelEdge: 'rgba(150, 190, 205, 0.75)',
  danger: '#FF6B5E',
  text: '#D8E6EE',
  muted: '#7B93A3',
  bg: '#0B1118'
} as const

export const ACCENT_PRESETS = [
  '#35D0DA',
  '#4C8DFF',
  '#B478FF',
  '#FFB04C',
  '#37D67A'
] as const

/** 建筑编码：{PREFIX}-{行字母}{列两位}，例如 WG-A01 */
export const BUILDING_CODE_PREFIX = 'WG'

/** 程序生成白模网格（OSM 数据接入后仅作降级用） */
export const BUILDING_GRID = { cols: 18, rows: 14 } as const

/** OSM BBOX 顺序：[南, 西, 北, 东] */
export const OSM_BBOX: readonly [number, number, number, number] = [
  CENTER.lat - CAMPUS_SPAN.lat / 2 - 0.0005,
  CENTER.lon - CAMPUS_SPAN.lon / 2 - 0.0005,
  CENTER.lat + CAMPUS_SPAN.lat / 2 + 0.0005,
  CENTER.lon + CAMPUS_SPAN.lon / 2 + 0.0005
]
