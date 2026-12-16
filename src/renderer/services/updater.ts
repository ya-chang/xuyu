// src/renderer/services/updater.ts
// Tauri updater 封装：检查-only 与 用户确认后下载安装两条路径分开。
// 更新端点在 src-tauri/tauri.conf.json 的 plugins.updater.endpoints 中配置。

import { check, type Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'

export interface UpdateCheckResult {
  version: string
  notes?: string
  installed: boolean
}

interface CheckOptions {
  /** 默认 false：只报告可用版本，不下载安装。确认弹窗里显式传 true */
  install?: boolean
  /** true = 吞掉网络/端点错误，用于启动时的后台检查 */
  silent?: boolean
  /** 检查超时，毫秒 */
  timeout?: number
  /** 下载进度回调：安装 6~7 MB 的包通常要几秒，没有进度用户会以为卡死 */
  onProgress?: (progress: { downloaded: number; total: number | null }) => void
}

let checking = false

/**
 * 检查更新。返回 null 表示无更新、已有检查在进行或检查失败。
 * install=false 时绝不下载安装；install=true 时下载安装并重启。
 */
export async function checkForUpdates(options: CheckOptions = {}): Promise<UpdateCheckResult | null> {
  if (checking) return null
  checking = true

  let update: Update | null = null
  try {
    update = await check({ timeout: options.timeout ?? 8000 })
    if (!update) return null

    const version = update.version
    const notes = update.body

    if (options.install !== true) {
      await update.close()
      update = null
      return { version, notes, installed: false }
    }

    let downloaded = 0
    let total: number | null = null
    await update.downloadAndInstall(
      (event) => {
        if (event.event === 'Started') {
          total = event.data.contentLength ?? null
          downloaded = 0
          options.onProgress?.({ downloaded, total })
        } else if (event.event === 'Progress') {
          downloaded += event.data.chunkLength
          options.onProgress?.({ downloaded, total })
        }
      },
      { restartAfterInstall: false }
    )

    await relaunch()
    return { version, notes, installed: true }
  } catch (error) {
    if (!options.silent) console.warn('[updater] check/install failed:', error)
    return null
  } finally {
    if (update) await update.close().catch(() => undefined)
    checking = false
  }
}

/**
 * 生产包启动后延迟做一次「只检查、不安装」的静默检查，把结果交给调用方决定。
 * 返回清理函数，供 React effect 卸载时清除定时器。
 */
const LAST_CHECK_KEY = 'xuyu.lastUpdateCheck'
// P2 更新节流：两次启动检查至少间隔这么久，避免频繁弹「发现新版本」打扰用户。
// 发版节奏改周更后，12 小时已足够及时；手动「检查更新」不受此限制。
const CHECK_THROTTLE_MS = 12 * 60 * 60 * 1000

export function scheduleStartupUpdateCheck(
  delayMs: number,
  onResult: (result: UpdateCheckResult | null) => void
): () => void {
  if (!import.meta.env.PROD) return () => {}
  const timer = window.setTimeout(() => {
    const last = Number(localStorage.getItem(LAST_CHECK_KEY) || 0)
    if (Number.isFinite(last) && Date.now() - last < CHECK_THROTTLE_MS) {
      onResult(null) // 节流窗口内静默跳过，不弹更新提示
      return
    }
    localStorage.setItem(LAST_CHECK_KEY, String(Date.now()))
    void checkForUpdates({ install: false, silent: true }).then(onResult)
  }, delayMs)
  return () => window.clearTimeout(timer)
}

/** 仅测试用：读取节流常量与最近检查时间键名。 */
export const __updaterThrottle = { LAST_CHECK_KEY, CHECK_THROTTLE_MS }
