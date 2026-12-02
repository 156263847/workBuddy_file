<template>
  <div class="p-5">
    <div class="art-card mb-4 flex-cb p-5">
      <div>
        <h2 class="m-0 text-2xl font-semibold">框架能力基座</h2>
        <p class="mt-2 mb-0 text-sm text-g-500">
          本页仅用于验证框架能力：动态路由、菜单、主题切换与图表卡片。
        </p>
      </div>
      <div class="flex items-center gap-3">
        <ElTag type="success" effect="dark">{{ isDark ? '暗色主题' : '亮色主题' }}</ElTag>
        <ElButton type="primary" @click="toggleTheme">切换主题</ElButton>
      </div>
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
            <h3 class="m-0 text-base font-medium">主题访问趋势</h3>
            <span class="text-xs text-g-500">近 7 天</span>
          </div>
          <ArtLineChart
            :data="trendData"
            :x-axis-data="trendLabels"
            height="240px"
            show-area-color
          />
        </div>
      </ElCol>
      <ElCol :xs="24" :lg="8" class="mb-4">
        <div class="art-card h-full p-5">
          <div class="mb-3 flex-cb">
            <h3 class="m-0 text-base font-medium">能力分布</h3>
            <span class="text-xs text-g-500">框架内置</span>
          </div>
          <ArtRingChart
            :data="abilityData"
            :center-text="`${abilityData.length} 项`"
            height="240px"
            show-legend
          />
        </div>
      </ElCol>
    </ElRow>

    <div class="art-card p-5">
      <h3 class="mt-0 mb-4 text-base font-medium">已保留的框架能力</h3>
      <ElRow :gutter="12">
        <ElCol v-for="item in abilities" :key="item.title" :xs="24" :sm="12" :md="6">
          <div class="rounded-lg border border-[var(--art-border-color)] p-4 h-full">
            <p class="m-0 font-medium">{{ item.title }}</p>
            <p class="mt-2 mb-0 text-sm text-g-500">{{ item.description }}</p>
          </div>
        </ElCol>
      </ElRow>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { SystemThemeEnum } from '@/enums/appEnum'
  import { useSettingStore } from '@/store/modules/setting'

  defineOptions({ name: 'FrameworkOverview' })

  const settingStore = useSettingStore()
  const isDark = computed(() => settingStore.isDark)

  const toggleTheme = () => {
    const next = isDark.value ? SystemThemeEnum.LIGHT : SystemThemeEnum.DARK
    settingStore.setGlopTheme(next, next)
  }

  const stats = [
    { title: '动态路由', count: 1, description: '按需注册菜单路由', icon: 'ri:route-line', iconStyle: 'bg-[#5D87FF]' },
    { title: '菜单布局', count: 4, description: '左侧 / 顶部 / 混合 / 双列', icon: 'ri:menu-2-line', iconStyle: 'bg-[#B48DF3]' },
    { title: '主题模式', count: 3, description: '亮色 / 暗色 / 跟随系统', icon: 'ri:paint-brush-line', iconStyle: 'bg-[#38C0FC]' },
    { title: '图表卡片', count: 9, description: '折线 / 柱状 / 环形等', icon: 'ri:bar-chart-box-line', iconStyle: 'bg-[#60C041]' }
  ]

  const trendData = [28, 42, 35, 58, 49, 72, 65]
  const trendLabels = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
  const abilityData = [
    { name: '动态路由', value: 25 },
    { name: '菜单', value: 25 },
    { name: '主题', value: 25 },
    { name: '图表卡片', value: 25 }
  ]

  const abilities = [
    { title: '动态路由', description: '前端模式由路由模块生成菜单，后端模式由接口返回菜单并动态注册。' },
    { title: '菜单系统', description: '支持多级菜单、标签页、面包屑、快捷入口与权限过滤。' },
    { title: '主题系统', description: '支持明暗主题、系统主题、主色切换与菜单样式配置。' },
    { title: '图表卡片', description: '内置 ECharts 折线、柱状、环形等组件及统计卡片。' }
  ]
</script>
