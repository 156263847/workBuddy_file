<template>
  <div class="example-host">
    <header class="host-bar">
      <RouterLink class="back" to="/cesium/gallery">← 示例中心</RouterLink>
      <div class="host-title">
        <strong>{{ entry?.title ?? '未知示例' }}</strong>
        <span>{{ entry?.capability ?? slug }}</span>
      </div>
      <ElTag v-if="entry" :type="entry.status === 'stable' ? 'success' : 'warning'" effect="dark" size="small" class="ml-auto">
        {{ STATUS_LABEL[entry.status] }}
      </ElTag>
    </header>

    <div class="stage">
      <div v-if="entry?.source === 'builtin'" ref="containerRef" class="cesium-box"></div>

      <component
        :is="exampleComponent"
        v-if="exampleComponent"
        v-bind="entry?.source === 'builtin' ? { viewer } : {}"
      />

      <div v-if="error" class="empty panel">
        <p>{{ error }}</p>
        <ElButton type="primary" @click="router.push('/cesium/gallery')">返回示例中心</ElButton>
      </div>

      <aside v-if="entry" class="side panel" :class="{ collapsed: panelCollapsed }">
        <div class="side-head">
          <div class="tabs">
            <button
              v-for="tab in tabs"
              :key="tab.key"
              class="tab"
              :class="{ active: activeTab === tab.key }"
              @click="activeTab = tab.key"
            >
              {{ tab.label }}
            </button>
          </div>
          <button class="collapse" :title="panelCollapsed ? '展开面板' : '收起面板'" @click="panelCollapsed = !panelCollapsed">
            {{ panelCollapsed ? '‹' : '›' }}
          </button>
        </div>

        <div v-show="!panelCollapsed" class="side-body">
          <!-- 说明 -->
          <div v-if="activeTab === 'info'" class="info">
            <h2>{{ entry.title }}</h2>
            <p>{{ entry.summary }}</p>
            <div class="section-label">标签</div>
            <div class="tags">
              <span v-for="tag in entry.tags" :key="tag" class="tag">{{ tag }}</span>
            </div>
            <div class="section-label">能力</div>
            <code>{{ entry.capability }}</code>
            <div class="section-label">来源</div>
            <span class="tag">{{ SOURCE_LABEL[entry.source] }}</span>
            <div class="section-label">操作提示</div>
            <p class="hint">鼠标左键拖动平移 · 滚轮缩放 · 右键拖动旋转</p>
          </div>

          <!-- 代码 -->
          <div v-else-if="activeTab === 'code'" class="code">
            <div class="code-toolbar">
              <span>{{ sections.length ? `分步讲解 · ${sections.length} 段` : 'SDK 示例源码' }}</span>
              <ElButton v-if="sections.length" link type="primary" size="small" @click="toggleFullSource">
                {{ showFullSource ? '返回分步' : '完整源码' }}
              </ElButton>
              <ElButton link type="primary" size="small" @click="copySource">复制源码</ElButton>
            </div>
            <div v-if="showFullSource || !sections.length" class="source-wrap">
              <pre class="source"><code>{{ fullSource || '加载中…' }}</code></pre>
            </div>
            <div v-else class="sections">
              <section v-for="section in sections" :key="section.step" class="section">
                <div class="section-title">
                  <span class="step">{{ section.step }}</span>
                  <span>{{ section.label }}</span>
                </div>
                <pre class="snippet"><code>{{ section.code }}</code></pre>
              </section>
            </div>
          </div>

          <!-- 参数 -->
          <div v-else-if="activeTab === 'debug'" class="debug">
            <p v-if="!controls.length" class="empty-hint">该示例暂无可调参数</p>
            <template v-else>
              <div v-for="control in controls" :key="control.key" class="control">
                <template v-if="control.type === 'switch'">
                  <div class="switch-row">
                    <span>{{ control.label }}</span>
                    <button class="switch" :class="{ on: control.get() }" @click="control.set(!control.get())"></button>
                  </div>
                </template>
                <template v-else-if="control.type === 'range'">
                  <div class="control-label">
                    <span>{{ control.label }}</span>
                    <span class="control-value">{{ control.get() }}{{ control.unit ?? '' }}</span>
                  </div>
                  <input
                    type="range"
                    :min="control.min"
                    :max="control.max"
                    :step="control.step"
                    :value="control.get()"
                    @input="control.set(Number(($event.target as HTMLInputElement).value))"
                  />
                </template>
                <template v-else-if="control.type === 'select'">
                  <div class="control-label"><span>{{ control.label }}</span></div>
                  <div class="select-group">
                    <button
                      v-for="option in control.options"
                      :key="option.value"
                      class="btn compact"
                      :class="{ active: control.get() === option.value }"
                      @click="control.set(option.value)"
                    >
                      {{ option.label }}
                    </button>
                  </div>
                </template>
                <template v-else-if="control.type === 'action'">
                  <ElButton class="action-btn" @click="control.run()">{{ control.label }}</ElButton>
                </template>
              </div>
            </template>
          </div>

          <!-- 场景 -->
          <div v-else class="scene">
            <label class="section-label" for="scene-name">保存当前场景</label>
            <ElInput id="scene-name" v-model="sceneName" size="small" placeholder="输入场景名称" />
            <div class="scene-actions">
              <ElButton size="small" @click="saveCurrent">保存</ElButton>
              <ElButton size="small" @click="exportCurrent">导出 JSON</ElButton>
              <ElButton size="small" @click="shareCurrent">复制分享链接</ElButton>
              <label class="btn compact file-btn">
                导入
                <input type="file" accept=".json,application/json" @change="importFile" />
              </label>
            </div>
            <p v-if="shareMessage" class="scene-tip">{{ shareMessage }}</p>
            <p class="scene-tip">已保存 {{ scenes.length }} 个场景 · 分享链接含相机与当前参数</p>
            <div class="scene-list">
              <div v-for="item in scenes" :key="item.meta.id" class="scene-item">
                <div class="scene-item-main">
                  <strong>{{ item.meta.name }}</strong>
                  <span>{{ formatTime(item.meta.savedAt) }} · {{ item.meta.activeExample }}</span>
                </div>
                <div class="scene-item-actions">
                  <button @click="loadSaved(item)">加载</button>
                  <button @click="deleteSaved(item.meta.id)">删除</button>
                </div>
              </div>
              <p v-if="!scenes.length" class="empty-hint">暂无保存的场景</p>
            </div>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Cesium 示例统一承载页（业务模块内部组件）
 * ------------------------------------------------------------------
 * Viewer 生命周期、底图装配、按 slug 动态加载示例、错误兜底。
 * 平台示例由承载页创建 Viewer；SDK 示例自行创建 Viewer。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Viewer } from 'cesium'
