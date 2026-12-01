/**
 * 参数调试台状态注册（P1）
 * ------------------------------------------------------------------
 * 示例组件用 useExampleDebug 注册一组控件描述符；承载页从注册表读取并渲染。
 * 控件用 get/set 闭包绑定示例内部的 ref，避免把 ref 直接塞进响应式对象
 * 导致的自动解包/类型混乱。承载页渲染时调用 get()，天然建立响应式依赖。
 */

import { onBeforeUnmount, shallowReactive } from 'vue'
import type { Ref } from 'vue'

export interface DebugControlBase {
  key: string
  label: string
  get(): string | number | boolean
  set(value: string | number | boolean): void
}

export interface SwitchControl extends DebugControlBase {
  type: 'switch'
  get(): boolean
  set(value: boolean): void
}

export interface RangeControl extends DebugControlBase {
  type: 'range'
  min: number
  max: number
  step: number
  unit?: string
  get(): number
  set(value: number): void
}

export interface SelectControl extends DebugControlBase {
  type: 'select'
  options: { label: string; value: string }[]
  get(): string
  set(value: string): void
}

export interface ActionControl {
  type: 'action'
  key: string
  label: string
  run(): void
}

export type DebugControl = SwitchControl | RangeControl | SelectControl | ActionControl

function bind<T extends string | number | boolean>(ref: Ref<T>) {
  return {
    get: () => ref.value as T,
    set: (value: string | number | boolean) => {
      ref.value = value as T
    }
  }
}

export function switchControl(label: string, ref: Ref<boolean>, key = label): SwitchControl {
  return { type: 'switch', key, label, ...bind(ref) }
}

export function rangeControl(
  label: string,
  ref: Ref<number>,
  min: number,
  max: number,
  step: number,
  unit?: string,
  key = label
): RangeControl {
  return { type: 'range', key, label, min, max, step, unit, ...bind(ref) }
}

export function selectControl(
  label: string,
  ref: Ref<string>,
  options: { label: string; value: string }[],
  key = label
): SelectControl {
  return { type: 'select', key, label, options, ...bind(ref) }
}

export function actionControl(label: string, run: () => void, key = label): ActionControl {
  return { type: 'action', key, label, run }
}

/** slug -> 控件列表，承载页按当前 slug 读取 */
export const debugRegistry = shallowReactive<Record<string, DebugControl[]>>({})

/**
 * 在示例 setup 中调用：注册控件，卸载时自动注销。
 * controls 用函数传入，这样示例内的 ref 始终是同一个引用。
 */
export function useExampleDebug(slug: string, controls: () => DebugControl[]): void {
  debugRegistry[slug] = controls()
  onBeforeUnmount(() => {
    delete debugRegistry[slug]
  })
}
