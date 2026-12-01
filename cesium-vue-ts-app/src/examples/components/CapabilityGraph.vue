<template>
  <div class="graph">
    <header class="head">
      <div>
        <h1>能力图谱</h1>
        <p>本平台 {{ EXAMPLES.length }} 个能力 ↔ wmcs-com {{ LEGACY_ENTRIES.length }} 个示例存档</p>
      </div>
      <RouterLink class="btn" to="/gallery">← 返回示例中心</RouterLink>
    </header>

    <div class="body">
      <aside class="capabilities">
        <button
          v-for="item in EXAMPLES"
          :key="item.slug"
          class="cap"
          :class="{ active: selected.slug === item.slug }"
          @click="selected = item"
        >
          <strong>{{ item.title }}</strong>
          <code>{{ item.capability }}</code>
          <span>{{ related(item).length }} 个相关存档</span>
        </button>
      </aside>

      <main class="detail">
        <div class="detail-head">
          <div>
            <h2>{{ selected.title }}</h2>
            <p>{{ selected.summary }}</p>
          </div>
          <RouterLink class="btn" :to="`/examples/${selected.slug}`">打开示例 →</RouterLink>
        </div>

        <div class="diagram-wrap">
          <svg :viewBox="`0 0 680 ${diagramHeight}`" width="100%" role="img" :aria-label="`${selected.capability} 与相关存档的关系图`">
            <title>能力关联图</title>
            <desc>{{ selected.capability }} 与 {{ graphEntries.length }} 个相关存档示例</desc>
            <line
              v-for="(entry, index) in graphEntries"
              :key="`line-${entry.id}`"
              x1="198"
              :y1="leftY"
              x2="408"
              :y2="rightY(index)"
              stroke="var(--c-panel-border)"
              stroke-width="0.5"
            />
            <rect x="18" :y="leftY - 22" width="180" height="44" rx="8" fill="var(--c-primary-weak)" stroke="var(--c-primary)" stroke-width="0.5" />
            <text x="108" :y="leftY" text-anchor="middle" dominant-baseline="central" font-size="12" fill="var(--c-primary)">{{ short(selected.capability, 22) }}</text>
            <g v-for="(entry, index) in graphEntries" :key="entry.id">
              <rect x="408" :y="rightY(index) - 16" width="252" height="32" rx="6" fill="var(--c-panel)" stroke="var(--c-panel-border)" stroke-width="0.5" />
              <text x="420" :y="rightY(index)" dominant-baseline="central" font-size="12" fill="var(--c-text)">{{ short(entry.title, 28) }}</text>
            </g>
          </svg>
        </div>

        <div class="section-label">相关存档示例（{{ related(selected).length }}，显示前 {{ visibleRelated.length }}）</div>
        <div class="cards">
          <RouterLink
            v-for="entry in visibleRelated"
            :key="entry.id"
            class="card"
            :to="`/references?id=${encodeURIComponent(entry.id)}`"
          >
            <div class="card-top">
              <strong>{{ entry.title }}</strong>
              <span>{{ entry.lines }} 行</span>
            </div>
            <code>{{ entry.name }}</code>
            <p v-if="entry.summary">{{ short(entry.summary, 60) }}</p>
            <div class="badges">
              <span v-for="dep in entry.dependencies" :key="dep" class="badge">{{ dep }}</span>
            </div>
          </RouterLink>
          <p v-if="!related(selected).length" class="empty">未找到相关存档</p>
        </div>
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 能力图谱（P2）
 * ------------------------------------------------------------------
 * 左侧是本平台的可运行能力，右侧是 wmcs-com 源码库中与之相关的示例。
 * 关联规则基于能力名、标签与示例名的关键词匹配，不引入额外依赖。
 */
import { computed, ref } from 'vue'
import { EXAMPLES } from '../registry'
import type { ExampleEntry } from '../registry'
import { LEGACY_ENTRIES } from '../legacyCatalog'
import type { LegacyEntry } from '../legacyCatalog'

const selected = ref<ExampleEntry>(EXAMPLES[0])

const keywordGroups: { key: string; words: string[] }[] = [
  { key: 'viewer', words: ['viewer', 'camera', '相机', '初始化'] },
  { key: 'layer', words: ['layer', 'imagery', '底图', '图层'] },
  { key: 'entity', words: ['entity', 'point', 'polyline', 'billboard', 'label', '标注', '点线面'] },
  { key: 'glow', words: ['glow', '发光', '轨迹'] },
  { key: 'city', words: ['city', 'building', 'model', '白模', '建筑'] },
  { key: 'fence', words: ['fence', 'alarm', '围栏', '报警'] },
  { key: 'track', words: ['track', 'flight', '轨迹', '飞行'] },
  { key: 'grid', words: ['grid', '网格'] },
  { key: 'radar', words: ['radar', '雷达'] },
  { key: 'weather', words: ['weather', 'cloud', 'rain', 'snow', 'wind', '气象', '云', '雨', '雪', '风'] },
  { key: 'chart', words: ['chart', '图表', 'profile'] },
  { key: 'component', words: ['panel', 'chat', 'popup', '组件'] }
]

