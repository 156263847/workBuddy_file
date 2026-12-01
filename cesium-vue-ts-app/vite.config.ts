import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import cesium from 'vite-plugin-cesium'
import { fileURLToPath, URL } from 'node:url'

// vite-plugin-cesium 负责拷贝 Workers / Assets / Widgets，并注入 CESIUM_BASE_URL。
// 不配置它的话，运行时会去公网 CDN 找资源，内网部署必然失败。
export default defineConfig({
  plugins: [vue(), cesium()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  server: {
    port: 5174,
    host: true
  },
  build: {
    chunkSizeWarningLimit: 4000
  }
})
