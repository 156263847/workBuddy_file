/**
 * Viewer 单例
 * ------------------------------------------------------------------
 * 全应用只允许一个 Viewer。每个组件自己 new 一个，是这类项目内存
 * 泄漏的头号原因——三维上下文不会被 GC 回收，切几次路由显存就满了。
 */

import * as Cesium from 'cesium'
import type { Viewer } from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import { CAMERA_HOME, THEME } from '@demo/config/scene'

let viewer: Viewer | null = null

export function createViewer(container: HTMLElement): Viewer {
  if (viewer && !viewer.isDestroyed()) return viewer

  viewer = new Cesium.Viewer(container, {
    baseLayer: false,
    animation: false,
    timeline: false,
    fullscreenButton: false,
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    infoBox: false,
    selectionIndicator: false,
    shouldAnimate: true
  })

  const scene = viewer.scene
  scene.globe.baseColor = Cesium.Color.fromCssColorString(THEME.bg)
  scene.globe.showGroundAtmosphere = true
  if (scene.skyAtmosphere) scene.skyAtmosphere.hueShift = -0.15
  scene.fog.enabled = true
  scene.fog.density = 0.00006
  scene.highDynamicRange = true
  // 白模不需要地形遮挡；关掉可省 20~40% 深度计算
  scene.globe.depthTestAgainstTerrain = false
  scene.screenSpaceCameraController.maximumZoomDistance = 12000

  return viewer
}

export function getViewer(): Viewer | null {
  return viewer && !viewer.isDestroyed() ? viewer : null
}

export function destroyViewer(): void {
  if (viewer && !viewer.isDestroyed()) viewer.destroy()
  viewer = null
}

/** 入场运镜：从高空斜俯冲进场景中心 */
export function flyHome(target: Viewer, duration = 3.2): void {
  target.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(
      CAMERA_HOME.lon,
      CAMERA_HOME.lat,
      CAMERA_HOME.height
    ),
    orientation: {
      heading: Cesium.Math.toRadians(CAMERA_HOME.heading),
      pitch: Cesium.Math.toRadians(CAMERA_HOME.pitch),
      roll: 0
    },
    duration
  })
}

/** 侧边栏折叠 / 大屏缩放后必须调用，否则画面会被拉伸 */
export function observeResize(target: Viewer, container: HTMLElement): () => void {
  const ro = new ResizeObserver(() => {
    if (!target.isDestroyed()) target.resize()
  })
  ro.observe(container)
  return () => ro.disconnect()
}
