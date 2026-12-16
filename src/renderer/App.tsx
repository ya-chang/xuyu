// src/renderer/App.tsx
// 根组件 — 启动时恢复主题/字号、用户资料、角色列表、上次会话

import { useEffect, useState } from 'react'
import { AppLayout } from './components/layout/AppLayout'
import { UpdateDialog } from './components/update/UpdateDialog'
import { ConfirmHost } from './components/ui/ConfirmHost'
import { CloseDialogHost } from './components/ui/CloseDialogHost'
import { NoticeBoard } from './components/notification/NoticeBoard'
import { preloadNotifySound } from './lib/notify'
import { scheduleStartupUpdateCheck, type UpdateCheckResult } from './services/updater'
import { useUserStore } from './stores/userStore'
import { useChatStore } from './stores/chatStore'
import { useChatListStore } from './stores/chatListStore'
import { useChatSessionStore } from './stores/chatSessionStore'
import { useUIStore } from './stores/uiStore'
import { loadCharactersAndSessions, type CharacterRecord } from './services/character'
import { kvGet, kvSet } from './ipc/storage'
import { usePluginStore } from './stores/pluginStore'
import { applyProviderOverrides } from '@shared/constants'

interface AppSettings {
  theme?: string
  fontSize?: number
  showThinking?: boolean
}

/** 用户点过「跳过此版本」后记录的版本号，同版本不再重复弹窗 */
const SKIPPED_VERSION_KEY = 'skipped-update-version'

/** 启动时应用设置：设置面板写的是 settings.json，不是 kv。 */
async function applySettings(): Promise<void> {
  try {
    const settings = (await window.electronAPI?.invoke('settings:get')) as AppSettings | null
    const fontSize = settings?.fontSize
    document.documentElement.style.setProperty(
      '--font-size-base',
      `${typeof fontSize === 'number' ? fontSize : 14}px`
    )
    if (typeof settings?.showThinking === 'boolean') {
      useUIStore.getState().setShowThinking(settings.showThinking)
    }
  } catch (error) {
    console.warn('[app] settings:get failed:', error)
  }
}

/** 读取本地服务商覆盖表；失败只降级为内置 20 家，不阻塞启动。 */
async function loadProviderOverrides(): Promise<void> {
  try {
    const overrides = await window.electronAPI?.invoke('provider:overrides')
    if (overrides && typeof overrides === 'object') {
      applyProviderOverrides(overrides as Record<string, unknown>)
    }
  } catch (error) {
    console.warn('[app] provider:overrides failed:', error)
  }
}

/** 恢复上次打开的会话；找不到或角色已删除时退回第一个角色。 */
async function restoreSession(characters: CharacterRecord[]): Promise<void> {
  if (!characters.length) return
  const saved = await kvGet<{ id?: string }>('wechat-ai-active-session')
  const target =
    characters.find((character) => character.id === saved?.id) || characters[characters.length - 1]
  const session = {
    id: target.id,
    name: target.name,
    avatar: target.avatar || '🌸',
    online: true
  }
  useChatSessionStore.setState({ currentSession: session })
  useChatStore.getState().setCurrentCharacter(target.id)
  const switching = window.electronAPI?.invoke('character:switch', { id: target.id })
  if (switching) {
    void switching.catch((error) => console.warn('[app] character:switch failed:', error))
  }
}

function App(): React.JSX.Element {
  const loadAll = useUserStore((s) => s.loadAll)
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null)

  useEffect(() => {
    // 审计修复：原先发现新版本就弹，用户点了「稍后再说」下次启动还会弹同一个版本。
    // 现在记住被跳过的版本号，只有更新的版本才再打扰。
    return scheduleStartupUpdateCheck(5000, (info) => {
      if (!info) return
      void kvGet<string>(SKIPPED_VERSION_KEY)
        .then((skipped) => {
          if (skipped === info.version) return
          setUpdateInfo(info)
        })
        .catch(() => setUpdateInfo(info))
    })
  }, [])

  const handleSkipVersion = (version: string): void => {
    setUpdateInfo(null)
    void kvSet(SKIPPED_VERSION_KEY, version)
  }

  useEffect(() => {
    // 2.1.1：预热提示音单例，消除首条回复到达时的解码延迟
    preloadNotifySound()
    let cancelled = false

    const bootstrap = async (): Promise<void> => {
      await applySettings()
      // 审计修复：原先只 loadAvatar()，用户名重启后恒为空，AI 不会称呼用户
      loadAll()
      // 插件列表要先于角色会话加载：提示词包解析依赖插件内容
      await Promise.all([loadProviderOverrides(), usePluginStore.getState().bootstrap()])
      const characters = await loadCharactersAndSessions()
      if (cancelled) return
      await restoreSession(characters)
    }

    void bootstrap()
    return () => {
      cancelled = true
    }
  }, [loadAll])

  // 关窗前的落盘由 chatStore 的 beforeunload 统一处理（pendingSaves 覆盖所有角色）

  return (
    <>
      <AppLayout />
      <UpdateDialog
        info={updateInfo}
        onDismiss={() => setUpdateInfo(null)}
        onSkip={handleSkipVersion}
      />
      <ConfirmHost />
      <CloseDialogHost />
      <NoticeBoard />
    </>
  )
}

export default App
