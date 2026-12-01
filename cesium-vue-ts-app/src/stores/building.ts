/**
 * 当前选中建筑 Store
 * ------------------------------------------------------------------
 * 只存可序列化字段；Entity / Cartesian3 放 runtime.ts。
 */

import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { BuildingRecord, BuildingSummary } from '@/types'

export const useBuildingStore = defineStore('building', () => {
  const selected = ref<BuildingSummary | null>(null)

  function select(record: BuildingRecord | null): void {
    if (!record) {
      selected.value = null
      return
    }
    selected.value = {
      code: record.code,
      lon: record.lon,
      lat: record.lat,
      height: record.height,
      kind: record.kind
    }
  }

  return { selected, select }
})
