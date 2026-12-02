import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import cesium from 'vite-plugin-cesium'
import { fileURLToPath, URL } from 'node:url'

// vite-plugin-cesium 负责拷贝 Workers / Assets / Widgets，并注入 CESIUM_BASE_URL。
// 不配置它的话，运行时会去公网 CDN 找资源，内网部署必然失败。
export default defineConfig({
  plugins: [vue(), cesium()],
  resolve: {
    alias: [
      // 源码直连 wmcs-cesium SDK：避免内网私服与 dist 构建产物依赖
      { find: '@wmcs/cesium/node', replacement: fileURLToPath(new URL('./src/sdk/cesium/node.ts', import.meta.url)) },
      { find: '@wmcs/cesium', replacement: fileURLToPath(new URL('./src/sdk/cesium/index.ts', import.meta.url)) },
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) }
    ]
  },
  server: {
    port: 5174,
    host: true
  },
  build: {
    chunkSizeWarningLimit: 4000
  }
})
