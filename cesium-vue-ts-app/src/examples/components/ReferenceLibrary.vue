<template>
  <div class="refs">
    <header class="head">
      <div>
        <h1>示例源码库</h1>
        <p>来自 wmcs-com 的 {{ LEGACY_ENTRIES.length }} 个示例存档 · 仅展示源码，不参与编译与运行</p>
      </div>
      <RouterLink class="btn" to="/gallery">← 返回示例中心</RouterLink>
    </header>

    <div class="filters">
      <label class="search">
        <input v-model="query" type="search" placeholder="搜索名称 / 摘要 / 依赖" aria-label="搜索示例源码" />
      </label>
      <div class="chips">
        <button class="chip" :class="{ active: category === 'all' }" @click="category = 'all'">
          全部 <span>{{ LEGACY_ENTRIES.length }}</span>
        </button>
        <button
          v-for="item in LEGACY_CATEGORIES"
          :key="item.slug"
          class="chip"
          :class="{ active: category === item.slug }"
          @click="category = item.slug"
        >
          {{ item.title }} <span>{{ categoryCounts[item.slug] }}</span>
        </button>
      </div>
      <label class="dep-filter">
        <span>依赖</span>
        <select v-model="dependency">
          <option value="all">全部</option>
          <option v-for="dep in LEGACY_DEPENDENCIES" :key="dep" :value="dep">{{ dep }}</option>
        </select>
      </label>
    </div>

    <div class="meta-line">
      当前显示 {{ filtered.length }} 个 ·
      <span v-for="item in LEGACY_CATEGORIES" :key="item.slug">{{ item.title }} {{ categoryCounts[item.slug] }} · </span>
      可原样运行 {{ portableCount }} 个
    </div>

    <div class="body">
      <div class="list">
        <button
          v-for="entry in filtered"
          :key="entry.id"
          class="item"
          :class="{ active: selected?.id === entry.id }"
          @click="select(entry)"
        >
          <div class="item-top">
            <strong>{{ entry.title }}</strong>
            <span class="lines">{{ entry.lines }} 行</span>
          </div>
          <code class="name">{{ entry.name }}</code>
          <p v-if="entry.summary" class="summary">{{ entry.summary }}</p>
          <div class="badges">
            <span v-for="dep in entry.dependencies" :key="dep" class="badge">{{ dep }}</span>
            <span v-if="entry.localImports.length" class="badge local">相对导入 {{ entry.localImports.length }}</span>
            <span v-if="entry.internalAddress" class="badge warn">内网地址</span>
            <span v-if="entry.portable" class="badge ok">可原样运行</span>
          </div>
        </button>
        <p v-if="!filtered.length" class="empty">没有匹配的示例</p>
      </div>

      <aside class="detail">
        <template v-if="selected">
          <div class="detail-head">
            <div>
              <h2>{{ selected.title }}</h2>
              <code>{{ selected.file }}</code>
            </div>
            <button class="btn compact" @click="copySource">{{ copied ? '已复制' : '复制源码' }}</button>
          </div>
          <div class="detail-meta">
            <span>分类：{{ categoryTitle(selected.category) }}</span>
            <span>行数：{{ selected.lines }}</span>
            <span>大小：{{ formatBytes(selected.bytes) }}</span>
            <span>依赖：{{ selected.dependencies.length ? selected.dependencies.join(' / ') : '无' }}</span>
          </div>
          <p v-for="local in selected.localImports" :key="local" class="notice">
            相对导入 {{ local }} —— 需同时迁移该文件或改写引用后才能运行。
          </p>
          <pre class="source"><code>{{ source || '加载中…' }}</code></pre>
        </template>
        <p v-else class="empty detail-empty">从左侧选择一个示例查看完整源码</p>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * wmcs-com 示例源码库
 * ------------------------------------------------------------------
 * legacy/ 下的 67 个 .vue 是只读存档，不进入现有示例路由与编译链路。
 * 本页按自动生成的目录数据检索，用 ?raw 懒加载源码文本展示。
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  LEGACY_CATEGORIES,
  LEGACY_DEPENDENCIES,
  LEGACY_ENTRIES,
  findLegacyEntry,
  searchLegacyEntries
} from '../legacyCatalog'
import type { LegacyEntry } from '../legacyCatalog'

const sources = import.meta.glob('../legacy/**/*.vue', { query: '?raw', import: 'default' })
const route = useRoute()
const router = useRouter()

const query = ref('')
const category = ref('all')
const dependency = ref('all')
const selected = ref<LegacyEntry | null>(null)
const source = ref('')
const copied = ref(false)

const filtered = computed(() => searchLegacyEntries(query.value, category.value, dependency.value))
const categoryCounts = computed(() =>
  Object.fromEntries(
    LEGACY_CATEGORIES.map((item) => [
      item.slug,
      LEGACY_ENTRIES.filter((entry) => entry.category === item.slug).length
    ])
  )
)
const portableCount = computed(() => LEGACY_ENTRIES.filter((entry) => entry.portable).length)

function categoryTitle(slug: string): string {
  return LEGACY_CATEGORIES.find((item) => item.slug === slug)?.title ?? slug
}

