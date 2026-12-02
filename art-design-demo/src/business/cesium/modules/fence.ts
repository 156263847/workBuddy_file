/**
 * 电子围栏模块
 * ------------------------------------------------------------------
 * 面用于可视，Polyline 用于描边（Windows / ANGLE 下 polygon.outline
 * 支持不稳定）。越界判定用射线法，支持凹多边形。
 */

import * as Cesium from 'cesium'
import type { Entity, Viewer } from 'cesium'
import { pointInPolygon } from '@demo/cesium/coordinate'
import type { FenceModule, LonLat } from '@demo/types'
import { normalizeHex } from '@demo/utils/color'

export function createFence(viewer: Viewer, ring: readonly LonLat[], accent: string): FenceModule {
  let color = normalizeHex(accent)
  const positions = Cesium.Cartesian3.fromDegreesArray(ring.flat())

  const area: Entity = viewer.entities.add({
    polygon: {
      hierarchy: new Cesium.PolygonHierarchy(positions),
      height: 0,
      material: Cesium.Color.fromCssColorString(color).withAlpha(0.07),
      outline: false
    }
  })

  const border: Entity = viewer.entities.add({
    polyline: {
      positions: [...positions, positions[0]],
      width: 2,
      material: Cesium.Color.fromCssColorString(color)
    }
  })

  return {
    contains(lon: number, lat: number): boolean {
      return pointInPolygon(lon, lat, ring)
    },

    setAccent(hex: string): void {
      color = normalizeHex(hex)
      const c = Cesium.Color.fromCssColorString(color)
      const polygon = area.polygon
      if (polygon) polygon.material = new Cesium.ColorMaterialProperty(c.withAlpha(0.07))
      const polyline = border.polyline
      if (polyline) polyline.material = new Cesium.ColorMaterialProperty(c)
    },

    setVisible(visible: boolean): void {
      area.show = visible
      border.show = visible
    },

    destroy(): void {
      if (viewer.entities.contains(area)) viewer.entities.remove(area)
      if (viewer.entities.contains(border)) viewer.entities.remove(border)
    }
  }
}