import { addBaseLayer } from '@demo/cesium/layers'
import { createViewer, destroyViewer, flyHome, observeResize } from '@demo/cesium/viewer'
import { componentGlobKey, findExample, SOURCE_LABEL, STATUS_LABEL } from '../../examples/registry'
import { getCodeSections } from '../../examples/codeCatalog'
import { debugRegistry } from '../../examples/debug'
import type { DebugControl } from '../../examples/debug'
import {
  applyParameters,
  applySnapshot,
  createSnapshot,
  decodeScene,
  downloadScene,
  encodeScene,
  listScenes,
  removeScene,
  saveScene
} from '../../examples/scene'
import type { SceneSnapshot } from '../../examples/scene'
import { recordHealth, recordVisit } from '../../examples/telemetry'

defineOptions({ name: 'CesiumDemoExample' })

const route = useRoute()
const router = useRouter()
const slug = computed(() => String(route.params.slug ?? ''))

const containerRef = ref<HTMLDivElement | null>(null)
const viewer = shallowRef<Viewer | null>(null)
const exampleComponent = shallowRef<Component | null>(null)
const error = ref('')
const entry = computed(() => findExample(slug.value))

type TabKey = 'info' | 'code' | 'debug' | 'scene'
const allTabs: { key: TabKey; label: string }[] = [
  { key: 'info', label: '说明' },
  { key: 'code', label: '代码' },
  { key: 'debug', label: '参数' },
  { key: 'scene', label: '场景' }
]
const tabs = computed(() => allTabs.filter(
  (tab) => entry.value?.source === 'builtin' || tab.key === 'info' || tab.key === 'code'
))
const tabFromQuery = route.query.tab
const activeTab = ref<TabKey>(
  allTabs.some((tab) => tab.key === tabFromQuery) ? (tabFromQuery as TabKey) : 'info'
)
watch(activeTab, (key) => {
  router.replace({ query: { ...route.query, tab: key } })
})
const panelCollapsed = ref(false)
const showFullSource = ref(false)
const fullSource = ref('')
const sections = computed(() => getCodeSections(slug.value))
const sceneName = ref('')
const shareMessage = ref('')
const scenes = ref<SceneSnapshot[]>(listScenes())
let pendingScene: SceneSnapshot | null = null

