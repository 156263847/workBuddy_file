/**
 * 坐标与几何工具
 * ------------------------------------------------------------------
 * 全链路 WGS84。经纬度一律用 [lon, lat] 元组，避免顺序写反。
 */

import * as Cesium from 'cesium'
import type { LonLat } from '@demo/types'

export function toCartesian(lon: number, lat: number, height = 0): Cesium.Cartesian3 {
  return Cesium.Cartesian3.fromDegrees(lon, lat, height)
}

/** 射线法：判断点是否在多边形内，支持凹多边形 */
export function pointInPolygon(lon: number, lat: number, ring: readonly LonLat[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const intersects =
      yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    if (intersects) inside = !inside
  }
  return inside
}

/** 均匀 Catmull-Rom 插值：t ∈ [0, 1] 对应整条路线 */
export function sampleCatmullRom(points: readonly LonLat[], t: number): LonLat {
  const n = points.length
  if (n === 0) return [0, 0]
  if (n === 1) return points[0]

  const clamped = Math.min(1, Math.max(0, t))
  const scaled = clamped * (n - 1)
  const i = Math.min(Math.floor(scaled), n - 2)
  const f = scaled - i
  const p0 = points[Math.max(0, i - 1)]
  const p1 = points[i]
  const p2 = points[i + 1]
  const p3 = points[Math.min(n - 1, i + 2)]

  const interpolate = (a: number, b: number, c: number, d: number): number =>
    0.5 *
    (2 * b +
      (-a + c) * f +
      (2 * a - 5 * b + 4 * c - d) * f * f +
      (-a + 3 * b - 3 * c + d) * f * f * f)

  return [
    interpolate(p0[0], p1[0], p2[0], p3[0]),
    interpolate(p0[1], p1[1], p2[1], p3[1])
  ]
}

/** 把路线离散成 Polyline 用的点列 */
export function buildRouteSamples(route: readonly LonLat[], perSegment = 12): LonLat[] {
  const result: LonLat[] = []
  for (let i = 0; i < route.length - 1; i++) {
    for (let j = 0; j < perSegment; j++) {
      result.push(sampleCatmullRom(route, (i + j / perSegment) / (route.length - 1)))
    }
  }
  result.push(route[route.length - 1])
  return result
}
