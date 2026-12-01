<template>
  <RouterView :key="$route.fullPath" />
</template>

<script setup lang="ts">
/**
 * 根组件：只做路由出口。
 * key = fullPath 强制切示例时重建承载页，确保 Viewer 与实体彻底清理。
 */
</script>
