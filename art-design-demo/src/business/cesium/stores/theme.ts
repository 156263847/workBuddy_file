/**
 * 主题色 Store
 * ------------------------------------------------------------------
 * 强调色是唯一源头：改一处 → CSS 变量 + 三维模块同步变色 + 持久化。
 */

import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { ACCENT_PRESETS, THEME } from '@demo/config/scene'
import { deriveAccent, normalizeHex } from '@demo/utils/color'

const STORAGE_KEY = 'cesium-ts-accent'

export const useThemeStore = defineStore('theme', () => {
  const accent = ref<string>(localStorage.getItem(STORAGE_KEY) || THEME.primary)
  const tokens = computed(() => deriveAccent(accent.value))

  function applyCss(): void {
    const root = document.documentElement.style
    root.setProperty('--c-primary', tokens.value.primary)
    root.setProperty('--c-primary-deep', tokens.value.deep)
    root.setProperty('--c-primary-hover', tokens.value.hover)
    root.setProperty('--c-primary-weak', tokens.value.weak)
    root.setProperty('--c-line', tokens.value.line)
  }

  function setAccent(hex: string): void {
    accent.value = normalizeHex(hex)
    applyCss()
    localStorage.setItem(STORAGE_KEY, accent.value)
  }

  // 在组件挂载前执行，避免首帧闪一下默认色
  applyCss()

  return {
    accent,
    tokens,
    presets: ACCENT_PRESETS,
    applyCss,
    setAccent
  }
})
