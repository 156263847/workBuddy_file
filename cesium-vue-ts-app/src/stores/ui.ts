/**
 * UI 状态 Store
 * ------------------------------------------------------------------
 * 面板折叠与图层显隐，全部持久化到 localStorage。
 */

import { ref } from 'vue'
import { defineStore } from 'pinia'

const PREFIX = 'cesium-ts-ui-'

function readBool(key: string, fallback: boolean): boolean {
  const raw = localStorage.getItem(PREFIX + key)
  return raw === null ? fallback : raw === '1'
}

function writeBool(key: string, value: boolean): void {
  localStorage.setItem(PREFIX + key, value ? '1' : '0')
}

export const useUiStore = defineStore('ui', () => {
  const collapsed = ref(readBool('collapsed', false))
  const showFence = ref(readBool('fence', true))
  const showTrack = ref(readBool('track', true))
  const showBuildings = ref(readBool('buildings', true))

  function toggleCollapsed(): void {
    collapsed.value = !collapsed.value
    writeBool('collapsed', collapsed.value)
  }

  function toggleFence(): void {
    showFence.value = !showFence.value
    writeBool('fence', showFence.value)
  }

  function toggleTrack(): void {
    showTrack.value = !showTrack.value
    writeBool('track', showTrack.value)
  }

  function toggleBuildings(): void {
    showBuildings.value = !showBuildings.value
    writeBool('buildings', showBuildings.value)
  }

  return {
    collapsed,
    showFence,
    showTrack,
    showBuildings,
    toggleCollapsed,
    toggleFence,
    toggleTrack,
    toggleBuildings
  }
})
