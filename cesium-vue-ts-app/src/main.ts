/**
 * 应用入口
 * ------------------------------------------------------------------
 * Pinia 必须在 mount 之前安装，否则组件 setup 里拿不到 store。
 */

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import './styles/global.css'

createApp(App).use(createPinia()).use(router).mount('#app')
