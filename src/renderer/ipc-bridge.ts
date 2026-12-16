// src/renderer/ipc-bridge.ts
// Tauri 桥接层：与 Electron window.electronAPI 完全同签名，组件/store/service 零改动。
// 通道映射：':' 与 '-' 均替换为 '_'；事件通道保留原名（Rust emit 使用原始通道名）。

import { invoke as tauriInvoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useCloseDialogStore } from './stores/closeDialogStore'

type Callback = (...args: unknown[]) => void

interface ListenerEntry {
  callback: Callback
  unlisten?: UnlistenFn
  disposed: boolean
}

// 每个通道的实参名，必须与 Rust #[tauri::command] 的形参名一致。
const ARG_NAMES: Record<string, string[]> = {
  'chat:send': ['params'],
  'chat:history': ['params'],
  'chat:export': ['params'],
  'character:list': [],
  'character:active': [],
  'character:create': ['params'],
  'character:switch': ['params'],
  'character:update': ['params'],
  'character:delete': ['params'],
  // 1.4.0 角色分享包
  'character:share-export': ['params'],
  'character:share-import': [],
  'settings:get': [],
  'settings:update': ['updates'],
  'user:loadProfile': [],
  'user:saveProfile': ['params'],
  'avatar:load': ['params'],
  'avatar:save': ['params'],
  'kv:get': ['key'],
  'kv:set': ['key', 'value'],
  'emoji:get-config': ['id'],
  'emoji:update-config': ['id', 'config'],
  'sticker:list': [],
  'sticker:add': ['params'],
  'sticker:update': ['params'],
  'sticker:delete': ['params'],
  'sticker:search': ['params'],
  'sticker:settings': ['params'],
  'sticker:touch': ['params'],
  // 1.5.1 红包/转账虚拟账本（仅供娱乐）
  'redpacket:ledger': [],
  'redpacket:record': ['params'],
  'redpacket:adjust': ['params'],
  // 1.6.0 朋友圈（一期）：时间线 / 手动发布 / 删除
  'moments:list': [],
  'moments:publish': ['params'],
  'moments:delete': ['params'],
  'notification:settings-updated': ['settings'],
  // 2.0：TTS 语音（朗读 / 停止 / 系统语音列表）
  'tts:voices': [],
  'tts:speak': ['params'],
  'tts:stop': [],
  'notification:clicked': ['payload'],
  'notification:hidden': ['payload'],
  'notification:hide': [],
  'notification:show': [],
  'test-notification': ['params'],
  'show-notification': ['params'],
  // 1.1.0 插件系统 / 主题 / 气泡 / 服务商
  'plugin:list': [],
  'plugin:theme': ['params'],
  'theme:select': ['params'],
  'plugin:install-data': ['params'],
  'plugin:install-url': ['params'],
  'plugin:install-dialog': [],
  'plugin:uninstall': ['params'],
  'plugin:set-enabled': ['params'],
  'plugin:create-local': ['params'],
  'plugin:update-local': ['params'],
  'plugin:fork': ['params'],
  'plugin:export': ['params'],
  'plugin:registry': ['params'],
  'notice:list': ['params'],
  'bubble:save': ['params'],
  'bubble:clear': [],
  'bubble:info': [],
  'provider:update': ['params'],
  'provider:models': ['params'],
  'provider:probe': ['params'],
  'provider:overrides': [],
  ping: []
}

// 这三个通道的 Electron 返回体为 { success, data/path }；Rust command 保持纯净返回，
// 由桥接层负责包壳，前端调用点一行不改。
const WRAPPED_CHANNELS = new Set(['chat:send', 'chat:history', 'chat:export'])

// user:loadProfile / user:saveProfile 的 Rust command 为完整 snake_case。
const COMMAND_OVERRIDES: Record<string, string> = {
  'user:loadProfile': 'user_load_profile',
  'user:saveProfile': 'user_save_profile'
}

const toCommand = (channel: string): string =>
  COMMAND_OVERRIDES[channel] ?? channel.replace(/[:-]/g, '_')

const buildArgs = (channel: string, args: unknown[]): Record<string, unknown> => {
  const names = ARG_NAMES[channel] ?? args.map((_, index) => `arg${index + 1}`)
  // Tauri 按「形参名」从 payload 顶层取参数：Rust 的 `params: Value` 必须收到
  // { params: <调用方对象> }。直接把对象摊平会报 missing required key params。
  const payload: Record<string, unknown> = {}
  names.forEach((name, index) => {
    payload[name] = args[index]
  })
  return payload
}

