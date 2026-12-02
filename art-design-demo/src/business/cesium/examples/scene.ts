/**
 * 场景快照协议（P2）
 * ------------------------------------------------------------------
 * 前五个字段与 wmcs-com 的 WmcsSceneData 同构：version / viewPoints /
 * drawResults / annotations / plotShapes。平台扩展信息统一放在 meta，
 * 因此导出的 JSON 仍可被同构结构读取，额外字段会被忽略。
 */
import * as Cesium from 'cesium'
import type { Viewer } from 'cesium'
import { debugRegistry } from './debug'

export interface SceneCoordinate {
  longitude: number
  latitude: number
  height: number
}

export interface SceneSnapshot {
  version: number
  viewPoints: SceneCoordinate[]
  drawResults: { type: 'point' | 'polyline' | 'polygon'; positions: SceneCoordinate[] }[]
  annotations: {
    type: 'indicator-text' | 'plain-text'
    longitude: number
    latitude: number
    height: number
    text: string
    lineHeight: number
  }[]
  plotShapes: { shapeName: string; points: SceneCoordinate[] }[]
  meta: {
    id: string
    name: string
    savedAt: string
    cesiumVersion: string
    activeExample: string
    parameters: Record<string, Record<string, string | number | boolean>>
  }
}

const STORAGE_KEY = 'cesium-examples-scenes-v1'

function cameraCoordinate(viewer: Viewer): SceneCoordinate | null {
  const carto = Cesium.Cartographic.fromCartesian(viewer.camera.position)
  if (!carto) return null
  return {
    longitude: Cesium.Math.toDegrees(carto.longitude),
    latitude: Cesium.Math.toDegrees(carto.latitude),
    height: carto.height
  }
}

/** 读取当前示例已注册的参数控件值 */
export function captureParameters(slug: string): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {}
  for (const control of debugRegistry[slug] ?? []) {
    if (control.type === 'action') continue
    result[control.key] = control.get()
  }
  return result
}

/** 把快照里的参数写回当前示例的控件（需要示例已挂载并完成注册） */
export function applyParameters(
  slug: string,
  values: Record<string, string | number | boolean> | undefined
): void {
  if (!values) return
  for (const control of debugRegistry[slug] ?? []) {
    if (control.type === 'action' || !(control.key in values)) continue
    ;(control.set as (value: string | number | boolean) => void)(values[control.key])
  }
}

export function createSnapshot(name: string, viewer: Viewer, slug: string): SceneSnapshot {
  const point = cameraCoordinate(viewer)
  return {
    version: 1,
    viewPoints: point ? [point] : [],
    drawResults: [],
    annotations: [],
    plotShapes: [],
    meta: {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: name.trim() || `未命名场景 ${new Date().toLocaleTimeString('zh-CN')}`,
      savedAt: new Date().toISOString(),
      cesiumVersion: (Cesium as unknown as { VERSION?: string }).VERSION ?? 'unknown',
      activeExample: slug,
      parameters: { [slug]: captureParameters(slug) }
    }
  }
}

/** 恢复视角；参数恢复由承载页在示例挂载后调用 applyParameters */
export function applySnapshot(viewer: Viewer, snapshot: SceneSnapshot): void {
  const point = snapshot.viewPoints?.[0]
  if (point && Number.isFinite(point.longitude) && Number.isFinite(point.latitude)) {
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(
        point.longitude,
        point.latitude,
        Number.isFinite(point.height) ? point.height : 20000
      ),
      orientation: { heading: 0, pitch: Cesium.Math.toRadians(-90), roll: 0 },
      duration: 1
    })
  }
}

function readAll(): SceneSnapshot[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? (parsed as SceneSnapshot[]) : []
  } catch {
    return []
  }
}

function writeAll(scenes: SceneSnapshot[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(scenes))
}

export function listScenes(): SceneSnapshot[] {
  return readAll().sort((a, b) => b.meta.savedAt.localeCompare(a.meta.savedAt))
}

export function saveScene(snapshot: SceneSnapshot): SceneSnapshot[] {
  const scenes = readAll().filter((item) => item.meta.id !== snapshot.meta.id)
  scenes.push(snapshot)
  writeAll(scenes)
  return listScenes()
}

export function removeScene(id: string): SceneSnapshot[] {
  writeAll(readAll().filter((item) => item.meta.id !== id))
  return listScenes()
}

export function findScene(id: string): SceneSnapshot | undefined {
  return readAll().find((item) => item.meta.id === id)
}

/** URL 分享用的 base64url 编码（兼容中文） */
export function encodeScene(snapshot: SceneSnapshot): string {
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot))
  let binary = ''
  bytes.forEach((byte) => (binary += String.fromCharCode(byte)))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeScene(token: string): SceneSnapshot | null {
  try {
    const base64 = token.replace(/-/g, '+').replace(/_/g, '/')
    const binary = atob(base64)
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as SceneSnapshot
    if (parsed.version !== 1 || !parsed.meta) return null
    return parsed
  } catch {
    return null
  }
}

export function downloadScene(snapshot: SceneSnapshot): void {
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${snapshot.meta.name.replace(/[\\/:*?"<>|]/g, '_')}.json`
  anchor.click()
  URL.revokeObjectURL(url)
}
