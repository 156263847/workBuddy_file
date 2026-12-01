/**
 * 仿真状态 Store
 * ------------------------------------------------------------------
 * 只存数字与布尔。FPS / 进度这类高频指标由 MapView 节流到 500ms 再写，
 * 每帧写 store 会触发 60 次/秒的组件更新，比渲染本身还慢。
 */

import { ref } from 'vue'
import { defineStore } from 'pinia'

export const useSimStore = defineStore('sim', () => {
  const playing = ref(true)
  const speed = ref(1)
  const fps = ref(0)
  const entityCount = ref(0)
  const progress = ref(0)

  function toggle(): void {
    playing.value = !playing.value
  }

  function setSpeed(value: number): void {
    speed.value = value
  }

  function setFps(value: number): void {
    fps.value = value
  }

  function setEntityCount(value: number): void {
    entityCount.value = value
  }

  function setProgress(value: number): void {
    progress.value = value
  }

  return {
    playing,
    speed,
    fps,
    entityCount,
    progress,
    toggle,
    setSpeed,
    setFps,
    setEntityCount,
    setProgress
  }
})
