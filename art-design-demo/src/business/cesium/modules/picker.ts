/**
 * 鼠标拾取模块
 * ------------------------------------------------------------------
 * 标签实体带 ignorePick 标记，拾取时主动忽略，避免悬停闪烁。
 * 只负责「拾取到什么」，不负责高亮 / 弹窗，业务由回调决定。
 */

import * as Cesium from 'cesium'
import type { Cartesian2, Entity, Viewer } from 'cesium'
import type { BuildingRecord, PickerModule } from '@demo/types'

interface MotionLike {
  endPosition: Cartesian2
}

interface ClickLike {
  position: Cartesian2
}

export function createPicker(
  viewer: Viewer,
  options: {
    resolve(entity: Entity): BuildingRecord | null
    onHover(record: BuildingRecord | null): void
    onSelect(record: BuildingRecord | null): void
  }
): PickerModule {
  const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas)

  function resolveAt(position: Cartesian2): BuildingRecord | null {
    const picked = viewer.scene.pick(position)
    if (!picked || !picked.id) return null

    const entity = picked.id as Entity
    const ignoreProperty = entity.properties?.ignorePick
    const ignore = ignoreProperty?.getValue?.(Cesium.JulianDate.now())
    if (ignore) return null

    return options.resolve(entity)
  }

  handler.setInputAction((movement: MotionLike) => {
    options.onHover(resolveAt(movement.endPosition))
  }, Cesium.ScreenSpaceEventType.MOUSE_MOVE)

  handler.setInputAction((click: ClickLike) => {
    options.onSelect(resolveAt(click.position))
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK)

  return {
    destroy(): void {
      if (!handler.isDestroyed()) handler.destroy()
    }
  }
}
