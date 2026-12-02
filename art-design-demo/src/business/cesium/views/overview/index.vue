<template>
  <div class="p-5">
    <div class="art-card mb-4 flex-cb p-5">
      <div>
        <h2 class="m-0 text-2xl font-semibold">Cesium 示例演示系统</h2>
        <p class="mt-2 mb-0 text-sm text-g-500">
          以可插拔业务模块方式接入框架基座，示例元数据统一由注册表驱动。
        </p>
      </div>
      <ElButton type="primary" @click="router.push('/cesium/gallery')">进入示例中心</ElButton>
    </div>

    <ElRow :gutter="16">
      <ElCol v-for="item in stats" :key="item.title" :xs="24" :sm="12" :md="6" class="mb-4">
        <ArtStatsCard
          :title="item.title"
          :count="item.count"
          :description="item.description"
          :icon="item.icon"
          :icon-style="item.iconStyle"
          :show-arrow="false"
        />
      </ElCol>
    </ElRow>

    <ElRow :gutter="16">
      <ElCol :xs="24" :lg="16" class="mb-4">
        <div class="art-card h-full p-5">
          <div class="mb-3 flex-cb">
            <h3 class="m-0 text-base font-medium">各分类示例数量</h3>
            <span class="text-xs text-g-500">注册表统计</span>
          </div>
          <ArtLineChart
            :data="groupCounts"
            :x-axis-data="groupLabels"
            height="260px"
            show-area-color
          />
        </div>
      </ElCol>
      <ElCol :xs="24" :lg="8" class="mb-4">
        <div class="art-card h-full p-5">
          <div class="mb-3 flex-cb">
            <h3 class="m-0 text-base font-medium">示例来源分布</h3>
            <span class="text-xs text-g-500">平台 / SDK</span>
          </div>
          <ArtRingChart
            :data="sourceData"
            :center-text="`${EXAMPLES.length} 项`"
            height="260px"
            show-legend
          />
        </div>
      </ElCol>
    </ElRow>

    <div class="art-card p-5">
      <div class="mb-4 flex-cb">
        <h3 class="m-0 text-base font-medium">访问热度 Top 5</h3>
        <ElButton link type="primary" @click="resetVisits(); refreshVisits()">重置统计</ElButton>
      </div>
      <ElTable :data="hotExamples" height="260" stripe>
        <ElTableColumn type="index" label="排名" width="70" />
        <ElTableColumn prop="title" label="示例" min-width="180">
          <template #default="{ row }">
            <ElButton link type="primary" @click="router.push(`/cesium/example/${row.slug}`)">
              {{ row.title }}
            </ElButton>
          </template>
        </ElTableColumn>
        <ElTableColumn prop="groupTitle" label="分类" min-width="140" />
        <ElTableColumn prop="count" label="访问次数" width="120" />
        <ElTableColumn prop="lastAt" label="最近访问" min-width="180" />
      </ElTable>
      <ElEmpty v-if="!hotExamples.length" description="暂无访问记录，打开任意示例后即可统计" />
    </div>
  </div>
</template>

<script setup lang="ts">
  import { computed, ref, onMounted } from 'vue'
  import { useRouter } from 'vue-router'
  import { EXAMPLES, EXAMPLE_GROUPS } from '@demo/examples/registry'
  import { getVisits, resetVisits } from '@demo/examples/telemetry'

  defineOptions({ name: 'CesiumDemoOverview' })

  const router = useRouter()

  const grouped = computed(() => EXAMPLE_GROUPS.map((group) => ({
    ...group,
    items: EXAMPLES.filter((item) => item.group === group.slug)
  })))

  const stats = [
    { title: '示例总数', count: EXAMPLES.length, description: '注册表登记总数', icon: 'ri:apps-line', iconStyle: 'bg-[#5D87FF]' },
    { title: '能力分类', count: EXAMPLE_GROUPS.length, description: '按类型统一归档', icon: 'ri:archive-line', iconStyle: 'bg-[#B48DF3]' },
    { title: '平台示例', count: EXAMPLES.filter((i) => i.source === 'builtin').length, description: '由承载页管理 Viewer', icon: 'ri:code-box-line', iconStyle: 'bg-[#38C0FC]' },
    { title: 'SDK 示例', count: EXAMPLES.filter((i) => i.source === 'sdk').length, description: 'wmcs-cesium 能力验证', icon: 'ri:box-3-line', iconStyle: 'bg-[#60C041]' }
  ]

  const groupLabels = computed(() => grouped.value.map((g) => g.title))
  const groupCounts = computed(() => grouped.value.map((g) => g.items.length))
  const sourceData = computed(() => [
    { name: '平台示例', value: EXAMPLES.filter((i) => i.source === 'builtin').length },
    { name: 'SDK 示例', value: EXAMPLES.filter((i) => i.source === 'sdk').length }
  ])

  const visits = ref<Record<string, { count: number; lastAt: string }>>({})
  const refreshVisits = () => { visits.value = getVisits() }
  onMounted(refreshVisits)

  const hotExamples = computed(() => Object.entries(visits.value)
    .map(([slug, record]) => {
      const entry = EXAMPLES.find((item) => item.slug === slug)
      const group = EXAMPLE_GROUPS.find((item) => item.slug === entry?.group)
      return {
        slug,
        title: entry?.title ?? slug,
        groupTitle: group?.title ?? '-',
        count: record.count,
        lastAt: record.lastAt
      }
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 5))
</script>
