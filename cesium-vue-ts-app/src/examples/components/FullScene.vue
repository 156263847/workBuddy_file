<template>
  <div class="app-shell">
    <MapView />
    <HudPanel />
    <AlarmLog />
    <BuildingPopup />
    <RouterLink class="back" to="/gallery">← 返回示例中心</RouterLink>
  </div>
</template>

<script setup lang="ts">
/** 原有完整场景入口，逻辑未改动，仅加一个返回链接。 */

import AlarmLog from '@/components/AlarmLog.vue'
import BuildingPopup from '@/components/BuildingPopup.vue'
import HudPanel from '@/components/HudPanel.vue'
import MapView from '@/components/MapView.vue'
import { useThemeStore } from '@/stores/theme'

useThemeStore().applyCss()
</script>

<style scoped>
.app-shell {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
}
.back {
  position: absolute;
  z-index: 30;
  top: 14px;
  left: 16px;
  padding: 6px 12px;
  border: 1px solid var(--c-panel-border);
  border-radius: 6px;
  background: var(--c-panel);
  color: var(--c-text);
  font-size: 12px;
  text-decoration: none;
}
.back:hover {
  border-color: var(--c-primary);
  color: var(--c-primary);
}
</style>
