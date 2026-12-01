/**
 * 路由
 * ------------------------------------------------------------------
 * /            示例门户（默认）
 * /examples/:slug  统一承载页，slug 对应注册表与 views/ 组件
 * /scene       原有完整场景（MapView + HUD，未改动）
 */

import { createRouter, createWebHashHistory } from 'vue-router'
import ExampleGallery from '@/examples/components/ExampleGallery.vue'
import ExampleHost from '@/examples/components/ExampleHost.vue'
import FullScene from '@/examples/components/FullScene.vue'

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/gallery' },
    { path: '/gallery', name: 'gallery', component: ExampleGallery },
    { path: '/examples/:slug', name: 'example', component: ExampleHost, props: true },
    { path: '/scene', name: 'scene', component: FullScene },
    { path: '/:pathMatch(.*)*', redirect: '/gallery' }
  ]
})