function formatBytes(bytes: number): string {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`
}

async function select(entry: LegacyEntry): Promise<void> {
  selected.value = entry
  source.value = ''
  copied.value = false
  void router.replace({ query: { ...route.query, id: entry.id } })
  const key = `../${entry.file.replace(/^\.\//, '')}`
  const loader = sources[key]
  if (!loader) {
    source.value = '未找到源码文件'
    return
  }
  const raw = await loader()
  source.value = String(raw ?? '')
}

onMounted(() => {
  const id = route.query.id
  const entry = typeof id === 'string' ? findLegacyEntry(id) : undefined
  if (entry) void select(entry)
})

async function copySource(): Promise<void> {
  if (!source.value) return
  try {
    await navigator.clipboard.writeText(source.value)
    copied.value = true
    window.setTimeout(() => (copied.value = false), 1500)
  } catch {
    copied.value = false
  }
}
</script>

<style scoped>
.refs { display: flex; flex-direction: column; height: 100%; background: var(--c-bg); overflow: hidden; }
.head {
  display: flex; align-items: center; justify-content: space-between; gap: 20px;
  padding: 20px 28px; border-bottom: 1px solid var(--c-panel-border); flex-shrink: 0;
}
.head h1 { margin: 0; font-size: 20px; letter-spacing: 0.04em; }
.head p { margin: 4px 0 0; font-size: 12px; color: var(--c-muted); }
.btn {
  padding: 6px 12px; border: 1px solid var(--c-panel-border); border-radius: 6px;
  background: transparent; color: var(--c-text); font-size: 12px; text-decoration: none;
}
.btn:hover { border-color: var(--c-primary); color: var(--c-primary); }
.btn.compact { padding: 4px 10px; flex-shrink: 0; }
.filters {
  display: flex; align-items: center; gap: 16px; flex-wrap: wrap;
  padding: 14px 28px; border-bottom: 1px solid var(--c-panel-border); flex-shrink: 0;
}
.search input {
  width: 260px; height: 32px; padding: 0 10px;
  border: 1px solid var(--c-panel-border); border-radius: 6px;
  background: var(--c-panel); color: var(--c-text); font-size: 13px; outline: none;
}
.search input:focus { border-color: var(--c-primary); }
.chips { display: flex; gap: 6px; flex-wrap: wrap; }
.chip {
  padding: 5px 10px; border: 1px solid var(--c-panel-border); border-radius: 12px;
  background: transparent; color: var(--c-muted); font-size: 12px;
}
.chip.active { border-color: var(--c-primary); color: var(--c-primary); background: var(--c-primary-weak); }
.chip span { opacity: 0.7; }
.dep-filter { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--c-muted); }
.dep-filter select {
  height: 30px; padding: 0 8px; border: 1px solid var(--c-panel-border); border-radius: 6px;
  background: var(--c-panel); color: var(--c-text); font-size: 12px;
}
.meta-line { padding: 8px 28px; font-size: 11px; color: var(--c-muted); flex-shrink: 0; }
.body { display: flex; flex: 1; min-height: 0; border-top: 1px solid var(--c-panel-border); }
.list { width: 380px; flex-shrink: 0; padding: 14px; overflow-y: auto; border-right: 1px solid var(--c-panel-border); }
.item {
  display: block; width: 100%; margin-bottom: 8px; padding: 12px;
  border: 1px solid var(--c-panel-border); border-radius: 8px;
  background: var(--c-panel); color: var(--c-text); text-align: left;
}
.item:hover { border-color: var(--c-primary); }
.item.active { border-color: var(--c-primary); background: var(--c-primary-weak); }
.item-top { display: flex; justify-content: space-between; gap: 8px; }
.item-top strong { font-size: 13px; font-weight: 500; }
.lines { font-size: 11px; color: var(--c-muted); }
.name { display: block; margin-top: 4px; font-size: 11px; color: var(--c-primary); }
.summary {
  margin: 8px 0 0; font-size: 11px; line-height: 1.5; color: var(--c-muted);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.badges { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 10px; }
.badge { padding: 1px 6px; border-radius: 4px; border: 1px solid var(--c-panel-border); font-size: 10px; color: var(--c-muted); }
.badge.local { color: var(--c-primary); border-color: var(--c-primary); }
.badge.warn { color: #ffb04c; border-color: rgba(255, 176, 76, 0.4); }
.badge.ok { color: #37d67a; border-color: rgba(55, 214, 122, 0.4); }
.detail { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 16px; overflow: hidden; }
.detail-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
.detail-head h2 { margin: 0 0 4px; font-size: 15px; }
.detail-head code { font-size: 11px; color: var(--c-muted); }
.detail-meta { display: flex; flex-wrap: wrap; gap: 14px; margin: 12px 0; font-size: 11px; color: var(--c-muted); }
.notice { margin: 0 0 8px; padding: 8px 10px; border-radius: 6px; background: var(--c-primary-weak); color: var(--c-primary); font-size: 11px; }
.source {
  flex: 1; min-height: 0; margin: 0; padding: 14px; overflow: auto;
  border: 1px solid var(--c-panel-border); border-radius: 8px; background: rgba(0, 0, 0, 0.25);
  color: var(--c-text); font-family: 'Cascadia Code', Consolas, monospace; font-size: 11px; line-height: 1.6;
  white-space: pre;
}
.empty { padding: 40px; text-align: center; font-size: 12px; color: var(--c-muted); }
.detail-empty { margin: auto; }
@media (max-width: 900px) {
  .list { width: 260px; }
}
</style>
