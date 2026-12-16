// src/renderer/lib/platform.ts
// 移动端判定：UA 优先（Android/iOS WebView），窗口宽度兜底。
// 桌面窗口 minWidth=900，永远不会被宽度条件误判为移动端。

import { useEffect, useState } from 'react'

/** 纯函数，便于单测：UA 命中移动端 或 视口宽度 ≤ 768 判为移动端。 */
export function detectMobile(userAgent: string, width: number): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) || width <= 768
}

export function isMobile(): boolean {
  if (typeof navigator === 'undefined') return false
  const width = typeof window === 'undefined' ? 1200 : window.innerWidth
  return detectMobile(navigator.userAgent, width)
}

/** React 侧入口：随窗口缩放实时更新（桌面拖窄窗口也能切到移动布局）。 */
export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(() => isMobile())
  useEffect(() => {
    const onResize = (): void => setMobile(isMobile())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return mobile
}
