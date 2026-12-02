/**
 * 全局共享类型
 * ------------------------------------------------------------------
 * 所有模块都从这里拿接口，避免各写一份结构导致悄悄漂移。
 */

import type { Cartesian3, Entity } from 'cesium'

/** 经纬度元组：顺序固定为 [lon, lat]，杜绝写成 [lat, lon] */
export type LonLat = readonly [number, number]

/** 建筑记录：可序列化部分 */
export interface BuildingSummary {
  code: string
  lon: number
  lat: number
  height: number
  kind: 'generated' | 'osm'
}

/** 建筑记录：三维运行时部分（不进 Pinia） */
export interface BuildingRecord extends BuildingSummary {
  center: Cartesian3
  entity: Entity
}

/** 所有三维业务模块的统一出口：必须有 destroy */
export interface SceneModule {
  destroy(): void
  setAccent?(hex: string): void
  setVisible?(visible: boolean): void
}

export interface CityModule extends SceneModule {
  readonly records: readonly BuildingRecord[]
  build(): void
  find(entity: Entity): BuildingRecord | null
  setHover(record: BuildingRecord | null): void
  setSelected(record: BuildingRecord | null): void
  setAccent(hex: string): void
  setVisible(visible: boolean): void
}

export interface FenceModule extends SceneModule {
  contains(lon: number, lat: number): boolean
  setAccent(hex: string): void
  setVisible(visible: boolean): void
}

export interface TrackModule extends SceneModule {
  update(dt: number): void
  getPosition(): { lon: number; lat: number }
  getProgress(): number
  setAccent(hex: string): void
  setVisible(visible: boolean): void
}

export interface PickerModule extends SceneModule {
  destroy(): void
}

/** 一个强调色派生出的整套令牌，CSS 与 Cesium 共用 */
export interface AccentTokens {
  primary: string
  deep: string
  hover: string
  weak: string
  line: string
}

export type BaseLayerType = 'esri' | 'osm' | 'gaode'

export interface AlarmRecord {
  id: number
  time: string
  text: string
  lon: number
  lat: number
}