const groupKeywords: Record<string, string[]> = {
  quickstart: ['viewer', 'camera', '相机', '初始化'],
  basemap: ['layer', 'imagery', 'grid', 'mask', '底图', '图层'],
  entities: ['plot', 'marker', 'indicator', 'panel', 'label', 'annotation', 'draw', 'shape', '标绘', '标注'],
  business: ['city', 'building', 'model', 'fence', 'alarm', 'track', 'work', 'radar', 'weather', '白模', '围栏', '报警', '轨迹', '人影', '气象']
}

function keysOf(entry: ExampleEntry): string[] {
  const text = `${entry.capability} ${entry.tags.join(' ')} ${entry.title}`.toLowerCase()
  const keys = keywordGroups
    .filter((group) => group.words.some((word) => text.includes(word)))
    .map((group) => group.key)
  return [...new Set([...keys, ...(groupKeywords[entry.group] ?? [])])]
}

function related(entry: ExampleEntry): LegacyEntry[] {
  const keys = keysOf(entry)
  if (!keys.length) return []
  return LEGACY_ENTRIES.filter((legacy) => {
    const text = `${legacy.name} ${legacy.title} ${legacy.summary} ${legacy.dependencies.join(' ')}`.toLowerCase()
    return keys.some((key) => text.includes(key))
  })
}

const visibleRelated = computed(() => related(selected.value).slice(0, 12))
const graphEntries = computed(() => related(selected.value).slice(0, 6))
const leftY = computed(() => 22 + (graphEntries.value.length * 40) / 2)
const diagramHeight = computed(() => Math.max(90, 44 + graphEntries.value.length * 40))

function rightY(index: number): number {
  return 22 + index * 40 + 16
}

function short(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}
</script>

<style scoped>
.graph { display: flex; flex-direction: column; height: 100%; background: var(--c-bg); overflow: hidden; }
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
.body { display: flex; flex: 1; min-height: 0; }
.capabilities { width: 240px; flex-shrink: 0; padding: 16px; overflow-y: auto; border-right: 1px solid var(--c-panel-border); }
.cap {
  display: flex; flex-direction: column; gap: 4px; width: 100%; margin-bottom: 8px; padding: 12px;
  border: 1px solid var(--c-panel-border); border-radius: 8px;
  background: var(--c-panel); color: var(--c-text); text-align: left;
}
.cap:hover { border-color: var(--c-primary); }
.cap.active { border-color: var(--c-primary); background: var(--c-primary-weak); }
.cap strong { font-size: 13px; font-weight: 500; }
.cap code { font-size: 10px; color: var(--c-primary); }
.cap span { font-size: 10px; color: var(--c-muted); }
.detail { flex: 1; min-width: 0; padding: 20px 28px 40px; overflow-y: auto; }
.detail-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.detail-head h2 { margin: 0; font-size: 16px; }
.detail-head p { margin: 6px 0 0; font-size: 12px; color: var(--c-muted); }
.diagram-wrap { margin: 18px 0 24px; padding: 10px; border: 1px solid var(--c-panel-border); border-radius: 10px; background: var(--c-panel); }
.section-label { margin: 14px 0 10px; font-size: 11px; color: var(--c-muted); }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
.card {
  display: flex; flex-direction: column; gap: 6px; padding: 12px;
  border: 1px solid var(--c-panel-border); border-radius: 8px;
  background: var(--c-panel); color: var(--c-text); text-decoration: none;
}
.card:hover { border-color: var(--c-primary); }
.card-top { display: flex; justify-content: space-between; gap: 8px; }
.card-top strong { font-size: 12px; font-weight: 500; }
.card-top span { font-size: 10px; color: var(--c-muted); }
.card code { font-size: 10px; color: var(--c-primary); }
.card p { margin: 0; font-size: 11px; line-height: 1.5; color: var(--c-muted); }
.badges { display: flex; flex-wrap: wrap; gap: 4px; }
.badge { padding: 1px 6px; border: 1px solid var(--c-panel-border); border-radius: 4px; font-size: 10px; color: var(--c-muted); }
.empty { padding: 30px; font-size: 12px; color: var(--c-muted); }
@media (max-width: 820px) { .capabilities { width: 180px; } }
</style>
