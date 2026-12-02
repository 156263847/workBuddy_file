/**
 * 轨迹回放模块
 * ------------------------------------------------------------------
 * 路线用 Catmull-Rom 插值成平滑曲线；车辆位置每帧用 CallbackProperty
 * 之外的最轻方式更新（直接改 position），避免每帧重建实体。
 */

import * as Cesium from 'cesium'
import type { Entity, Viewer } from 'cesium'
import { buildRouteSamples, sampleCatmullRom } from '@demo/cesium/coordinate'
import type { LonLat, TrackModule } from '@demo/types'
import { normalizeHex } from '@demo/utils/color'

const LOOP_SECONDS = 24

function glowMaterial(color: string): Cesium.PolylineGlowMaterialProperty {
  return new Cesium.PolylineGlowMaterialProperty({
    glowPower: 0.18,
    color: Cesium.Color.fromCssColorString(color)
  })
}

export function createTrack(viewer: Viewer, route: readonly LonLat[], accent: string): TrackModule {
  if (route.length < 2) throw new Error('track: route 至少需要两个航点')

  const color = normalizeHex(accent)
  const samples = buildRouteSamples(route, 12)
  const positions = Cesium.Cartesian3.fromDegreesArray(samples.flat())

  const path: Entity = viewer.entities.add({
    polyline: {
      positions,
      width: 3,
      material: glowMaterial(color)
    }
  })

  const vehicle: Entity = viewer.entities.add({
    position: Cesium.Cartesian3.fromDegrees(route[0][0], route[0][1], 14),
    point: {
      pixelSize: 11,
      color: Cesium.Color.fromCssColorString(color),
      outlineColor: Cesium.Color.WHITE,
      outlineWidth: 2
    },
    label: {
      text: '巡检车',
      font: '11px sans-serif',
      fillColor: Cesium.Color.WHITE,
      pixelOffset: new Cesium.Cartesian2(0, -18)
    },
    properties: { ignorePick: true }
  })

  let progress = 0
  let current: LonLat = route[0]

  return {
    update(dt: number): void {
      progress = (progress + dt / LOOP_SECONDS) % 1
      current = sampleCatmullRom(route, progress)
      vehicle.position = new Cesium.ConstantPositionProperty(
        Cesium.Cartesian3.fromDegrees(current[0], current[1], 14)
      )
    },

    getPosition(): { lon: number; lat: number } {
      return { lon: current[0], lat: current[1] }
    },

    getProgress(): number {
      return progress
    },

    setAccent(hex: string): void {
      const c = Cesium.Color.fromCssColorString(normalizeHex(hex))
      const polyline = path.polyline
      // PolylineGlow 材质必须整体替换，改 color 不生效
      if (polyline) polyline.material = glowMaterial(normalizeHex(hex))
      const point = vehicle.point
      if (point) point.color = new Cesium.ConstantProperty(c)
    },

    setVisible(visible: boolean): void {
      // 车辆常显，只藏路径与垂线，避免用户看不到目标
      path.show = visible
    },

    destroy(): void {
      if (viewer.entities.contains(path)) viewer.entities.remove(path)
      if (viewer.entities.contains(vehicle)) viewer.entities.remove(vehicle)
    }
  }
}
