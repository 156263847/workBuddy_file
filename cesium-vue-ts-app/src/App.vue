<template>
  <RouterView :key="$route.path" />
</template>

<script setup lang="ts">
/**
 * 根组件：只做路由出口。
 * key = path：切换示例时重建承载页以彻底清理 Viewer；
 * 只改 query（如代码/参数标签）不会重建，避免三维场景无谓重载。
 */
</script>
