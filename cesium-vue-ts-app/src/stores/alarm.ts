/**
 * 报警 Store
 * ------------------------------------------------------------------
 * 报警红是语义色，不参与主题切换。
 */

import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { AlarmRecord } from '@/types'

let seq = 0
let toastTimer = 0

export const useAlarmStore = defineStore('alarm', () => {
  const items = ref<AlarmRecord[]>([])
  const visible = ref(false)

  function push(text: string, lon: number, lat: number): void {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    items.value.unshift({ id: ++seq, time, text, lon, lat })
    if (items.value.length > 50) items.value.pop()

    visible.value = true
    window.clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => {
      visible.value = false
    }, 2600)
  }

  function clear(): void {
    items.value = []
    visible.value = false
    window.clearTimeout(toastTimer)
  }

  return { items, visible, push, clear }
})
