import type { AppRouteRecord } from '@/types/router'

/**
 * 框架基座路由
 * ------------------------------------------------------------------
 * /framework/overview   框架能力概览（动态路由 / 菜单 / 主题 / 图表卡片）
 */
export const frameworkRoutes: AppRouteRecord = {
  name: 'Framework',
  path: '/framework',
  component: '/index/index',
  meta: {
    title: 'menus.framework.title',
    icon: 'ri:stack-line',
    roles: ['R_SUPER', 'R_ADMIN']
  },
  children: [
    {
      path: 'overview',
      name: 'FrameworkOverview',
      component: '/framework/overview',
      meta: {
        title: 'menus.framework.overview',
        icon: 'ri:dashboard-line',
        keepAlive: false,
        fixedTab: true
      }
    }
  ]
}
