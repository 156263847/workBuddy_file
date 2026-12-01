<script setup lang="ts">
/**
 * 快速开始中的三维模型示例。
 *
 * 模型演示的控制面板和生命周期逻辑集中在集成组件中，这里只负责把它
 * 注册到 Playground 的示例自动发现目录，避免同一套交互逻辑维护两份。
 */
import ModelLayerDemo from '../../../integration/ModelLayer.vue'
</script>

<template>
  <ModelLayerDemo />
</template>
