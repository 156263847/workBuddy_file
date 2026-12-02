<template>
  <div class="p-5">
    <div class="art-card mb-4 flex-cb p-5">
      <div>
        <h2 class="m-0 text-2xl font-semibold">示例中心</h2>
        <p class="mt-2 mb-0 text-sm text-g-500">
          共 {{ EXAMPLES.length }} 个示例 · {{ EXAMPLE_GROUPS.length }} 个分类 · 平台与 SDK 统一检索
        </p>
      </div>
      <ElInput
        v-model="keyword"
        clearable
        placeholder="搜索名称、标签或能力"
        style="width: 280px"
      >
        <template #prefix><ElIcon><Search /></ElIcon></template>
      </ElInput>
    </div>

    <div class="art-card mb-4 flex items-center gap-3 p-4">
      <span class="text-sm text-g-600">分类</span>
      <ElRadioGroup v-model="activeGroup">
        <ElRadioButton value="all">全部</ElRadioButton>
        <ElRadioButton v-for="group in EXAMPLE_GROUPS" :key="group.slug" :value="group.slug">
          {{ group.title }}
        </ElRadioButton>
      </ElRadioGroup>
      <div class="ml-auto flex items-center gap-3">
        <span class="text-sm text-g-600">来源</span>
        <ElSelect v-model="activeSource" style="width: 130px">
          <ElOption label="全部" value="all" />
          <ElOption label="平台示例" value="builtin" />
          <ElOption label="SDK 示例" value="sdk" />
        </ElSelect>
      </div>
    </div>

    <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      <div
        v-for="entry in visibleExamples"
        :key="entry.slug"
        class="art-card cursor-pointer p-4 transition-transform hover:-translate-y-0.5"
        @click="openExample(entry)"
      >
        <div class="mb-2 flex items-start justify-between gap-2">
          <h3 class="m-0 text-base font-medium">{{ entry.title }}</h3>
          <ElTag :type="entry.source === 'sdk' ? 'warning' : 'primary'" effect="plain" size="small">
            {{ SOURCE_LABEL[entry.source] }}
          </ElTag>
        </div>
        <p class="mb-3 h-10 overflow-hidden text-sm leading-5 text-g-600">{{ entry.summary }}</p>
        <div class="mb-3 flex flex-wrap gap-1">
          <ElTag v-for="tag in entry.tags.slice(0, 3)" :key="tag" size="small" effect="plain">
            {{ tag }}
          </ElTag>
        </div>
        <div class="flex-cb border-t border-[var(--art-border-color)] pt-3 text-xs text-g-500">
          <span>{{ groupTitle(entry.group) }}</span>
          <span :class="entry.status === 'stable' ? 'text-[var(--el-color-success)]' : 'text-[var(--el-color-warning)]'">
            {{ STATUS_LABEL[entry.status] }}
          </span>
        </div>
      </div>
    </div>

    <ElEmpty v-if="!visibleExamples.length" description="没有匹配的示例，试试其他关键词" />
  </div>
</template>

<script setup lang="ts">
  import { computed, ref } from 'vue'
  import { useRouter } from 'vue-router'
  import { Search } from '@element-plus/icons-vue'
  import { EXAMPLES, EXAMPLE_GROUPS, SOURCE_LABEL, STATUS_LABEL } from '@demo/examples/registry'
  import type { ExampleEntry } from '@demo/examples/registry'

  defineOptions({ name: 'CesiumDemoGallery' })

  const router = useRouter()
  const keyword = ref('')
  const activeGroup = ref('all')
  const activeSource = ref('all')

  const visibleExamples = computed(() => {
    const q = keyword.value.trim().toLowerCase()
    return EXAMPLES.filter((entry) => {
      if (activeGroup.value !== 'all' && entry.group !== activeGroup.value) return false
      if (activeSource.value !== 'all' && entry.source !== activeSource.value) return false
      if (!q) return true
      return [entry.title, entry.summary, entry.capability, ...entry.tags]
        .join(' ').toLowerCase().includes(q)
    })
  })

  const groupTitle = (slug: string) => EXAMPLE_GROUPS.find((g) => g.slug === slug)?.title ?? slug
  const openExample = (entry: ExampleEntry) => router.push(`/cesium/example/${entry.slug}`)
</script>
