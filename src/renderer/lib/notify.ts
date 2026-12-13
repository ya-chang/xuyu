// src/renderer/lib/notify.ts
// 消息通知提示音（2026-12-12）：对方回复开始到达时播放一次。
// 音频文件 src/renderer/assets/notify.mp3（用户提供），本地打包资源、不走网络。
// 设置里「消息提示音」开关持久化在 settings.json（uiStore.soundEnabled 为运行时投影）。

import { useUIStore } from '../stores/uiStore'

let audio: HTMLAudioElement | null = null

function ensureAudio(): HTMLAudioElement | null {
  try {
    if (!audio) {
      // new URL(..., import.meta.url) 由 Vite 打包为最终资源 URL
      audio = new Audio(new URL('../assets/notify.mp3', import.meta.url).href)
      audio.volume = 0.6
      // 2.1.1：预加载，首次播放不再等音频拉取（通知延迟的来源之一）
      audio.preload = 'auto'
      // 测试桩等环境可能没有 load()，防御式调用
      if (typeof audio.load === 'function') audio.load()
    }
    return audio
  } catch {
    // 无音频设备时返回 null，播放侧静默跳过
    return null
  }
}

/** 启动时预热提示音，避免首次回复到达时才加载音频导致提示音滞后 */
export function preloadNotifySound(): void {
  ensureAudio()
}

/** 播放消息通知音；开关关闭或环境不支持（测试/无声）时静默跳过 */
export function playNotifySound(): void {
  if (!useUIStore.getState().soundEnabled) return
  try {
    const el = ensureAudio()
    if (!el) return
    el.currentTime = 0
    // jsdom 的 play() 可能返回 undefined；Promise.resolve 兜底
    void Promise.resolve(el.play()).catch(() => {})
  } catch {
    // 无音频设备/被浏览器策略拦截时不影响聊天
  }
}

/** 测试用：重置单例 */
export function resetNotifySound(): void {
  audio = null
}
