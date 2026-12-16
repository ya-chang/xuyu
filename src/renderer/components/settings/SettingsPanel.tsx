// src/renderer/components/settings/SettingsPanel.tsx
// 最小移植版设置面板：主题 / 字体大小 / 聊天背景 / 关于。
// 插件、备份、数据导入导出、通知、禁词、音乐音源入口已隐藏（对应主进程通道不注册）。

import { useState, useEffect, useRef } from 'react'
import { useChatSessionStore } from '../../stores/chatSessionStore'
import { useChatBgStore } from '../../stores/chatBgStore'
import { usePluginStore } from '../../stores/pluginStore'
import { useUIStore, type TypingPace } from '../../stores/uiStore'
import { APP_VERSION, applyProviderOverrides } from '@shared/constants'
import { fileToCompressedDataUrl } from '../../lib/image'
import { setManualLocation, getManualLocation } from '../../lib/location'
import { DEFAULT_TTS_SETTINGS, normalizeTtsSettings, type TtsSettings } from '../../lib/tts'
import { CloseIcon, PlusIcon } from '../icons/Icons'
import './SettingsPanel.css'

interface SettingsPanelProps {
  onClose: () => void
}

interface LoadedSettings {
  theme?: string
  fontSize?: number
  providerListUrl?: string
  showThinking?: boolean
  soundEnabled?: boolean
  typingPace?: TypingPace
  tts?: TtsSettings
}

const BG_PRESETS = [
  { id: 'default', label: '默认', value: 'var(--bg-primary)' },
  { id: 'warm', label: '暖色', value: '#FFF8F0' },
  { id: 'cool', label: '冷色', value: '#F0F8FF' },
  { id: 'green', label: '清新', value: '#F0FFF0' },
  { id: 'pink', label: '粉色', value: '#FFF0F5' },
  { id: 'dark', label: '深色', value: '#1A1A1A' }
]

/**
 * 主题落地：默认主题靠「没有 data-theme」表达，与 App.applySettings 保持同一套规则。
 * 原先这里把 default 也写成 data-theme="default"，与启动逻辑不一致。
 */
/**
 * 主题落地统一走 pluginStore：内置主题与插件主题在同一列表里单选，
 * 单选逻辑在后端 theme_select 里保证（启用 B 自动停用 A）。
 */
