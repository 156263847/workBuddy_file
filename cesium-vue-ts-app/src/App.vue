<template>
  <div class="app-shell">
    <MapView />
    <HudPanel />
    <AlarmLog />
    <BuildingPopup />
  </div>
</template>

<script setup lang="ts">
/**
 * 根组件：只做布局。地图在下，HUD 浮层在上。
 */

import AlarmLog from '@/components/AlarmLog.vue'
import BuildingPopup from '@/components/BuildingPopup.vue'
import HudPanel from '@/components/HudPanel.vue'
import MapView from '@/components/MapView.vue'
import { useThemeStore } from '@/stores/theme'

// 子组件挂载前写入用户上次选择的强调色，避免首帧闪默认色
useThemeStore().applyCss()
</script>

<style scoped>
.app-shell {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
}
</style>