const controls = computed<DebugControl[]>(() => debugRegistry[slug.value] ?? [])

let baseLayer: { remove(): void } | null = null
let stopResize: (() => void) | null = null

const modules = {
  ...import.meta.glob('../../examples/views/*.vue'),
  ...import.meta.glob('../../examples/sdk/*.vue')
}
const sources = {
  ...import.meta.glob('../../examples/views/*.vue', { query: '?raw', import: 'default' }),
  ...import.meta.glob('../../examples/sdk/*.vue', { query: '?raw', import: 'default' })
}

async function loadFullSource(): Promise<void> {
  if (fullSource.value || !entry.value) return
  const loader = sources[componentGlobKey(entry.value)]
  if (!loader) {
    fullSource.value = '未找到源码文件'
    return
  }
  const raw = await loader()
  fullSource.value = String(raw ?? '')
}

async function toggleFullSource(): Promise<void> {
  showFullSource.value = !showFullSource.value
  if (showFullSource.value) await loadFullSource()
}

async function copySource(): Promise<void> {
  await loadFullSource()
  try {
    await navigator.clipboard.writeText(fullSource.value)
    shareMessage.value = '源码已复制'
  } catch {
    shareMessage.value = '复制失败，请手动选择源码'
  }
}

function currentSnapshot(): SceneSnapshot | null {
  if (!viewer.value) return null
  return createSnapshot(sceneName.value, viewer.value, slug.value)
}

function saveCurrent(): void {
  const snapshot = currentSnapshot()
  if (!snapshot) return
  scenes.value = saveScene(snapshot)
  sceneName.value = ''
  shareMessage.value = `已保存「${snapshot.meta.name}」`
}

function deleteSaved(id: string): void {
  scenes.value = removeScene(id)
  shareMessage.value = '已删除场景'
}

function exportCurrent(): void {
  const snapshot = currentSnapshot()
  if (!snapshot) return
  downloadScene(snapshot)
  shareMessage.value = '已导出 JSON 文件'
}

async function shareCurrent(): Promise<void> {
  const snapshot = currentSnapshot()
  if (!snapshot) return
  const token = encodeScene(snapshot)
  const url = `${window.location.origin}${window.location.pathname}#/cesium/example/${slug.value}?tab=scene&scene=${token}`
  try {
    await navigator.clipboard.writeText(url)
    shareMessage.value = '分享链接已复制'
  } catch {
    shareMessage.value = '复制失败，请手动复制地址栏'
  }
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('zh-CN')
}

function loadSaved(item: SceneSnapshot): void {
  if (item.meta.activeExample !== slug.value) {
    void router.push({
      path: `/cesium/example/${item.meta.activeExample}`,
      query: { tab: 'scene', scene: encodeScene(item) }
    })
    return
  }
  if (viewer.value) applySnapshot(viewer.value, item)
  applyParameters(slug.value, item.meta.parameters?.[slug.value])
  shareMessage.value = `已加载「${item.meta.name}」`
}