const wrapResult = (channel: string, result: unknown): unknown => {
  if (!WRAPPED_CHANNELS.has(channel)) return result
  if (result !== null && typeof result === 'object' && 'success' in (result as Record<string, unknown>)) {
    return result
  }
  if (channel === 'chat:export') return { success: true, path: result }
  return { success: true, data: result }
}

const failure = (channel: string, error: unknown): unknown => {
  const message = error instanceof Error ? error.message : String(error)
  if (WRAPPED_CHANNELS.has(channel)) return { success: false, error: message }
  throw error
}

// 事件监听表：on 返回 Promise 是异步的，off 可能在 unlisten 注册前调用，
// 因此用 disposed 标记保证先 off 后 on 也能正确释放。
const listeners = new Map<string, ListenerEntry[]>()

const electronAPI: ElectronAPI = {
  invoke: async (channel: string, ...args: unknown[]): Promise<unknown> => {
    try {
      const result = await tauriInvoke(toCommand(channel), buildArgs(channel, args))
      return wrapResult(channel, result)
    } catch (error) {
      return failure(channel, error)
    }
  },

  send: (channel: string, ...args: unknown[]): void => {
    void tauriInvoke(toCommand(channel), buildArgs(channel, args)).catch(() => {
      // send 语义为 fire-and-forget，与 Electron ipcRenderer.send 一致
    })
  },

  on: (channel: string, callback: Callback): void => {
    const entry: ListenerEntry = { callback, disposed: false }
    const bucket = listeners.get(channel) ?? []
    bucket.push(entry)
    listeners.set(channel, bucket)
    void listen(channel, (event) => {
      if (!entry.disposed) callback(event.payload)
    }).then((unlisten) => {
      if (entry.disposed) void unlisten()
      else entry.unlisten = unlisten
    }).catch(() => {
      // 事件尚未注册时静默忽略，保持与 Electron 一致
    })
  },

  off: (channel: string, callback: Callback): void => {
    const bucket = listeners.get(channel) ?? []
    const kept: ListenerEntry[] = []
    for (const entry of bucket) {
      if (entry.callback === callback) {
        entry.disposed = true
        if (entry.unlisten) void entry.unlisten()
      } else {
        kept.push(entry)
      }
    }
    if (kept.length > 0) listeners.set(channel, kept)
    else listeners.delete(channel)
  },

  // 窗口控制：能力层缺 core:window:allow-* 时会在这里抛错。
  // 旧版用空 catch 吞掉，表现为「按钮点了没反应且无任何日志」，改为显式告警。
  minimize: (): void => {
    void getCurrentWindow().minimize().catch((error) => {
      console.warn('[ipc-bridge] minimize 失败：', error)
    })
  },

  maximize: (): void => {
    void getCurrentWindow().toggleMaximize().catch((error) => {
      console.warn('[ipc-bridge] maximize 失败：', error)
    })
  },

  // 2.1.1 关闭选项弹窗：点关闭不再直接退出，先弹「取消/最小化到后台/关闭应用程序」。
  // 「关闭应用程序」调 setCloseGuard(null) + closeWindowDirectly() 绕过拦截真关闭。
  close: (): void => {
    if (closeGuard) {
      closeGuard()
      return
    }
    closeWindowDirectly()
  }
}

// ---------- 2.1.1 关闭拦截器：close() 的三选一弹窗语义 ----------

type CloseGuard = (() => void) | null

const defaultCloseGuard = (): void => {
  useCloseDialogStore.getState().openDialog()
}

let closeGuard: CloseGuard = defaultCloseGuard

/** 覆盖 close() 的拦截行为；传 null 表示放行（下次 close 直接真关窗）。 */
export function setCloseGuard(guard: CloseGuard): void {
  closeGuard = guard
}

/** 最小化到后台：隐藏主窗口（不销毁），应用继续存活，托盘图标可唤回。 */
export function hideWindow(): void {
  void getCurrentWindow()
    .hide()
    .catch((error) => {
      console.warn('[ipc-bridge] hideWindow 失败：', error)
    })
}

/** 真关闭窗口（忽略拦截器），触发 beforeunload 落盘后应用退出。 */
export function closeWindowDirectly(): void {
  void getCurrentWindow()
    .close()
    .catch((error) => {
      console.warn('[ipc-bridge] closeWindowDirectly 失败：', error)
    })
}

window.electronAPI = electronAPI

export { electronAPI }