export function SettingsPanel({ onClose }: SettingsPanelProps): React.JSX.Element {
  const activeTheme = usePluginStore((s) => s.activeTheme)
  const plugins = usePluginStore((s) => s.plugins)
  const selectTheme = usePluginStore((s) => s.selectTheme)
  const bubble = usePluginStore((s) => s.bubble)
  const saveBubble = usePluginStore((s) => s.saveBubble)
  const clearBubble = usePluginStore((s) => s.clearBubble)
  const [fontSize, setFontSize] = useState(14)
  const [chatBg, setChatBg] = useState('var(--bg-primary)')
  const [bubbleDraft, setBubbleDraft] = useState<{ dataUrl: string; slice: number } | null>(null)
  const [bubbleError, setBubbleError] = useState('')
  const [themeError, setThemeError] = useState('')
  const [providerUrl, setProviderUrl] = useState('')
  const [providerMessage, setProviderMessage] = useState('')
  const [providerBusy, setProviderBusy] = useState(false)
  // 2.1.2 TTS：全局语音设置（聊天服务商自带优先，云端自填后备，无本机语音）
  const [tts, setTts] = useState<TtsSettings>(DEFAULT_TTS_SETTINGS)
  const [ttsVoices, setTtsVoices] = useState<Array<{ name: string; lang: string }>>([])
  // 2.2.12：设置面板展示「本地数据位置」
  const [dataDir, setDataDir] = useState('')
  const currentSession = useChatSessionStore((s) => s.currentSession)
  const chatBgStore = useChatBgStore()
  const showThinking = useUIStore((s) => s.showThinking)
  const setShowThinking = useUIStore((s) => s.setShowThinking)
  const soundEnabled = useUIStore((s) => s.soundEnabled)
  const setSoundEnabled = useUIStore((s) => s.setSoundEnabled)
  const typingPace = useUIStore((s) => s.typingPace)
  const setTypingPace = useUIStore((s) => s.setTypingPace)
  const bgInputRef = useRef<HTMLInputElement>(null)
  const bubbleInputRef = useRef<HTMLInputElement>(null)
  // 字号滑块拖动一次会触发几十次 onChange，每一次都是一次整文件读-改-写 settings.json。
  // 合并成 300ms 内的最后一次写入，拖动时不再反复打盘。
  const saveTimerRef = useRef<number | null>(null)
  const pendingSettingsRef = useRef<LoadedSettings>({})

  const flushSettings = (): void => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const patch = { ...pendingSettingsRef.current }
    pendingSettingsRef.current = {}
    if (Object.keys(patch).length === 0) return
    window.electronAPI?.invoke('settings:update', patch).catch((error) => {
      console.warn('[settings] settings:update failed:', error)
    })
  }

  useEffect(() => () => flushSettings(), [])

  // 2.2.12：读本地数据根目录，展示在「关于」里
  useEffect(() => {
    let cancelled = false
    window.electronAPI
      ?.invoke('data_dir')
      .then((result) => {
        if (!cancelled && typeof result === 'string') setDataDir(result)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    window.electronAPI?.invoke('settings:get').then((result) => {
      if (cancelled) return
      const settings = result as LoadedSettings | null
      if (!settings) return
      const nextFontSize = typeof settings.fontSize === 'number' ? settings.fontSize : 14
      setFontSize(nextFontSize)
      document.documentElement.style.setProperty('--font-size-base', `${nextFontSize}px`)
      if (typeof settings.showThinking === 'boolean') {
        useUIStore.getState().setShowThinking(settings.showThinking)
      }
      if (typeof settings.soundEnabled === 'boolean') {
        useUIStore.getState().setSoundEnabled(settings.soundEnabled)
      }
      if (settings.typingPace === 'standard' || settings.typingPace === 'fast' || settings.typingPace === 'instant') {
        useUIStore.getState().setTypingPace(settings.typingPace)
      }
      if (typeof settings.providerListUrl === 'string') setProviderUrl(settings.providerListUrl)
      setTts(normalizeTtsSettings(settings.tts))
    }).catch((error) => {
      if (cancelled) return
      console.warn('[settings] settings:get failed:', error)
    })

    void window.electronAPI?.invoke('tts:voices').then((result) => {
      if (cancelled) return
      const list = Array.isArray(result)
        ? (result as Array<{ name?: unknown; lang?: unknown }>)
            .filter((item) => typeof item?.name === 'string' && item.name)
            .map((item) => ({ name: String(item.name), lang: typeof item.lang === 'string' ? item.lang : '' }))
        : []
      setTtsVoices(list)
    }).catch(() => {
      // 系统语音列表读不到就退回系统默认音色，不打扰设置面板
    })

    if (currentSession?.id) {
      const sessionId = currentSession.id
      void chatBgStore.loadBg(sessionId).then(() => {
        if (cancelled) return
        setChatBg(useChatBgStore.getState().getBg(sessionId))
      })
      setChatBg(chatBgStore.getBg(sessionId))
    }
    return () => {
      cancelled = true
    }
  }, [currentSession?.id])

  // 修复：Tauri 无边框窗口的 data-tauri-drag-region 在 TitleBar/ContactList 上。
  // overlay/content 未阻断 mousedown/pointerdown 时，滑动事件冒泡到下层 drag-region，
  // 被判为拖动起点 → 面板不滚、整窗移动。只阻断不带 drag-region 的路径。
  const stopDrag = (event: React.MouseEvent | React.PointerEvent): void => {
    const target = event.target as HTMLElement | null
    if (target?.closest?.('[data-tauri-drag-region]')) return
    event.stopPropagation()
  }

  // Esc 关闭：模态面板只靠点遮罩关闭，键鼠用户都会被卡住
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const saveSettings = (updates: LoadedSettings): void => {
    Object.assign(pendingSettingsRef.current, updates)
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null
      flushSettings()
    }, 300)
  }

  const handleThemeChange = (nextTheme: string): void => {
    setThemeError('')
    void selectTheme(nextTheme).catch((error) => {
      setThemeError(error instanceof Error ? error.message : String(error))
    })
  }

  const handleFontSizeChange = (size: number): void => {
    setFontSize(size)
    document.documentElement.style.setProperty('--font-size-base', `${size}px`)
    saveSettings({ fontSize: size })
  }

  const handleShowThinkingChange = (next: boolean): void => {
    setShowThinking(next)
    saveSettings({ showThinking: next })
  }

  const handleSoundEnabledChange = (next: boolean): void => {
    setSoundEnabled(next)
    saveSettings({ soundEnabled: next })
  }

  const handleTypingPaceChange = (next: TypingPace): void => {
    setTypingPace(next)
    saveSettings({ typingPace: next })
  }

  const updateTts = (patch: Partial<TtsSettings>): void => {
    const next = { ...tts, ...patch }
    setTts(next)
    saveSettings({ tts: next })
  }

  const handleChatBgChange = (bg: string): void => {
    setChatBg(bg)
    if (currentSession?.id) chatBgStore.setBg(currentSession.id, bg)
  }

  const handleCustomBgUpload = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      // 背景图压到最长边 1600px：原图和头像一样会写进 kv.json，必须控体积
      handleChatBgChange(await fileToCompressedDataUrl(file, { size: 1600, square: false, quality: 0.82 }))
    } catch (error) {
      console.warn('[settings] custom background failed:', error)
    }
  }

  // 气泡图只认 png/jpg/webp 且 ≤ 2 MB；用 FileReader 保留原图，不压缩（九宫格切片需要原始边角）
  const handleBubbleUpload = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBubbleError('')
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setBubbleError('只支持 PNG / JPG / WebP')
      return
    }
    if (file.size > 2 * 1024 * 1024) {
      setBubbleError('图片超过 2 MB，请先压缩')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = String(reader.result || '')
      if (!dataUrl.startsWith('data:image/')) {
        setBubbleError('读取图片失败，请换一张')
        return
      }
      setBubbleDraft({ dataUrl, slice: bubble.slice || 8 })
    }
    reader.onerror = () => setBubbleError('读取图片失败，请换一张')
    reader.readAsDataURL(file)
  }

  const handleBubbleSave = async (): Promise<void> => {
    if (!bubbleDraft) return
    setBubbleError('')
    try {
      await saveBubble(bubbleDraft.dataUrl, bubbleDraft.slice)
      setBubbleDraft(null)
    } catch (error) {
      setBubbleError(error instanceof Error ? error.message : String(error))
    }
  }

  const handleBubbleClear = async (): Promise<void> => {
    setBubbleError('')
    try {
      await clearBubble()
      setBubbleDraft(null)
    } catch (error) {
      setBubbleError(error instanceof Error ? error.message : String(error))
    }
  }

  const handleProviderUpdate = async (): Promise<void> => {
    const url = providerUrl.trim()
    if (!url) {
      setProviderMessage('请先填写服务商列表地址')
      return
    }
    setProviderBusy(true)
    setProviderMessage('')
    try {
      const overrides = await window.electronAPI?.invoke('provider:update', { url })
      const applied = applyProviderOverrides(overrides as Record<string, unknown>)
      if (!applied) {
        setProviderMessage('列表内容为空，服务商表未变化')
      } else {
        setProviderMessage(`已更新 ${applied} 家服务商，新建角色时即可选择`)
        void window.electronAPI?.invoke('settings:update', { providerListUrl: url }).catch(() => {})
      }
    } catch (error) {
      // 网络/格式错误必须说人话，不能静默
      setProviderMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setProviderBusy(false)
    }
  }

  const themeItems = [
    { id: 'default', label: '絮蓝', color: '#5B6CE8' },
    { id: 'dark', label: '暗色', color: '#1A1A1A' },
    { id: 'pink', label: '粉色', color: '#FF6B9D' },
    ...plugins
      .filter((plugin) => plugin.type === 'theme')
      .map((plugin) => ({
        id: `plugin:${plugin.id}`,
        label: plugin.name,
        color: '#7C5CFF'
      }))
  ]

  const previewSlice = bubbleDraft?.slice ?? bubble.slice
  const previewImage = bubbleDraft?.dataUrl ?? (bubble.exists ? bubble.dataUrl : undefined)

  return (
    <div
      className="settings-overlay"
      data-settings-overlay
      onClick={onClose}
      onMouseDown={stopDrag}
      onPointerDown={stopDrag}
    >
      <div className="settings-panel" onClick={(event) => event.stopPropagation()}>
        <div className="settings-header">
          <h3>设置</h3>
          <button className="settings-close" onClick={onClose} aria-label="关闭设置">
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="settings-content" data-settings-scroll onMouseDown={stopDrag} onPointerDown={stopDrag}>
          <div className="settings-section">
            <h4>主题</h4>
            <div className="settings-theme-list">
              {themeItems.map((item) => (
                <div
                  key={item.id}
                  className={`settings-theme-item ${activeTheme === item.id ? 'settings-theme-item--active' : ''}`}
                  onClick={() => handleThemeChange(item.id)}
                >
                  <div className="settings-theme-color" style={{ background: item.color }} />
                  <span>{item.label}</span>
                </div>
              ))}
            </div>
            {themeError && <p className="settings-hint settings-hint--error" role="alert">{themeError}</p>}
            <p className="settings-hint">主题包为单选：启用一个会停用其他主题</p>
          </div>

          <div className="settings-section">
            <h4>字体大小</h4>
            <div className="settings-font-preview" style={{ fontSize: `${fontSize}px` }}>
              预览文字 Aa 字体大小
            </div>
            <div className="settings-slider-row">
              <span className="settings-slider-label">小</span>
              <input
                type="range"
                min="12"
                max="20"
                value={fontSize}
                onChange={(event) => handleFontSizeChange(Number(event.target.value))}
                className="settings-slider"
              />
              <span className="settings-slider-label">大</span>
              <span className="settings-slider-value">{fontSize}px</span>
            </div>
          </div>

          <div className="settings-section">
            <h4>我的位置</h4>
            <input
              className="settings-tts-input"
              type="text"
              defaultValue={getManualLocation()}
              placeholder="如：杭州 · 中国（想设哪就是哪）"
              onChange={(event) => setManualLocation(event.target.value)}
            />
            <p className="settings-hint">
              用于回答「我在哪里」（需启用「地区识别」插件）。完全本地、不联网、不上传；留空则 AI 说不知道。
            </p>
          </div>

          <div className="settings-section">
            <h4>聊天显示</h4>
            <label className="settings-switch-row">
              <span className="settings-switch-text">
                <span className="settings-switch-label">显示思考过程</span>
                <span className="settings-hint">思考模型的推理过程展示在气泡上方；关闭后不再显示，回复内容不受影响</span>
              </span>
              <input
                type="checkbox"
                className="settings-switch"
                checked={showThinking}
                onChange={(event) => handleShowThinkingChange(event.target.checked)}
                aria-label="显示思考过程"
              />
            </label>
            <label className="settings-switch-row">
              <span className="settings-switch-text">
                <span className="settings-switch-label">消息提示音</span>
                <span className="settings-hint">对方的完整回复到达时播放一声提示音；关闭后不再播放</span>
              </span>
              <input
                type="checkbox"
                className="settings-switch"
                checked={soundEnabled}
                onChange={(event) => handleSoundEnabledChange(event.target.checked)}
                aria-label="消息提示音"
              />
            </label>
            <label className="settings-tts-field">
              <span className="settings-tts-label">打字速度</span>
              <select
                className="settings-tts-select"
                value={typingPace}
                onChange={(event) => handleTypingPaceChange(event.target.value as TypingPace)}
                aria-label="打字速度"
              >
                <option value="fast">快（推荐，保留打字节奏）</option>
                <option value="standard">标准（拟人慢速）</option>
                <option value="instant">即时（整段直接显示）</option>
              </select>
            </label>
            <p className="settings-hint">控制回复逐段显示的节奏；回复的实际生成速度取决于所选模型与网络</p>
          </div>

          <div className="settings-section">
            <h4>语音朗读（TTS）</h4>
            {/* 正式版：TTS 能力状态提示——明确告知是否自动朗读、语音源与模型能力，不让用户蒙在鼓里 */}
            <div className="settings-tts-notice">
              <div className="settings-tts-notice__row">
                <span className="settings-tts-notice__key">播放方式</span>
                <span className="settings-tts-notice__badge settings-tts-notice__badge--off">手动朗读</span>
              </div>
              <div className="settings-tts-notice__row">
                <span>AI 回复不会自动转语音（自动 TTS 已关闭，避免持续消耗服务商额度）；点消息下方 🔊 按钮才合成播放。</span>
              </div>
              <div className="settings-tts-notice__row">
                <span className="settings-tts-notice__key">语音来源</span>
                <span>优先当前服务商自带语音（同 Key 调 /audio/speech），模型/服务商不支持时回退下方云端 TTS。</span>
              </div>
              <div className="settings-tts-notice__row">
                <span className="settings-tts-notice__key">模型能力</span>
                <span>
                  {tts.cloud.baseUrl && tts.cloud.apiKey
                    ? '云端 TTS 已配置：即使当前模型不支持语音合成也能朗读。'
                    : '当前模型若不支持语音合成，且云端 TTS 未配置，将无法朗读——请在下方补全云端 TTS。'}
                </span>
              </div>
            </div>
            <p className="settings-hint">已不再使用本机系统语音；Key 只存本机。</p>
            <label className="settings-tts-field">
              <span className="settings-tts-label">默认音色</span>
              <select
                className="settings-tts-select"
                value={tts.voice}
                onChange={(event) => updateTts({ voice: event.target.value })}
              >
                <option value="">默认（alloy）</option>
                {ttsVoices.map((voice) => (
                  <option key={voice.name} value={voice.name}>
                    {voice.name}
                    {voice.lang ? `（${voice.lang}）` : ''}
                  </option>
                ))}
              </select>
            </label>
            <p className="settings-hint">云端 TTS（后备，OpenAI 兼容 /audio/speech）</p>
            <label className="settings-tts-field">
              <span className="settings-tts-label">接口地址</span>
              <input
                className="settings-tts-input"
                type="text"
                value={tts.cloud.baseUrl}
                onChange={(event) => updateTts({ cloud: { ...tts.cloud, baseUrl: event.target.value } })}
                placeholder="https://.../v1（OpenAI 兼容 /audio/speech）"
                spellCheck={false}
              />
            </label>
            <label className="settings-tts-field">
              <span className="settings-tts-label">API Key</span>
              <input
                className="settings-tts-input"
                type="password"
                value={tts.cloud.apiKey}
                onChange={(event) => updateTts({ cloud: { ...tts.cloud, apiKey: event.target.value } })}
                placeholder="sk-...（只保存在本机）"
                autoComplete="new-password"
                spellCheck={false}
              />
            </label>
            <label className="settings-tts-field">
              <span className="settings-tts-label">模型</span>
              <input
                className="settings-tts-input"
                type="text"
                value={tts.cloud.model}
                onChange={(event) => updateTts({ cloud: { ...tts.cloud, model: event.target.value } })}
                placeholder="如 tts-1"
                spellCheck={false}
              />
            </label>
            <label className="settings-tts-field">
              <span className="settings-tts-label">音色 voice</span>
              <input
                className="settings-tts-input"
                type="text"
                value={tts.cloud.voice}
                onChange={(event) => updateTts({ cloud: { ...tts.cloud, voice: event.target.value } })}
                placeholder="如 alloy"
                spellCheck={false}
              />
            </label>
            <div className="settings-tts-field">
              <span className="settings-tts-label">语速</span>
              <input
                type="range"
                min="-10"
                max="10"
                value={tts.rate}
                onChange={(event) => updateTts({ rate: Number(event.target.value) })}
                className="settings-slider"
              />
              <span className="settings-slider-value">{tts.rate}</span>
            </div>
            <div className="settings-tts-field">
              <span className="settings-tts-label">朗读方式</span>
              <span className="settings-hint">仅手动朗读：点消息下方的喇叭按钮才会合成语音（自动朗读会持续消耗服务商额度，已移除）</span>
            </div>
          </div>

          <div className="settings-section">
            <h4>聊天背景</h4>
            {currentSession && (
              <p className="settings-hint">当前角色：{currentSession.name}（背景独立设置）</p>
            )}
            <div className="settings-bg-list">
              {BG_PRESETS.map((bg) => (
                <div
                  key={bg.id}
                  className={`settings-bg-item ${chatBg === bg.value ? 'settings-bg-item--active' : ''}`}
                  onClick={() => handleChatBgChange(bg.value)}
                >
                  <div className="settings-bg-preview" style={{ background: bg.value }} />
                  <span>{bg.label}</span>
                </div>
              ))}
              <div className="settings-bg-item" onClick={() => bgInputRef.current?.click()}>
                <div className="settings-bg-preview settings-bg-preview--custom"><PlusIcon size={16} /></div>
                <span>自定义</span>
              </div>
            </div>
            <input
              ref={bgInputRef}
              type="file"
              accept="image/*"
              onChange={handleCustomBgUpload}
              style={{ display: 'none' }}
            />
          </div>

          <div className="settings-section">
            <h4>聊天气泡</h4>
            <p className="settings-hint">上传一张九宫格 PNG，左右气泡都换成它；不传时跟随主题</p>
            <div className="settings-bubble-row">
              <div className="settings-bubble-preview">
                {previewImage ? (
                  <div
                    className="settings-bubble-preview__img"
                    style={{
                      borderImageSource: `url("${previewImage}")`,
                      borderImageSlice: `${previewSlice} fill`,
                      borderImageWidth: '18px',
                      borderImageRepeat: 'stretch'
                    }}
                  >
                    示例消息
                  </div>
                ) : (
                  <div className="settings-bubble-preview__solid">示例消息</div>
                )}
              </div>
              <div className="settings-bubble-controls">
                <button className="settings-btn" onClick={() => bubbleInputRef.current?.click()}>
                  选择图片
                </button>
                {bubble.exists && !bubbleDraft && (
                  <button className="settings-btn settings-btn--ghost" onClick={() => void handleBubbleClear()}>
                    改用主题自带
                  </button>
                )}
              </div>
            </div>
            <div className="settings-slider-row">
              <span className="settings-slider-label">切片</span>
              <input
                type="range"
                min="1"
                max="64"
                value={previewSlice}
                disabled={!previewImage}
                onChange={(event) => {
                  const next = Number(event.target.value)
                  if (bubbleDraft) setBubbleDraft({ ...bubbleDraft, slice: next })
                  else if (bubble.exists && bubble.dataUrl) setBubbleDraft({ dataUrl: bubble.dataUrl, slice: next })
                }}
                className="settings-slider"
              />
              <span className="settings-slider-value">{previewSlice}px</span>
            </div>
            {bubbleDraft && (
              <div className="settings-bubble-actions">
                <button className="settings-btn" onClick={() => void handleBubbleSave()}>保存气泡图</button>
                <button className="settings-btn settings-btn--ghost" onClick={() => setBubbleDraft(null)}>取消</button>
              </div>
            )}
            <input
              ref={bubbleInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleBubbleUpload}
              style={{ display: 'none' }}
            />
            {bubbleError && <p className="settings-hint settings-hint--error" role="alert">{bubbleError}</p>}
          </div>

          <div className="settings-section">
            <h4>服务商列表</h4>
            <p className="settings-hint">从一个 JSON 地址更新可选的服务商；只合并到本机，不做任何上传</p>
            <div className="settings-provider-row">
              <input
                className="settings-source-input"
                type="text"
                value={providerUrl}
                onChange={(event) => setProviderUrl(event.target.value)}
                placeholder="https://.../providers.json"
                spellCheck={false}
              />
              <button className="settings-btn" onClick={() => void handleProviderUpdate()} disabled={providerBusy}>
                {providerBusy ? '更新中…' : '更新服务商列表'}
              </button>
            </div>
            {providerMessage && (
              <p className={`settings-hint ${providerMessage.includes('已更新') ? '' : 'settings-hint--error'}`} role="status">
                {providerMessage}
              </p>
            )}
          </div>

          <div className="settings-section settings-about">
            <h4>关于 絮语 Xuyu</h4>
            <div className="settings-about__info">
              <div className="settings-about__item">
                <span className="settings-about__label">版本</span>
                <span className="settings-about__value">{APP_VERSION}</span>
              </div>
              <div className="settings-about__item">
                <span className="settings-about__label">数据存储</span>
                <span className="settings-about__value">仅本机，聊天记录不上传云端</span>
              </div>
              <div className="settings-about__item">
                <span className="settings-about__label">本地数据位置</span>
                <span className="settings-about__value settings-about__path">
                  {dataDir || '读取中…'}
                  {dataDir && (
                    <button
                      type="button"
                      className="settings-about__copy"
                      onClick={() => {
                        void navigator.clipboard?.writeText(dataDir)
                      }}
                    >
                      复制
                    </button>
                  )}
                </span>
              </div>
              <div className="settings-about__item">
                <span className="settings-about__label">项目地址</span>
                <span className="settings-about__value">github.com/ya-chang/xuyu</span>
              </div>
            </div>
            <p className="settings-about__desc">对话由你配置的模型服务直接生成，消息只在本机保存。</p>
          </div>
        </div>
      </div>
    </div>
  )
}