async function importFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const parsed = JSON.parse(await file.text()) as SceneSnapshot
    if (parsed.version !== 1 || !parsed.meta) throw new Error('不是有效的场景文件')
    scenes.value = saveScene(parsed)
    if (viewer.value) applySnapshot(viewer.value, parsed)
    applyParameters(slug.value, parsed.meta.parameters?.[slug.value])
    shareMessage.value = `已导入「${parsed.meta.name}」`
  } catch (e) {
    shareMessage.value = `导入失败：${e instanceof Error ? e.message : String(e)}`
  }
}

onMounted(async () => {
  if (!entry.value) {
    error.value = `未找到示例：${slug.value}`
    return
  }

  recordVisit(slug.value)

  const token = route.query.scene
  pendingScene = typeof token === 'string' ? decodeScene(token) : null

  if (entry.value.source === 'builtin') {
    const container = containerRef.value
    if (!container) return
    const v = createViewer(container)
    viewer.value = v
    baseLayer = addBaseLayer(v)
    stopResize = observeResize(v, container)
    if (pendingScene) applySnapshot(v, pendingScene)
    else flyHome(v, 1.8)
  }

  const loader = modules[componentGlobKey(entry.value)]
  if (!loader) {
    error.value = `示例组件缺失：${entry.value.component}.vue`
    recordHealth(slug.value, 'error', error.value)
    return
  }
  try {
    const mod = await loader()
    exampleComponent.value = (mod as { default: Component }).default
    await nextTick()
    if (entry.value.source === 'sdk' && !sections.value.length) await loadFullSource()
    if (pendingScene && entry.value.source === 'builtin') {
      applyParameters(slug.value, pendingScene.meta.parameters?.[slug.value])
      shareMessage.value = `已恢复分享场景「${pendingScene.meta.name}」`
    }
    recordHealth(slug.value, 'ok', '')
  } catch (e) {
    error.value = `示例加载失败：${e instanceof Error ? e.message : String(e)}`
    recordHealth(slug.value, 'error', error.value)
  }
})

onUnmounted(() => {
  stopResize?.()
  baseLayer?.remove()
  exampleComponent.value = null
  viewer.value = null
  if (entry.value?.source === 'builtin') destroyViewer()
})
</script>

<style scoped>
.example-host { display: flex; flex-direction: column; height: calc(100vh - 150px); min-height: 520px; background: var(--c-bg); }
.host-bar {
  display: flex; align-items: center; gap: 20px; height: 56px; flex-shrink: 0;
  padding: 0 20px; border-bottom: 1px solid var(--c-panel-border);
}
.back {
  padding: 6px 12px; border: 1px solid var(--c-panel-border); border-radius: 6px;
  color: var(--c-text); font-size: 12px; text-decoration: none;
}
.back:hover { border-color: var(--c-primary); color: var(--c-primary); }
.host-title { display: flex; align-items: baseline; gap: 12px; }
.host-title strong { font-size: 15px; }
.host-title span { font-family: monospace; font-size: 11px; color: var(--c-muted); }
.stage { position: relative; flex: 1; min-height: 0; overflow: hidden; }
.cesium-box { position: absolute; inset: 0; }

.side {
  position: absolute; top: 16px; right: 16px; bottom: 16px; width: 300px;
  z-index: 10; display: flex; flex-direction: column; overflow: hidden;
  transition: width 0.18s;
  background: var(--c-panel); border: 1px solid var(--c-panel-border); border-radius: 8px;
}
.side.collapsed { width: 42px; }
.side-head {
  display: flex; align-items: center; flex-shrink: 0;
  border-bottom: 1px solid var(--c-panel-border);
}
.tabs { display: flex; flex: 1; }
.tab {
  flex: 1; padding: 10px 0; border: none; border-bottom: 2px solid transparent;
  background: transparent; color: var(--c-muted); font-size: 12px;
}
.tab.active { color: var(--c-primary); border-bottom-color: var(--c-primary); }
.collapse {
  width: 28px; height: 100%; border: none; background: transparent;
  color: var(--c-muted); font-size: 16px;
}
.collapse:hover { color: var(--c-primary); }
.side-body { flex: 1; min-height: 0; overflow-y: auto; padding: 14px; }
.side.collapsed .side-head { flex-direction: column; height: 100%; }
.side.collapsed .tabs { display: none; }
.side.collapsed .collapse { height: 100%; }

