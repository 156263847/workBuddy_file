<template>
  <div class="ops">
    <header class="head">
      <div>
        <h1>运维视图</h1>
        <p>版本兼容矩阵 · 示例健康检查 · 访问热度统计（数据保存在本机）</p>
      </div>
      <div class="head-actions">
        <button class="btn" @click="refresh">刷新</button>
        <RouterLink class="btn" to="/gallery">← 返回示例中心</RouterLink>
      </div>
    </header>

    <main class="content">
      <section>
        <h2>版本兼容矩阵</h2>
        <table>
          <thead>
            <tr><th>来源</th><th>Cesium 版本</th><th>WebGL</th><th>底图 API</th><th>状态</th><th>说明</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in versionMatrix" :key="row.name">
              <td><strong>{{ row.name }}</strong></td>
              <td><code>{{ row.version }}</code></td>
              <td>{{ row.webgl }}</td>
              <td>{{ row.api }}</td>
              <td><span class="pill" :class="row.tone">{{ row.status }}</span></td>
              <td class="note">{{ row.note }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="split">
        <div>
          <div class="section-head">
            <h2>示例健康检查</h2>
            <button class="link-btn" @click="clearIssues">清除记录</button>
          </div>
          <table>
            <thead><tr><th>示例</th><th>状态</th><th>信息</th><th>时间</th></tr></thead>
            <tbody>
              <tr v-for="(record, slug) in health" :key="slug">
                <td><RouterLink :to="`/examples/${slug}`">{{ slug }}</RouterLink></td>
                <td><span class="pill" :class="record.status === 'ok' ? 'ok' : 'error'">{{ record.status === 'ok' ? '正常' : '异常' }}</span></td>
                <td class="note">{{ record.message || '—' }}</td>
                <td class="note">{{ formatTime(record.at) }}</td>
              </tr>
              <tr v-if="!Object.keys(health).length"><td colspan="4" class="note">暂无记录，打开任意示例后自动写入</td></tr>
            </tbody>
          </table>
        </div>
        <div>
          <h2>已保存场景</h2>
          <div class="scene-list">
            <div v-for="scene in scenes" :key="scene.meta.id" class="scene-item">
              <div>
                <strong>{{ scene.meta.name }}</strong>
                <span>{{ scene.meta.activeExample }} · {{ formatTime(scene.meta.savedAt) }}</span>
              </div>
              <button class="link-btn" @click="deleteScene(scene.meta.id)">删除</button>
            </div>
            <p v-if="!scenes.length" class="note">暂无保存的场景</p>
          </div>
        </div>
      </section>

      <section>
        <div class="section-head">
          <h2>访问热度</h2>
          <button class="link-btn" @click="resetStats">重置统计</button>
        </div>
        <div class="heat-list">
          <div v-for="item in heat" :key="item.slug" class="heat-item">
            <RouterLink class="heat-name" :to="`/examples/${item.slug}`">{{ item.slug }}</RouterLink>
            <div class="heat-bar"><span :style="{ width: `${item.percent}%` }"></span></div>
            <span class="heat-count">{{ item.count }}</span>
            <span class="note">{{ formatTime(item.lastAt) }}</span>
          </div>
          <p v-if="!heat.length" class="note">暂无访问记录</p>
        </div>
      </section>
    </main>
  </div>
</template>

<script setup lang="ts">
/**
 * 运维视图（P3）
 * ------------------------------------------------------------------
 * 版本矩阵为静态对照；健康检查与访问热度来自本地埋点，不依赖后端。
 */
import { computed, onMounted, ref } from 'vue'
import {
  clearHealth,
  getHealth,
  getVisits,
  resetVisits
} from '../telemetry'
import { listScenes, removeScene } from '../scene'
import type { HealthRecord, VisitRecord } from '../telemetry'
import type { SceneSnapshot } from '../scene'

const versionMatrix = [
  { name: '本平台', version: '1.147', webgl: 'WebGL2', api: 'baseLayer: false', status: '当前', tone: 'ok', note: 'vite-plugin-cesium 处理静态资源' },
  { name: 'wmcs SDK peer', version: '^1.95', webgl: 'WebGL1', api: 'imageryProvider', status: '兼容', tone: 'ok', note: 'fromProviderAsync 能力检测回退' },
  { name: 'wmcs 锁版本', version: '1.124', webgl: 'WebGL1 回退', api: 'baseLayer', status: '兼容', tone: 'ok', note: 'pnpm.overrides 固定，避免 1.140+ 强制 WebGL2' },
  { name: 'wmcs 应用', version: '1.106.1', webgl: 'WebGL1', api: 'baseLayer', status: '需 alias', tone: 'warn', note: 'Vite 需 alias cesium → Build/Cesium/index.js' }
]

const health = ref<Record<string, HealthRecord>>({})
const visits = ref<Record<string, VisitRecord>>({})
const scenes = ref<SceneSnapshot[]>([])

const heat = computed(() => {
  const entries = Object.entries(visits.value).map(([slug, record]) => ({
    slug,
    count: record.count,
    lastAt: record.lastAt,
    percent: 0
  }))
  const max = Math.max(1, ...entries.map((item) => item.count))
  return entries
    .map((item) => ({ ...item, percent: Math.round((item.count / max) * 100) }))
    .sort((a, b) => b.count - a.count)
})

function refresh(): void {
  health.value = getHealth()
  visits.value = getVisits()
  scenes.value = listScenes()
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('zh-CN')
}

function clearIssues(): void {
  clearHealth()
  refresh()
}

function resetStats(): void {
  resetVisits()
  refresh()
}

function deleteScene(id: string): void {
  scenes.value = removeScene(id)
}

onMounted(refresh)
</script>

<style scoped>
.ops { display: flex; flex-direction: column; height: 100%; background: var(--c-bg); overflow: hidden; }
.head {
  display: flex; align-items: center; justify-content: space-between; gap: 20px;
  padding: 20px 28px; border-bottom: 1px solid var(--c-panel-border); flex-shrink: 0;
}
.head h1 { margin: 0; font-size: 20px; letter-spacing: 0.04em; }
.head p { margin: 4px 0 0; font-size: 12px; color: var(--c-muted); }
.head-actions { display: flex; gap: 8px; }
.btn {
  padding: 6px 12px; border: 1px solid var(--c-panel-border); border-radius: 6px;
  background: transparent; color: var(--c-text); font-size: 12px; text-decoration: none;
}
.btn:hover { border-color: var(--c-primary); color: var(--c-primary); }
.content { flex: 1; min-height: 0; overflow-y: auto; padding: 24px 28px 40px; }
section { margin-bottom: 30px; }
h2 { margin: 0 0 12px; font-size: 15px; }
.section-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.section-head h2 { margin: 0; }
.link-btn { border: none; background: transparent; color: var(--c-primary); font-size: 11px; }
table { width: 100%; border-collapse: collapse; font-size: 12px; }
th, td { padding: 9px 10px; border-bottom: 1px solid var(--c-panel-border); text-align: left; }
th { font-weight: 500; color: var(--c-muted); font-size: 11px; }
td strong { font-weight: 500; }
code { font-size: 11px; color: var(--c-primary); }
.note { font-size: 11px; color: var(--c-muted); }
.pill { padding: 2px 8px; border-radius: 10px; border: 1px solid var(--c-panel-border); font-size: 10px; color: var(--c-muted); }
.pill.ok { color: #37d67a; border-color: rgba(55, 214, 122, 0.4); }
.pill.warn { color: #ffb04c; border-color: rgba(255, 176, 76, 0.4); }
.pill.error { color: #ff7a7a; border-color: rgba(255, 122, 122, 0.4); }
.split { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
.scene-list { border-top: 1px solid var(--c-panel-border); }
.scene-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--c-panel-border); }
.scene-item div { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.scene-item strong { font-size: 12px; font-weight: 500; }
.scene-item span { font-size: 10px; color: var(--c-muted); }
.heat-list { border-top: 1px solid var(--c-panel-border); }
.heat-item { display: grid; grid-template-columns: 160px 1fr 50px 150px; align-items: center; gap: 14px; padding: 9px 0; border-bottom: 1px solid var(--c-panel-border); font-size: 12px; }
.heat-name { color: var(--c-text); text-decoration: none; }
.heat-name:hover { color: var(--c-primary); }
.heat-bar { height: 6px; border-radius: 3px; background: var(--c-panel); overflow: hidden; }
.heat-bar span { display: block; height: 100%; background: var(--c-primary); }
.heat-count { font-variant-numeric: tabular-nums; color: var(--c-primary); }
@media (max-width: 900px) { .split { grid-template-columns: 1fr; } .heat-item { grid-template-columns: 120px 1fr 40px; } .heat-item .note { display: none; } }
</style>
