// src/renderer/main.tsx
// 渲染进程入口

import './ipc-bridge'
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { bootstrapThemeFromCache } from './lib/pluginTheme'
import './styles/global.css'
import './styles/motion.css'

// 首屏预应用：在 React 渲染前同步套用上次主题的缓存值，避免默认主题闪一下再变。
bootstrapThemeFromCache()

// 修复：长按消息会弹出 WebView2 自带的「返回/刷新/另存为/打印」网页右键菜单，盖住应用的
// 「引用 / 删除」菜单。在文档层拦截 contextmenu（输入框等可编辑区域除外），彻底关掉
// WebView2 的默认网页菜单，让长按只出现应用自己的液态菜单。
document.addEventListener(
  'contextmenu',
  (event) => {
    const target = event.target as HTMLElement | null
    const editable =
      !!target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    if (!editable) event.preventDefault()
  },
  true
)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
)