.info h2 { margin: 0 0 8px; font-size: 14px; }
.info p { margin: 0; font-size: 12px; line-height: 1.6; color: var(--c-muted); }
.info .hint { color: var(--c-text); }
.tags { display: flex; flex-wrap: wrap; gap: 6px; }
.tag { padding: 2px 8px; border-radius: 4px; background: var(--c-primary-weak); color: var(--c-primary); font-size: 10px; }
code { font-size: 11px; color: var(--c-primary); }
.section-label { display: block; margin: 12px 0 6px; font-size: 11px; color: var(--c-muted); }

.code-toolbar {
  display: flex; align-items: center; justify-content: space-between;
  margin-bottom: 12px; font-size: 11px; color: var(--c-muted);
}
.section { margin-bottom: 14px; }
.section-title { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; font-size: 12px; }
.step {
  padding: 1px 6px; border-radius: 4px; background: var(--c-primary-weak);
  color: var(--c-primary); font-family: monospace; font-size: 10px;
}
.snippet, .source {
  margin: 0; padding: 10px; border: 1px solid var(--c-panel-border); border-radius: 6px;
  background: rgba(0, 0, 0, 0.25); color: var(--c-text);
  font-family: 'Cascadia Code', Consolas, monospace; font-size: 11px; line-height: 1.6;
  white-space: pre-wrap; word-break: break-word;
}
.source-wrap { max-height: 100%; overflow: auto; }
.source { white-space: pre; word-break: normal; }

.empty-hint { margin: 0; font-size: 12px; color: var(--c-muted); }
.control { padding: 8px 0; border-bottom: 1px solid var(--c-panel-border); }
.control:last-child { border-bottom: none; }
.control-label { display: flex; justify-content: space-between; font-size: 12px; }
.control-value { color: var(--c-primary); font-variant-numeric: tabular-nums; }
.control input[type='range'] { width: 100%; margin-top: 8px; accent-color: var(--c-primary); }
.select-group { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.action-btn { width: 100%; margin-top: 4px; }
.switch { position: relative; width: 34px; height: 18px; padding: 0; border: none; border-radius: 9px; background: rgba(128, 128, 128, 0.3); }
.switch::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--c-text); transition: transform 0.15s; }
.switch.on { background: var(--c-primary); }
.switch.on::after { transform: translateX(16px); background: #fff; }

.scene-input { width: 100%; margin-bottom: 8px; }
.scene-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.btn {
  padding: 5px 10px; border: 1px solid var(--c-panel-border); border-radius: 6px;
  background: transparent; color: var(--c-text); font-size: 11px; cursor: pointer;
}
.btn:hover { border-color: var(--c-primary); color: var(--c-primary); }
.btn.compact { padding: 4px 8px; }
.file-btn { position: relative; overflow: hidden; }
.file-btn input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.scene-tip { margin: 8px 0; font-size: 11px; line-height: 1.5; color: var(--c-muted); }
.scene-list { margin-top: 10px; border-top: 1px solid var(--c-panel-border); }
.scene-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--c-panel-border); }
.scene-item-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.scene-item-main strong { font-size: 12px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.scene-item-main span { font-size: 10px; color: var(--c-muted); }
.scene-item-actions { display: flex; gap: 4px; flex-shrink: 0; }
.scene-item-actions button {
  padding: 3px 7px; border: 1px solid var(--c-panel-border); border-radius: 4px;
  background: transparent; color: var(--c-muted); font-size: 10px; cursor: pointer;
}
.scene-item-actions button:hover { border-color: var(--c-primary); color: var(--c-primary); }

.empty {
  position: absolute; top: 40%; left: 50%; transform: translate(-50%, -50%);
  display: flex; flex-direction: column; align-items: center; gap: 12px;
  padding: 24px 32px; z-index: 20;
  background: var(--c-panel); border: 1px solid var(--c-panel-border); border-radius: 8px;
}
@media (max-width: 820px) {
  .side { width: 240px; }
}
</style>
