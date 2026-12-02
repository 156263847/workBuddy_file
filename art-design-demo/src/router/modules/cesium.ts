import type { AppRouteRecord } from '@/types/router'

/**
 * Cesium 示例演示业务模块（可插拔）
 * ------------------------------------------------------------------
 * 接入：在 router/modules/index.ts 中注册 cesiumRoutes 即可。
 * 移除：删除该注册项与 src/business/cesium 目录，框架基座不受影响。
 *
 * 页面组件直接引用业务模块内部路径，不依赖框架 views 目录的组件加载器。
 */
export const cesiumRoutes: AppRouteRecord = {
  name: 'CesiumDemo',
  path: '/cesium',
  component: '/index/index',
  meta: {
    title: 'menus.cesium.title',
    icon: 'ri:global-line',
    roles: ['R_SUPER', 'R_ADMIN']
  },
  children: [
    {
      path: 'overview',
      name: 'CesiumDemoOverview',
      component: () => import('@demo/views/overview/index.vue'),
      meta: {
        title: 'menus.cesium.overview',
        icon: 'ri:dashboard-line',
        keepAlive: false,
        fixedTab: true
      }
    },
    {
      path: 'gallery',
      name: 'CesiumDemoGallery',
      component: () => import('@demo/views/gallery/index.vue'),
      meta: {
        title: 'menus.cesium.gallery',
        icon: 'ri:apps-line',
        keepAlive: false
      }
    },
    {
      path: 'example/:slug',
      name: 'CesiumDemoExample',
      component: () => import('@demo/views/example/index.vue'),
      meta: {
        title: 'menus.cesium.example',
        icon: 'ri:code-box-line',
        keepAlive: false,
        isHide: true
      }
    }
  ]
}
