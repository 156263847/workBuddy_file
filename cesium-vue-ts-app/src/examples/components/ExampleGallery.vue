<template>
  <div class="gallery">
    <header class="gallery-head">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true"></span>
        <div>
          <h1>Cesium 示例中心</h1>
          <p>按能力浏览、检索并打开三维示例</p>
        </div>
      </div>
      <div class="head-actions">
        <label class="search">
          <span class="search-icon" aria-hidden="true"></span>
          <input v-model="query" type="search" placeholder="搜索标题 / 标签 / 能力" aria-label="搜索示例" />
        </label>
        <RouterLink class="btn" to="/ops">运维 ↗</RouterLink>
        <RouterLink class="btn" to="/scene">完整场景 ↗</RouterLink>
      </div>
    </header>

    <div class="gallery-body">
      <aside class="groups">
        <button
          class="group-item"
          :class="{ active: activeGroup === 'all' }"
          @click="activeGroup = 'all'"
        >
          <span>全部示例</span>
          <span class="count">{{ visibleExamples.length }}</span>
        </button>
        <button
          v-for="group in groups"
          :key="group.slug"
          class="group-item"
          :class="{ active: activeGroup === group.slug }"
          @click="activeGroup = group.slug"
        >
          <span>{{ group.title }}</span>
          <span class="count">{{ group.items.length }}</span>
        </button>
        <div class="filter-label">来源</div>
        <button
          v-for="source in sources"
          :key="source.key"
          class="group-item compact"
          :class="{ active: activeSource === source.key }"
          @click="activeSource = source.key"
        >
          <span>{{ source.label }}</span>
        </button>
        <div class="group-hint">共 {{ EXAMPLES.length }} 个示例 · {{ EXAMPLE_GROUPS.length }} 类</div>
      </aside>

      <main class="content">
        <div v-if="!visibleExamples.length" class="empty">
          <p>没有匹配的示例</p>
          <button class="btn" @click="resetFilters">清除筛选</button>
        </div>

        <section v-for="section in visibleSections" :key="section.group.slug" class="section">
          <div class="section-head">
            <h2>{{ section.group.title }}</h2>
            <span>{{ section.group.description }}</span>
          </div>
          <div class="cards">
            <RouterLink
              v-for="item in section.items"
              :key="item.slug"
              class="card"
              :to="`/examples/${item.slug}`"
            >
              <div class="card-top">
                <span class="capability">{{ item.capability }}</span>
                <span class="source" :class="item.source">{{ SOURCE_LABEL[item.source] }}</span>
                <span class="status" :class="item.status">{{ STATUS_LABEL[item.status] }}</span>
              </div>
              <h3>{{ item.title }}</h3>
              <p>{{ item.summary }}</p>
              <div class="tags">
                <span v-for="tag in item.tags" :key="tag" class="tag">{{ tag }}</span>
              </div>
              <span class="open">打开示例 →</span>
            </RouterLink>
          </div>
        </section>
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  EXAMPLES,
  EXAMPLE_GROUPS,
  SOURCE_LABEL,
  STATUS_LABEL,
  groupExamples,
  searchExamples
} from '../registry'

const query = ref('')
const activeGroup = ref('all')
const activeSource = ref<'all' | 'builtin' | 'sdk'>('all')
const sources = [
  { key: 'all', label: '全部来源' },
  { key: 'builtin', label: '平台' },
  { key: 'sdk', label: 'SDK' }
] as const

const groups = computed(() => groupExamples())
const visibleExamples = computed(() => {
  let matched = searchExamples(query.value)
  if (activeSource.value !== 'all') {
    matched = matched.filter((item) => item.source === activeSource.value)
  }
  return activeGroup.value === 'all'
    ? matched
    : matched.filter((item) => item.group === activeGroup.value)
})
const visibleSections = computed(() =>
  groups.value
    .map((section) => ({
      group: section,
      items: section.items.filter((item) => visibleExamples.value.includes(item))
    }))
    .filter((section) => section.items.length > 0)
)

function resetFilters() {
  query.value = ''
  activeGroup.value = 'all'
  activeSource.value = 'all'
}
</script>

