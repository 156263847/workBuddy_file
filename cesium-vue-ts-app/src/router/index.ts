/**
 * 路由
 * ------------------------------------------------------------------
 * /            示例门户（默认）
 * /examples/:slug  统一承载页，slug 对应注册表与 views/ 组件
 * /references  wmcs-com 示例源码库（67 个存档，只读展示）
 * /graph       能力图谱（平台能力 ↔ 存档示例）
 * /ops         运维视图（版本矩阵 / 健康检查 / 访问热度）
 * /scene       原有完整场景（MapView + HUD，未改动）
 */

import { createRouter, createWebHashHistory } from 'vue-router'
import ExampleGallery from '@/examples/components/ExampleGallery.vue'
import ExampleHost from '@/examples/components/ExampleHost.vue'
import ReferenceLibrary from '@/examples/components/ReferenceLibrary.vue'
import CapabilityGraph from '@/examples/components/CapabilityGraph.vue'
import OpsDashboard from '@/examples/components/OpsDashboard.vue'
import FullScene from '@/examples/components/FullScene.vue'

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/gallery' },
    { path: '/gallery', name: 'gallery', component: ExampleGallery },
    { path: '/examples/:slug', name: 'example', component: ExampleHost, props: true },
    { path: '/references', name: 'references', component: ReferenceLibrary },
    { path: '/graph', name: 'graph', component: CapabilityGraph },
    { path: '/ops', name: 'ops', component: OpsDashboard },
    { path: '/scene', name: 'scene', component: FullScene },
    { path: '/:pathMatch(.*)*', redirect: '/gallery' }
  ]
})
