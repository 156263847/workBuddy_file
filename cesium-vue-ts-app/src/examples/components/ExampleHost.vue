<template>
  <div class="host">
    <header class="host-bar">
      <RouterLink class="back" to="/gallery">← 示例中心</RouterLink>
      <div class="host-title">
        <strong>{{ entry?.title ?? '未知示例' }}</strong>
        <span>{{ entry?.capability ?? slug }}</span>
      </div>
      <span v-if="entry" class="status" :class="entry.status">{{ STATUS_LABEL[entry.status] }}</span>
    </header>

    <div class="stage">
      <div ref="containerRef" class="cesium-box"></div>

      <component :is="exampleComponent" v-if="exampleComponent && viewer" :viewer="viewer" />

      <div v-if="error" class="empty panel">
        <p>{{ error }}</p>
        <RouterLink class="btn" to="/gallery">返回示例中心</RouterLink>
      </div>

      <aside v-if="entry" class="info panel">
        <h2>{{ entry.title }}</h2>
        <p>{{ entry.summary }}</p>
        <div class="section-label">标签</div>
        <div class="tags">
          <span v-for="tag in entry.tags" :key="tag" class="tag">{{ tag }}</span>
        </div>
        <div class="section-label">能力</div>
        <code>{{ entry.capability }}</code>
        <div class="section-label">操作提示</div>
        <p class="hint">鼠标左键拖动平移 · 滚轮缩放 · 右键拖动旋转</p>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 统一承载页
 * ------------------------------------------------------------------
 * 负责 Viewer 生命周期、底图装配、按 slug 动态加载示例组件、错误兜底。
 * 示例组件只管往 viewer 里加自己的实体，卸载时自行清理。
 */
import { onMounted, onUnmounted, ref, shallowRef } from 'vue'
import type { Component } from 'vue'
import type { Viewer } from 'cesium'
import { addBaseLayer } from '@/cesium/layers'
import { createViewer, destroyViewer, flyHome, observeResize } from '@/cesium/viewer'
import { findExample, STATUS_LABEL } from '../registry'

const props = defineProps<{ slug: string }>()

const containerRef = ref<HTMLDivElement | null>(null)
const viewer = shallowRef<Viewer | null>(null)
const exampleComponent = shallowRef<Component | null>(null)
const error = ref('')
const entry = findExample(props.slug)

let baseLayer: { remove(): void } | null = null
let stopResize: (() => void) | null = null

/** slug -> 组件文件名：viewer-basics -> ViewerBasics.vue */
function slugToName(slug: string): string {
  return slug
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')
}

const modules = import.meta.glob('../views/*.vue')

onMounted(async () => {
  if (!entry) {
    error.value = `未找到示例：${props.slug}`
    return
  }

  const container = containerRef.value
  if (!container) return

  const v = createViewer(container)
  viewer.value = v
  baseLayer = addBaseLayer(v)
  stopResize = observeResize(v, container)
  flyHome(v, 1.8)

  const name = slugToName(props.slug)
  const loader = modules[`../views/${name}.vue`]
  if (!loader) {
    error.value = `示例组件缺失：${name}.vue`
    return
  }
  try {
    const mod = await loader()
    exampleComponent.value = (mod as { default: Component }).default
  } catch (e) {
    error.value = `示例加载失败：${e instanceof Error ? e.message : String(e)}`
  }
})

// 子示例先卸载并清理自己的实体，承载页最后销毁 Viewer
onUnmounted(() => {
  stopResize?.()
  baseLayer?.remove()
  exampleComponent.value = null
  viewer.value = null
  destroyViewer()
})
</script>

<style scoped>
.host {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--c-bg);
}
.host-bar {
  display: flex;
  align-items: center;
  gap: 20px;
  height: 56px;
  flex-shrink: 0;
  padding: 0 20px;
  border-bottom: 1px solid var(--c-panel-border);
}
.back {
  padding: 6px 12px;
  border: 1px solid var(--c-panel-border);
  border-radius: 6px;
  color: var(--c-text);
  font-size: 12px;
  text-decoration: none;
}
.back:hover {
  border-color: var(--c-primary);
  color: var(--c-primary);
}
.host-title {
  display: flex;
  align-items: baseline;
  gap: 12px;
}
.host-title strong {
  font-size: 15px;
}
.host-title span {
  font-family: monospace;
  font-size: 11px;
  color: var(--c-muted);
}
.status {
  margin-left: auto;
  padding: 2px 10px;
  border: 1px solid var(--c-panel-border);
  border-radius: 10px;
  font-size: 11px;
  color: var(--c-muted);
}
.status.stable {
  border-color: rgba(55, 214, 122, 0.4);
  color: #37d67a;
}
.status.beta {
  border-color: rgba(255, 176, 76, 0.4);
  color: #ffb04c;
}
.stage {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.cesium-box {
  position: absolute;
  inset: 0;
}
.info {
  position: absolute;
  top: 16px;
  right: 16px;
  width: 250px;
  padding: 14px;
  z-index: 10;
  pointer-events: none;
}
.info h2 {
  margin: 0 0 8px;
  font-size: 14px;
}
.info p {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--c-muted);
}
.info .hint {
  color: var(--c-text);
}
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tag {
  padding: 2px 8px;
  border-radius: 4px;
  background: var(--c-primary-weak);
  color: var(--c-primary);
  font-size: 10px;
}
code {
  font-size: 11px;
  color: var(--c-primary);
}
.empty {
  position: absolute;
  top: 40%;
  left: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 24px 32px;
  z-index: 20;
}
</style>