<style scoped>
.gallery {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--c-bg);
}
.gallery-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 20px 28px;
  border-bottom: 1px solid var(--c-panel-border);
}
.brand {
  display: flex;
  align-items: center;
  gap: 14px;
}
.brand-mark {
  width: 10px;
  height: 34px;
  border-radius: 3px;
  background: var(--c-primary);
}
.brand h1 {
  margin: 0;
  font-size: 20px;
  letter-spacing: 0.04em;
}
.brand p {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--c-muted);
}
.head-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}
.search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  height: 36px;
  border: 1px solid var(--c-panel-border);
  border-radius: 8px;
  background: var(--c-panel);
}
.search-icon {
  width: 12px;
  height: 12px;
  border: 1.5px solid var(--c-muted);
  border-radius: 50%;
  position: relative;
}
.search-icon::after {
  content: '';
  position: absolute;
  right: -4px;
  bottom: -3px;
  width: 6px;
  height: 1.5px;
  background: var(--c-muted);
  transform: rotate(45deg);
}
.search input {
  width: 240px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--c-text);
  font-size: 13px;
}
.search input::placeholder {
  color: var(--c-muted);
}
.gallery-body {
  display: flex;
  flex: 1;
  min-height: 0;
}
.groups {
  width: 200px;
  flex-shrink: 0;
  padding: 20px 14px;
  border-right: 1px solid var(--c-panel-border);
  overflow-y: auto;
}
.group-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 10px 12px;
  margin-bottom: 4px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--c-muted);
  font-size: 13px;
  text-align: left;
}
.group-item:hover {
  color: var(--c-text);
  background: var(--c-primary-weak);
}
.group-item.active {
  color: var(--c-primary);
  border-color: var(--c-panel-border);
  background: var(--c-primary-weak);
}
.count {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  opacity: 0.7;
}
.group-item.compact { padding: 6px 12px; font-size: 12px; }
.filter-label {
  margin-top: 18px; padding: 0 12px 6px;
  font-size: 11px; color: var(--c-muted);
}
.group-hint {
  margin-top: 20px;
  padding: 0 12px;
  font-size: 11px;
  color: var(--c-muted);
}
.content {
  flex: 1;
  min-width: 0;
  padding: 24px 28px 40px;
  overflow-y: auto;
}
.section {
  margin-bottom: 32px;
}
.section-head {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin-bottom: 14px;
}
.section-head h2 {
  margin: 0;
  font-size: 16px;
}
.section-head span {
  font-size: 12px;
  color: var(--c-muted);
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 14px;
}
.card {
  display: flex;
  flex-direction: column;
  min-height: 168px;
  padding: 16px;
  border: 1px solid var(--c-panel-border);
  border-radius: 10px;
  background: var(--c-panel);
  color: var(--c-text);
  text-decoration: none;
  transition: border-color 0.15s, transform 0.15s;
}
.card:hover {
  border-color: var(--c-primary);
  transform: translateY(-2px);
}
.card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.capability {
  font-size: 11px;
  font-family: monospace;
  color: var(--c-primary);
}
.source {
  padding: 2px 7px;
  border-radius: 10px;
  font-size: 10px;
  border: 1px solid var(--c-panel-border);
  color: var(--c-muted);
}
.source.sdk { border-color: rgba(90, 160, 255, 0.45); color: #6fb4ff; }
.source.builtin { border-color: rgba(55, 214, 122, 0.4); color: #37d67a; }
.status {
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 10px;
  border: 1px solid var(--c-panel-border);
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
.card h3 {
  margin: 0 0 6px;
  font-size: 15px;
}
.card p {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--c-muted);
}
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 12px;
}
.tag {
  padding: 2px 8px;
  border-radius: 4px;
  background: var(--c-primary-weak);
  color: var(--c-primary);
  font-size: 10px;
}
.open {
  margin-top: auto;
  padding-top: 12px;
  font-size: 12px;
  color: var(--c-primary);
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 80px 0;
  color: var(--c-muted);
}
@media (max-width: 820px) {
  .groups {
    width: 150px;
  }
  .search input {
    width: 140px;
  }
}
</style>
