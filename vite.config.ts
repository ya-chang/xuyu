import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import { readFileSync } from 'fs'

const root = resolve(__dirname)
// 单一真源：前端显示版本从 package.json 注入，避免 APP_VERSION 硬编码漂移
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { version: string }

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version)
  },
  root: resolve(root, 'src/renderer'),
  base: './',
  build: {
    // Tauri frontendDist 指向此处产物路径，与 tauri.conf.json 的 build.frontendDist 保持一致
    outDir: resolve(root, 'out/renderer'),
    emptyOutDir: true,
    rollupOptions: {
      // 多页面入口：主应用 + 通知弹窗（无边框透明窗，独立 HTML）
      input: {
        main: resolve(root, 'src/renderer/index.html'),
        notification: resolve(root, 'src/renderer/notification.html')
      }
    }
  },
  resolve: {
    alias: {
      '@shared': resolve(root, 'src/shared'),
      '@': resolve(root, 'src/renderer')
    }
  },
  server: {
    port: 5173
  }
})
