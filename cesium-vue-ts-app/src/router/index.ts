/**
 * 路由
 * ------------------------------------------------------------------
 * /            示例中心（平台自建 + SDK 迁移，统一分类浏览）
 * /examples/:slug  统一承载页，按注册表加载示例
 * /ops         运维视图（版本矩阵 / 健康检查 / 访问热度）
 * /scene       原有完整场景（MapView + HUD，未改动）
 */

import { createRouter, createWebHashHistory } from 'vue-router'
import ExampleGallery from '@/examples/components/ExampleGallery.vue'
import ExampleHost from '@/examples/components/ExampleHost.vue'
import OpsDashboard from '@/examples/components/OpsDashboard.vue'
import FullScene from '@/examples/components/FullScene.vue'

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/gallery' },
    { path: '/gallery', name: 'gallery', component: ExampleGallery },
    { path: '/examples/:slug', name: 'example', component: ExampleHost, props: true },
    { path: '/ops', name: 'ops', component: OpsDashboard },
    { path: '/scene', name: 'scene', component: FullScene },
    { path: '/:pathMatch(.*)*', redirect: '/gallery' }
  ]
})
