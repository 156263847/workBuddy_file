/**
 * 建筑白模模块
 * ------------------------------------------------------------------
 * 当前用程序生成网格白模；后续接 OSM / 3D Tiles 时只需替换 build()，
 * 拾取、编码、弹窗、主题色链路完全不用改。
 */

import * as Cesium from 'cesium'
import type { Entity, Viewer } from 'cesium'
import {
  BUILDING_CODE_PREFIX,
  BUILDING_GRID,
  CAMPUS_SPAN,
  CENTER,
  THEME
} from '@demo/config/scene'
import { runtime } from '@demo/runtime'
import type { BuildingRecord, CityModule } from '@demo/types'
import { deriveAccent, normalizeHex } from '@demo/utils/color'

type VisualState = 'normal' | 'hover' | 'selected'

export function createCityBase(
  viewer: Viewer,
  options: { accent?: string } = {}
): CityModule {
  const records: BuildingRecord[] = []
  const entities: Entity[] = []
  const entityMap = new Map<Entity, BuildingRecord>()

  let tokens = deriveAccent(options.accent ?? THEME.primary)
  let hovered: BuildingRecord | null = null
  let selected: BuildingRecord | null = null

  // 全程只复用一个标签实体：160 个悬停标签会拖垮帧率
  const labelGraphics = new Cesium.LabelGraphics({
    show: new Cesium.ConstantProperty(false),
    font: new Cesium.ConstantProperty('12px sans-serif'),
    fillColor: new Cesium.ConstantProperty(Cesium.Color.WHITE),
    showBackground: new Cesium.ConstantProperty(true),
    backgroundColor: new Cesium.ConstantProperty(
      Cesium.Color.fromCssColorString(THEME.bg).withAlpha(0.82)
    ),
    verticalOrigin: new Cesium.ConstantProperty(Cesium.VerticalOrigin.BOTTOM),
    pixelOffset: new Cesium.ConstantProperty(new Cesium.Cartesian2(0, -12)),
    disableDepthTestDistance: new Cesium.ConstantProperty(Number.POSITIVE_INFINITY)
  })
  const labelEntity = viewer.entities.add({
    label: labelGraphics,
    properties: { ignorePick: true }
  })

  function applyStyle(record: BuildingRecord, state: VisualState): void {
    const polygon = record.entity.polygon
    if (!polygon) return
    const color =
      state === 'selected' ? tokens.primary : state === 'hover' ? tokens.hover : THEME.model
    polygon.material = new Cesium.ColorMaterialProperty(
      Cesium.Color.fromCssColorString(color).withAlpha(0.92)
    )
    polygon.outlineColor = new Cesium.ConstantProperty(
      Cesium.Color.fromCssColorString(state === 'normal' ? THEME.modelEdge : tokens.deep)
    )
  }

  function refreshLabel(): void {
    const target = hovered ?? selected
    if (!target) {
      labelGraphics.show = new Cesium.ConstantProperty(false)
      return
    }
    labelGraphics.show = new Cesium.ConstantProperty(true)
    labelGraphics.text = new Cesium.ConstantProperty(target.code)
    labelEntity.position = new Cesium.ConstantPositionProperty(
      Cesium.Cartesian3.fromDegrees(target.lon, target.lat, target.height + 6)
    )
  }

  function addBuilding(record: Omit<BuildingRecord, 'entity' | 'center'>): void {
    const width = CAMPUS_SPAN.lon / BUILDING_GRID.cols
    const depth = CAMPUS_SPAN.lat / BUILDING_GRID.rows
    const w = width * 0.3
    const h = depth * 0.28
    const ring: [number, number][] = [
      [record.lon - w, record.lat - h],
      [record.lon + w, record.lat - h],
      [record.lon + w, record.lat + h],
      [record.lon - w, record.lat + h]
    ]
    // earcut 要求环不闭合：首尾不能重复
    const positions = Cesium.Cartesian3.fromDegreesArray(ring.flat())

    const entity = viewer.entities.add({
      polygon: {
        hierarchy: new Cesium.PolygonHierarchy(positions),
        height: 0,
        extrudedHeight: record.height,
        material: Cesium.Color.fromCssColorString(THEME.model).withAlpha(0.92),
        outline: true,
        outlineColor: Cesium.Color.fromCssColorString(THEME.modelEdge)
      },
      properties: {
        code: record.code,
        kind: record.kind,
        height: record.height,
        ignorePick: false
      }
    })

    const full: BuildingRecord = {
      ...record,
      center: Cesium.Cartesian3.fromDegrees(record.lon, record.lat, record.height),
      entity
    }
    records.push(full)
    entities.push(entity)
    entityMap.set(entity, full)
  }

  function build(): void {
    const { cols, rows } = BUILDING_GRID
    const cellLon = CAMPUS_SPAN.lon / cols
    const cellLat = CAMPUS_SPAN.lat / rows

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const seed = (r * cols + c) * 9301 + 49297
        const rnd = (seed % 233280) / 233280
        // 留出街道空隙，避免整片连成一块
        if (rnd < 0.08) continue

        const lon = CENTER.lon - CAMPUS_SPAN.lon / 2 + (c + 0.5) * cellLon
        const lat = CENTER.lat + CAMPUS_SPAN.lat / 2 - (r + 0.5) * cellLat
        const height = 16 + Math.floor(rnd * 86)
        const code = `${BUILDING_CODE_PREFIX}-${String.fromCharCode(65 + r)}${String(c + 1).padStart(2, '0')}`

        addBuilding({ code, lon, lat, height, kind: 'generated' })
      }
    }
  }

  return {
    records,

    build,

    find(entity: Entity): BuildingRecord | null {
      return entityMap.get(entity) ?? null
    },

    setHover(record: BuildingRecord | null): void {
      if (hovered?.code === record?.code) return
      if (hovered) applyStyle(hovered, hovered === selected ? 'selected' : 'normal')
      hovered = record
      if (hovered && hovered !== selected) applyStyle(hovered, 'hover')
      runtime.hovered = hovered
      refreshLabel()
    },

    setSelected(record: BuildingRecord | null): void {
      if (selected) applyStyle(selected, selected === hovered ? 'hover' : 'normal')
      selected = record
      if (selected) applyStyle(selected, 'selected')
      runtime.selected = selected
      refreshLabel()
    },

    setAccent(hex: string): void {
      tokens = deriveAccent(normalizeHex(hex))
      // 只重绘正在悬停 / 选中的建筑，不遍历全部实体
      if (selected) applyStyle(selected, 'selected')
      if (hovered && hovered !== selected) applyStyle(hovered, 'hover')
      labelGraphics.backgroundColor = new Cesium.ConstantProperty(
        Cesium.Color.fromCssColorString(THEME.bg).withAlpha(0.82)
      )
    },

    setVisible(visible: boolean): void {
      for (const entity of entities) entity.show = visible
      if (!visible) labelGraphics.show = new Cesium.ConstantProperty(false)
    },

    destroy(): void {
      for (const entity of [...entities, labelEntity]) {
        if (viewer.entities.contains(entity)) viewer.entities.remove(entity)
      }
      entities.length = 0
      records.length = 0
      entityMap.clear()
      runtime.hovered = null
      runtime.selected = null
    }
  }
}
