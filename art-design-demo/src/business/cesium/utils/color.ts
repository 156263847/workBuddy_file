/**
 * 颜色工具
 * ------------------------------------------------------------------
 * 一个强调色 → 整套令牌。CSS 与 Cesium 共用同一份推导结果，
 * 换色时不需要挨个改散落在代码里的硬编码色值。
 */

import type { AccentTokens } from '@demo/types'
import { THEME } from '@demo/config/scene'

interface Rgb {
  r: number
  g: number
  b: number
}

function hexToRgb(input: string): Rgb {
  const hex = normalizeHex(input).slice(1)
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16)
  }
}

export function normalizeHex(input: string): string {
  let hex = input.trim().replace(/^#/, '')
  if (hex.length === 3) {
    hex = hex
      .split('')
      .map((c) => c + c)
      .join('')
  }
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return THEME.primary
  return `#${hex.toLowerCase()}`
}

export function mix(a: string, b: string, weight: number): string {
  const ca = hexToRgb(a)
  const cb = hexToRgb(b)
  const w = Math.min(1, Math.max(0, weight))
  const toHex = (v: number) => Math.round(v).toString(16).padStart(2, '0')
  return `#${toHex(ca.r * (1 - w) + cb.r * w)}${toHex(ca.g * (1 - w) + cb.g * w)}${toHex(
    ca.b * (1 - w) + cb.b * w
  )}`
}

export function deriveAccent(accent: string): AccentTokens {
  const primary = normalizeHex(accent)
  const { r, g, b } = hexToRgb(primary)
  return {
    primary,
    deep: mix(primary, '#000000', 0.35),
    hover: mix(primary, '#ffffff', 0.78),
    weak: `rgba(${r}, ${g}, ${b}, 0.14)`,
    line: `rgba(${r}, ${g}, ${b}, 0.35)`
  }
}
