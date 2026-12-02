/**
 * 非响应式运行时句柄
 * ------------------------------------------------------------------
 * Viewer / Entity / Cartesian3 一旦被 Vue 响应式代理包一层，性能会掉、
 * 内存也回收不掉。统一放这里；Pinia 只存可序列化的业务状态。
 */

import type { Viewer } from 'cesium'
import type { BuildingRecord } from '@demo/types'

export const runtime: {
  viewer: Viewer | null
  selected: BuildingRecord | null
  hovered: BuildingRecord | null
} = {
  viewer: null,
  selected: null,
  hovered: null
}
