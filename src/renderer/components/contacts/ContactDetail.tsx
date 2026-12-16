// src/renderer/components/contacts/ContactDetail.tsx
// 联系人详情 — 显示在中间区域，支持修改头像、名字、模型服务与 API Key

import { useState, useEffect, useRef, memo } from 'react'
import { PROVIDERS, isCustomProvider } from '@shared/constants'
import { useContactStore } from '../../stores/contactStore'
import { useChatListStore } from '../../stores/chatListStore'
import { useChatSessionStore } from '../../stores/chatSessionStore'
import { usePluginStore, promptPlugins, type PluginInfo } from '../../stores/pluginStore'
import { confirmAction } from '../../stores/confirmStore'
import { invalidateCharacterConfigCache } from '../../hooks/useChat'
import { kvSetSync } from '../../ipc/storage'
import { fileToCompressedDataUrl } from '../../lib/image'
import { useUIStore } from '../../stores/uiStore'
import { TtsConfigFields } from '../characters/TtsConfigFields'
import { ModelPicker } from '../ui/ModelPicker'
import { MinimizeIcon, MaximizeIcon, CloseIcon, ArrowLeftIcon, ChevronDownIcon } from '../icons/Icons'
import './ContactList.css'

interface CharacterDetailData {
  id?: string
  name?: string
  avatar?: string
  persona?: string
  traits?: string[] | string
  catchphrase?: string
  provider?: string
  model?: string
  apiKey?: string
  baseUrl?: string
  promptPacks?: string[]
  [key: string]: unknown
}

interface Draft {
  name: string
  provider: string
  model: string
  apiKey: string
  baseUrl: string
  traits: string
  catchphrase: string
  persona: string
  /** 2.0：每角色音色 / 语速（存角色 config，覆盖全局默认） */
  ttsVoice: string
  ttsVoiceName: string
  ttsRate: number | null
}

const EMPTY_DRAFT: Draft = {
  name: '',
  provider: 'deepseek',
  model: '',
  apiKey: '',
  baseUrl: '',
  traits: '',
  catchphrase: '',
  persona: '',
  ttsVoice: '',
  ttsVoiceName: '',
  ttsRate: null
}

function parseTraits(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
  }
  if (typeof raw === 'string') {
    return raw.split(/[,，]/).map((item) => item.trim()).filter(Boolean)
  }
  return []
}

/** 读文本文件（jsdom/浏览器通用，不用 File.text() 以兼容旧内核） */
function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'))
    reader.readAsText(file)
  })
}

// 2.2.12：人设可能上百万字（导入 1MB .md 人设），受控 textarea 每敲一下都整段重写 DOM 会卡。
// 抽成非受控子组件：打字只改本地 DOM、React 不碰 .value；外部改值（导入）时手动写入。始终同步到 draft，保存不丢字。
const PERSONA_COLLAPSE_AT = 300
const PERSONA_PREVIEW_LEN = 200

const PersonaTextarea = memo(function PersonaTextarea({
  value,
  onChange,
  className,
  rows,
  placeholder
}: {
  value: string
  onChange: (v: string) => void
  className?: string
  rows?: number
  placeholder?: string
}): React.JSX.Element {
  const ref = useRef<HTMLTextAreaElement>(null)
  const lastEmitted = useRef(value)

  // 外部值变化（导入人设文件等）时手动写入 DOM；相等则跳过，避免打字时被回填打断光标。
  useEffect(() => {
    const el = ref.current
    if (el && value !== lastEmitted.current) {
      el.value = value
      lastEmitted.current = value
    }
  }, [value])

  return (
    <textarea
      ref={ref}
      className={className}
      rows={rows}
      placeholder={placeholder}
      defaultValue={value}
      onChange={() => {
        const v = ref.current?.value ?? ''
        if (v !== lastEmitted.current) {
          lastEmitted.current = v
          onChange(v)
        }
      }}
    />
  )
})

export function ContactDetail(): React.JSX.Element | null {
  // Tauri 无边框窗口拖动区内的交互元素需阻止 mousedown 冒泡，否则点击被吞。
  const stopDrag = (e: React.MouseEvent): void => e.stopPropagation()
  const selectedContactId = useContactStore((s) => s.selectedContactId)
  const setSelectedContactId = useContactStore((s) => s.setSelectedContactId)
  const detailReturnView = useUIStore((s) => s.detailReturnView)
  const sessions = useChatListStore((s) => s.sessions)
  const bumpAvatarVersion = useChatListStore((s) => s.bumpAvatarVersion)
  const updateSessionInfo = useChatListStore((s) => s.updateSessionInfo)
  const currentSession = useChatSessionStore((s) => s.currentSession)
  const setCurrentSession = useChatSessionStore((s) => s.setCurrentSession)
  const [showApiKey, setShowApiKey] = useState(false)
  const [customAvatar, setCustomAvatar] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // 2026-12-12：人设文件（.md/.txt）导入 + 从人设导出人格补丁包
  const personaFileRef = useRef<HTMLInputElement>(null)
  const [personaNotice, setPersonaNotice] = useState('')
  // 2.2.12：人设描述折叠抽屉（超长人设默认收起，箭头展开/收起）
  const [personaOpen, setPersonaOpen] = useState(false)

  const session = sessions.find((s) => s.id === selectedContactId)

  const [charData, setCharData] = useState<CharacterDetailData | null>(null)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  // 「更新可用模型」：从 /models 拉到的候选（角色编辑页原先缺这个入口）
  const [availableModels, setAvailableModels] = useState<string[]>([])
  const [modelsBusy, setModelsBusy] = useState(false)
  const [modelsMessage, setModelsMessage] = useState('')
  const [modelsError, setModelsError] = useState('')
  // 1.1.0 人格补丁：只对这个角色生效，按数组顺序传给 prompt 组装
  const plugins = usePluginStore((s) => s.plugins)
  const createLocalPack = usePluginStore((s) => s.createLocalPack)
  const updateLocalPack = usePluginStore((s) => s.updateLocalPack)
  const forkPack = usePluginStore((s) => s.forkPack)
  const exportPack = usePluginStore((s) => s.exportPack)
  const [packIds, setPackIds] = useState<string[]>([])
  const [packBusy, setPackBusy] = useState('')
  const [packError, setPackError] = useState('')
  const [packEditor, setPackEditor] = useState<{ id?: string; name: string; rules: string; order: number } | null>(null)
  const installedPacks = promptPlugins(plugins)

  // 从后端加载角色数据。
  // 审计修复：快速连点不同联系人时，先发的请求可能后返回，把详情刷成上一个人的；
  // 这里用 cancelled 标记丢弃过期响应，并保留告警而不是空 catch。
  useEffect(() => {
    let cancelled = false
    if (!selectedContactId) {
      setCharData(null)
      setLoading(false)
      return () => { cancelled = true }
    }
    setLoading(true)
    const load = async (): Promise<void> => {
      try {
        const charList = await window.electronAPI?.invoke('character:list') as CharacterDetailData[] | null
        if (cancelled) return
        setCharData(charList?.find((c) => c.id === selectedContactId) || null)
      } catch (error) {
        if (cancelled) return
        console.warn('[ContactDetail] character:list failed:', error)
        setCharData(null)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [selectedContactId])

  useEffect(() => {
    if (!selectedContactId) {
      setCustomAvatar(null)
      return
    }
    let cancelled = false
    // 从后端加载自定义头像
    const loadAvatar = async (): Promise<void> => {
      try {
        const result = await window.electronAPI?.invoke('avatar:load', { id: selectedContactId }) as
          | { success?: boolean; dataUrl?: string }
          | null
        if (cancelled) return
        if (result?.success && result.dataUrl) {
          setCustomAvatar(result.dataUrl)
        } else {
          setCustomAvatar(null)
        }
      } catch (error) {
        if (cancelled) return
        // 没有头像文件是正常情况，但仍记录日志方便排查读盘失败
        console.warn('[ContactDetail] avatar:load failed:', error)
        setCustomAvatar(null)
      }
    }
    void loadAvatar()
    return () => { cancelled = true }
  }, [selectedContactId, session?.avatarVersion])

  // 切换对象时退出编辑态与明文 Key，避免把上一个角色的草稿留在界面上
  useEffect(() => {
    setShowApiKey(false)
    setEditing(false)
    setSaving(false)
    setSaveError('')
    setPackEditor(null)
    setPackError('')
  }, [selectedContactId])

  // 角色配置里的 promptPacks 是唯一真源；每次从后端读回后同步到本地
  useEffect(() => {
    const raw = charData?.promptPacks
    setPackIds(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [])
  }, [charData])

  /** 保存某个角色启用的补丁列表；失败回滚，避免界面显示已启用但配置没落盘。 */
  const persistPacks = async (next: string[]): Promise<void> => {
    if (!selectedContactId) return
    const previous = packIds
    setPackIds(next)
    setPackError('')
    try {
      const result = await window.electronAPI?.invoke('character:update', {
        id: selectedContactId,
        updates: { promptPacks: next }
      }) as CharacterDetailData | null
      invalidateCharacterConfigCache()
      if (result && typeof result === 'object') setCharData(result)
    } catch (error) {
      setPackIds(previous)
      setPackError(`保存人格补丁失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const togglePack = (id: string): void => {
    if (packIds.includes(id)) {
      void persistPacks(packIds.filter((item) => item !== id))
    } else {
      void persistPacks([...packIds, id])
    }
  }

  const movePack = (index: number, delta: number): void => {
    const target = index + delta
    if (index < 0 || target < 0 || target >= packIds.length) return
    const next = [...packIds]
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    void persistPacks(next)
  }

  const handleExportPack = async (plugin: PluginInfo): Promise<void> => {
    setPackBusy(plugin.id)
    setPackError('')
    try {
      const path = await exportPack(plugin.id, plugin.name)
      if (path) console.info('[ContactDetail] 导出人格补丁：', path)
    } catch (error) {
      setPackError(error instanceof Error ? error.message : String(error))
    } finally {
      setPackBusy('')
    }
  }

  const handleForkPack = async (plugin: PluginInfo): Promise<void> => {
    setPackBusy(plugin.id)
    setPackError('')
    try {
      const created = await forkPack(plugin.id)
      await persistPacks([...packIds, created.id])
    } catch (error) {
      setPackError(error instanceof Error ? error.message : String(error))
    } finally {
      setPackBusy('')
    }
  }

  // 2026-12-12：导入 .md/.txt 人设文件——整段替换「人设描述」，点保存后落库。
  // 已有内容时先经应用内确认框确认，避免误覆盖。
  const handleImportPersonaFile = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const current = (editing ? draft.persona : persona).trim()
    if (current && !(await confirmAction('导入人设文件会替换当前的人设描述，继续？'))) return
    try {
      const text = await readFileAsText(file)
      setField({ persona: text })
      setPersonaNotice(`已导入「${file.name}」（${text.length} 字），点「保存」后生效`)
    } catch (error) {
      setPersonaNotice(error instanceof Error ? error.message : '人设文件读取失败')
    }
  }

  // 2026-12-12：把当前人设描述打包成 .xuyu-plugin 人格补丁（prompt 类型）。
  // 包会同时出现在下方补丁列表（默认不勾选——勾了会与人设叠加重复，二选一即可）。
  const handleExportPersonaPack = async (): Promise<void> => {
    const rules = (editing ? draft.persona : persona).trim()
    const charName = ((editing ? draft.name : String(charData?.name ?? '')) || '').trim() || '角色'
    if (!rules) {
      setPersonaNotice('人设描述是空的，先写点内容再导出')
      return
    }
    setPackBusy('persona-export')
    setPackError('')
    try {
      const packName = `${charName}·人设补丁`
      const created = await createLocalPack(packName, rules, 0)
      const path = await exportPack(created.id, packName)
      setPersonaNotice(path
        ? `已导出「${packName}」到 ${path}；补丁已加入下方列表，需要时手动勾选`
        : '已取消导出；补丁已加入下方列表，需要时手动勾选')
    } catch (error) {
      setPackError(error instanceof Error ? error.message : String(error))
    } finally {
      setPackBusy('')
    }
  }

  const savePackEditor = async (): Promise<void> => {
    if (!packEditor) return
    const name = packEditor.name.trim()
    const rules = packEditor.rules.trim()
    if (!name || !rules) {
      setPackError('补丁名称和规则都不能为空')
      return
    }
    setPackBusy('editor')
    setPackError('')
    try {
      if (packEditor.id) {
        await updateLocalPack(packEditor.id, name, rules, packEditor.order)
      } else {
        const created = await createLocalPack(name, rules, packEditor.order)
        await persistPacks([...packIds, created.id])
      }
      setPackEditor(null)
    } catch (error) {
      setPackError(error instanceof Error ? error.message : String(error))
    } finally {
      setPackBusy('')
    }
  }

  // 编辑态 Esc 取消；保存中不响应，否则会出现「界面关了、请求还在飞」
  useEffect(() => {
    if (!editing) return
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !saving) {
        e.stopPropagation()
        setEditing(false)
        setSaveError('')
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [editing, saving])

  // 头像上传：先压到 256px，再落盘 + 更新角色 + 同步列表缓存
  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !selectedContactId) return
    let dataUrl: string
    try {
      dataUrl = await fileToCompressedDataUrl(file, { size: 256, square: true })
    } catch (error) {
      console.warn('[ContactDetail] avatar compress failed:', error)
      return
    }
    try {
      await window.electronAPI?.invoke('avatar:save', { id: selectedContactId, dataUrl })
    } catch (error) {
      console.warn('[ContactDetail] avatar save failed:', error)
      return
    }
    // 审计修复：原先这里还会把整段 base64 写进 config.yaml 的 avatar，
    // 导致 character:list 每次带着图片走 IPC（发消息前都会调一次）。
    // 图片只落在 avatars/ + kv，config 保持轻量。
    // 审计修复：原先只改本页状态，聊天列表和聊天窗口的头像都不跟着变。
    // 这两处读的是 kv 里的 char-avatar-<id>，必须同步写入。
    kvSetSync(`char-avatar-${selectedContactId}`, dataUrl)
    setCustomAvatar(dataUrl)
    bumpAvatarVersion(selectedContactId)
  }

  const startEdit = (): void => {
    const data = charData || {}
    setDraft({
      name: String(data.name ?? session?.name ?? ''),
      provider: String(data.provider ?? 'deepseek'),
      model: String(data.model ?? ''),
      apiKey: String(data.apiKey ?? ''),
      baseUrl: String(data.baseUrl ?? ''),
      traits: parseTraits(data.traits).join(','),
      catchphrase: String(data.catchphrase ?? ''),
      persona: String(data.persona ?? ''),
      ttsVoice: String(data.ttsVoice ?? ''),
      ttsVoiceName: String(data.ttsVoiceName ?? ''),
      ttsRate: typeof data.ttsRate === 'number' ? data.ttsRate : null
    })
    setSaveError('')
    setAvailableModels([])
    setModelsMessage('')
    setModelsError('')
    setEditing(true)
  }

  const handleSave = async (): Promise<void> => {
    if (saving || !selectedContactId) return
    const name = draft.name.trim()
    if (!name) {
      setSaveError('名字不能为空')
      return
    }
    const provider = draft.provider
    const custom = isCustomProvider(provider)
    const model = draft.model.trim() || (custom ? '' : (PROVIDERS[provider]?.defaultModel || ''))
    if (!model) {
      setSaveError('请填写模型名称')
      return
    }
    const baseUrl = custom ? draft.baseUrl.trim() : (PROVIDERS[provider]?.baseUrl || '')
    if (custom && !baseUrl) {
      setSaveError('自定义中转站需要填写接口地址')
      return
    }

    // 后端人设里写死了角色名（「你是小薇……」）。改名时不跟着改，
    // 模型会继续自称旧名字，所以这里把简介里的旧名一并替换。
    const oldName = String(charData?.name ?? '')
    let persona = draft.persona
    if (oldName && oldName !== name && persona.includes(oldName)) {
      persona = persona.split(oldName).join(name)
    }

    setSaving(true)
    setSaveError('')
    try {
      const result = await window.electronAPI?.invoke('character:update', {
        id: selectedContactId,
        updates: {
          name,
          provider,
          model,
          baseUrl: baseUrl || null,
          apiKey: draft.apiKey.trim() || null,
          traits: parseTraits(draft.traits),
          catchphrase: draft.catchphrase.trim() || null,
          persona,
          ttsVoice: draft.ttsVoice.trim(),
          ttsVoiceName: draft.ttsVoiceName.trim(),
          ttsRate: draft.ttsRate
        }
      }) as CharacterDetailData | null

      // 模型/Key 改完立刻让 5 秒配置缓存失效，否则下一条消息仍用旧配置
      invalidateCharacterConfigCache()
      if (result && typeof result === 'object') setCharData(result)
      updateSessionInfo(selectedContactId, { name })
      if (currentSession?.id === selectedContactId) {
        setCurrentSession({ ...currentSession, name })
      }
      setEditing(false)
    } catch (error) {
      console.warn('[ContactDetail] character:update failed:', error)
      setSaveError(`保存失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setSaving(false)
    }
  }

  if (!session || !selectedContactId) return null

  if (loading) {
    return (
      <div className="contact-detail">
        <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-secondary)' }}>
          加载中...
        </div>
      </div>
    )
  }

  const isImage = customAvatar && customAvatar.startsWith('data:image')
  const displayAvatar = isImage ? customAvatar : session.avatar

  const maskApiKey = (key: string): string => {
    if (!key) return '未设置'
    if (key.length <= 8) return '****'
    return key.slice(0, 4) + '****' + key.slice(-4)
  }

  // 标签从统一 PROVIDERS 派生，新增商家无需再改这里
  const providerLabels: Record<string, string> = Object.fromEntries(
    Object.entries(PROVIDERS).map(([key, cfg]) => [key, cfg.name])
  )

  const provider = String(charData?.provider ?? '')
  const model = String(charData?.model ?? '')
  const apiKey = String(charData?.apiKey ?? '')
  const persona = String(charData?.persona ?? '')
  const catchphrase = String(charData?.catchphrase ?? '')
  // 2.2.12：折叠抽屉——超长人设默认收起显示预览，点箭头展开全文（编辑态用草稿，查看态用已存值）
  const activePersona = editing ? draft.persona : persona
  const personaLong = activePersona.length > PERSONA_COLLAPSE_AT
  const personaExpanded = personaOpen || !personaLong
  const personaPreview = activePersona.slice(0, PERSONA_PREVIEW_LEN) + '…'
  const traits = parseTraits(charData?.traits)
  const customProvider = isCustomProvider(draft.provider)
  const modelOptions = PROVIDERS[draft.provider]?.models || []
  // 旧配置里的模型可能已经不在列表里（例如已下线的型号），select 会静默跳到第一项。
  // 把当前值补进选项，保存时不会被悄悄改掉。
  const modelChoices = draft.model && !modelOptions.includes(draft.model)
    ? [draft.model, ...modelOptions]
    : modelOptions

  const setField = (patch: Partial<Draft>): void => setDraft((prev) => ({ ...prev, ...patch }))

  const handleProviderChange = (nextProvider: string): void => {
    const nextModels = PROVIDERS[nextProvider]?.models || []
    setAvailableModels([])
    setModelsMessage('')
    setModelsError('')
    setDraft((prev) => ({
      ...prev,
      provider: nextProvider,
      // 换商家后旧模型名基本无效，没有就落到该商家的默认模型
      model: nextModels.includes(prev.model) ? prev.model : (nextModels[0] || '')
    }))
  }

  // 从服务商 /models 接口拉当前可用模型（与新建角色的「更新可用模型」一致）
  const handleRefreshModels = async (): Promise<void> => {
    if (modelsBusy) return
    const custom = isCustomProvider(draft.provider)
    const baseUrl = (custom ? draft.baseUrl : (PROVIDERS[draft.provider]?.baseUrl || '')).trim()
    if (!baseUrl) {
      setModelsError(custom ? '请先填写中转站地址' : '该服务商没有可用的模型接口地址')
      setModelsMessage('')
      return
    }
    setModelsBusy(true)
    setModelsError('')
    setModelsMessage('')
    try {
      const result = (await window.electronAPI?.invoke('provider:models', {
        baseUrl,
        apiKey: draft.apiKey.trim() || undefined
      })) as { models?: unknown } | null
      const models = Array.isArray(result?.models)
        ? result.models.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        : []
      if (models.length === 0) {
        setModelsError('接口没有返回模型，确认地址是 OpenAI 兼容的 /v1')
        return
      }
      setAvailableModels(models)
      if (!models.includes(draft.model.trim())) {
        setField({ model: models[0] })
      }
      setModelsMessage(`已获取 ${models.length} 个模型`)
    } catch (error) {
      setModelsError(`获取失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setModelsBusy(false)
    }
  }

  return (
    <div className="contact-detail">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleAvatarUpload}
        style={{ display: 'none' }}
      />

      <div className="contact-detail__titlebar" data-tauri-drag-region>
        <button
          className="contact-detail__back"
          onClick={() => {
            setSelectedContactId(null)
            // 从聊天页点头像进来的，返回时回聊天；从通讯录进来的回通讯录列表
            if (detailReturnView === 'chat') {
              useUIStore.getState().setDetailReturnView('contacts')
              useUIStore.getState().setView('chat')
            }
          }}
          onMouseDown={stopDrag}
        >
          <ArrowLeftIcon size={14} /> 返回{detailReturnView === 'chat' ? '聊天' : '通讯录'}
        </button>
        <span className="contact-detail__title">对象详情</span>
        {!editing && (
          <button className="contact-detail__edit-btn" onClick={startEdit} onMouseDown={stopDrag}>
            编辑资料
          </button>
        )}
        <div className="contact-detail__window-controls">
          <button className="contact-detail__win-btn" onClick={() => window.electronAPI?.minimize()} onMouseDown={stopDrag} title="最小化" aria-label="最小化">
            <MinimizeIcon size={12} />
          </button>
          <button className="contact-detail__win-btn" onClick={() => window.electronAPI?.maximize()} onMouseDown={stopDrag} title="最大化" aria-label="最大化">
            <MaximizeIcon size={12} />
          </button>
          <button className="contact-detail__win-btn contact-detail__win-btn--close" onClick={() => window.electronAPI?.close()} onMouseDown={stopDrag} title="关闭" aria-label="关闭窗口">
            <CloseIcon size={12} />
          </button>
        </div>
      </div>

      <div className="contact-detail__body">
        <div className="contact-detail__profile">
          <div className="contact-detail__avatar contact-detail__avatar--editable" onClick={() => fileInputRef.current?.click()}>
            {isImage ? (
              <img src={displayAvatar} alt="avatar" />
            ) : (
              <span className="contact-detail__avatar-emoji">{displayAvatar}</span>
            )}
            <div className="contact-detail__avatar-overlay">修改头像</div>
          </div>
          <div className="contact-detail__name">{session.name}</div>
        </div>

        {editing ? (
          <>
            <div className="contact-detail__section">
              <div className="contact-detail__section-title">基本信息</div>

              <label className="contact-detail__field">
                <span className="contact-detail__field-label">名字</span>
                <input
                  className="contact-detail__input"
                  type="text"
                  value={draft.name}
                  onChange={(e) => setField({ name: e.target.value })}
                  placeholder="对方叫什么"
                  autoFocus
                />
              </label>

              <label className="contact-detail__field">
                <span className="contact-detail__field-label">模型服务</span>
                <select
                  className="contact-detail__input"
                  value={draft.provider}
                  onChange={(e) => handleProviderChange(e.target.value)}
                >
                  {Object.entries(PROVIDERS).map(([key, cfg]) => (
                    <option key={key} value={key}>{cfg.name}</option>
                  ))}
                </select>
              </label>

              {customProvider && (
                <label className="contact-detail__field">
                  <span className="contact-detail__field-label">接口地址（OpenAI 兼容 baseUrl）</span>
                  <input
                    className="contact-detail__input"
                    type="text"
                    value={draft.baseUrl}
                    onChange={(e) => setField({ baseUrl: e.target.value })}
                    placeholder="https://你的中转站/v1"
                  />
                  <span className="contact-detail__hint">末尾一般带 /v1；换回预设商家会自动用回官方地址</span>
                </label>
              )}

              <div className="contact-detail__field">
                <div className="contact-detail__field-label-row">
                  <span className="contact-detail__field-label">模型</span>
                  <button
                    type="button"
                    className="contact-detail__toggle-btn"
                    onClick={() => void handleRefreshModels()}
                    disabled={modelsBusy}
                    title="从服务商的 /models 接口获取当前可用模型"
                  >
                    {modelsBusy ? '获取中…' : '更新可用模型'}
                  </button>
                </div>
                <ModelPicker
                  options={availableModels.length > 0 ? availableModels : (customProvider ? [] : modelChoices)}
                  value={draft.model}
                  onChange={(model) => setField({ model })}
                  allowCustom={customProvider}
                  placeholder={customProvider ? '中转站支持的模型 ID，如 deepseek-chat' : '选择模型'}
                />
                {modelsMessage && <span className="contact-detail__hint">{modelsMessage}</span>}
                {modelsError && (
                  <span className="contact-detail__hint contact-detail__hint--error" role="alert">{modelsError}</span>
                )}
              </div>

              <label className="contact-detail__field">
                <span className="contact-detail__field-label">API Key</span>
                <div className="contact-detail__api-key">
                  <input
                    className="contact-detail__input"
                    type={showApiKey ? 'text' : 'password'}
                    value={draft.apiKey}
                    onChange={(e) => setField({ apiKey: e.target.value })}
                    placeholder="sk-..."
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button
                    className="contact-detail__toggle-btn"
                    type="button"
                    onClick={() => setShowApiKey(!showApiKey)}
                  >
                    {showApiKey ? '隐藏' : '显示'}
                  </button>
                </div>
                <span className="contact-detail__hint">留空表示清除；Key 只存在本机的角色配置里</span>
              </label>
            </div>

            <div className="contact-detail__section">
              <div className="contact-detail__section-title">性格设定</div>

              <label className="contact-detail__field">
                <span className="contact-detail__field-label">性格特点</span>
                <input
                  className="contact-detail__input"
                  type="text"
                  value={draft.traits}
                  onChange={(e) => setField({ traits: e.target.value })}
                  placeholder="如：温柔,体贴,爱撒娇"
                />
                <span className="contact-detail__hint">逗号分隔</span>
              </label>

              <label className="contact-detail__field">
                <span className="contact-detail__field-label">口头禅</span>
                <input
                  className="contact-detail__input"
                  type="text"
                  value={draft.catchphrase}
                  onChange={(e) => setField({ catchphrase: e.target.value })}
                  placeholder="如：嗯嗯~"
                />
              </label>

              <div className="contact-detail__field">
                <span className="contact-detail__field-label">
                  人设描述
                  {personaLong && (
                    <button
                      type="button"
                      className="contact-detail__collapse-toggle"
                      onClick={() => setPersonaOpen((o) => !o)}
                      aria-expanded={personaOpen}
                    >
                      {personaOpen ? '收起' : `展开（${activePersona.length} 字）`}
                      <ChevronDownIcon className={`contact-detail__collapse-arrow${personaOpen ? ' is-open' : ''}`} />
                    </button>
                  )}
                </span>
                {personaExpanded ? (
                  <PersonaTextarea
                    className="contact-detail__input contact-detail__textarea"
                    value={draft.persona}
                    onChange={(v) => setField({ persona: v })}
                    rows={8}
                    placeholder="这段会原样作为角色设定发给模型"
                  />
                ) : (
                  <div className="contact-detail__persona contact-detail__persona--preview">{personaPreview}</div>
                )}
                {/* 2026-12-12：人设文件导入（.md/.txt，整段替换） */}
                <span className="contact-detail__hint contact-detail__hint--row">
                  <button
                    type="button"
                    className="pack-row__btn"
                    onClick={() => personaFileRef.current?.click()}
                  >
                    导入 .md / .txt
                  </button>
                  人设文件整段替换上面的内容（替换前会先确认）
                </span>
                <input
                  ref={personaFileRef}
                  type="file"
                  accept=".md,.txt,text/markdown,text/plain"
                  style={{ display: 'none' }}
                  aria-label="选择人设文件"
                  onChange={(event) => {
                    void handleImportPersonaFile(event)
                  }}
                />
              </div>
            </div>

            <div className="contact-detail__section">
              <div className="contact-detail__section-title">语音（每角色）</div>
              <TtsConfigFields
                value={{ ttsVoice: draft.ttsVoice, ttsVoiceName: draft.ttsVoiceName, ttsRate: draft.ttsRate }}
                onChange={setField}
              />
            </div>

            <div className="contact-detail__actions">
              {saveError && <span className="contact-detail__error" role="alert">{saveError}</span>}
              <button className="contact-detail__save-btn" onClick={handleSave} disabled={saving}>
                {saving ? '保存中…' : '保存'}
              </button>
              <button
                className="contact-detail__cancel-btn"
                onClick={() => { setEditing(false); setSaveError('') }}
                disabled={saving}
              >
                取消
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="contact-detail__section">
              <div className="contact-detail__section-title">基本信息</div>

              <div className="contact-detail__row">
                <span className="contact-detail__label">模型服务</span>
                <span className="contact-detail__value">{providerLabels[provider] || provider || '未设置'}</span>
              </div>

              <div className="contact-detail__row">
                <span className="contact-detail__label">模型</span>
                <span className="contact-detail__value">{model || '未设置'}</span>
              </div>

              <div className="contact-detail__row">
                <span className="contact-detail__label">API Key</span>
                <div className="contact-detail__api-key">
                  <span className="contact-detail__value">
                    {showApiKey ? (apiKey || '未设置') : maskApiKey(apiKey)}
                  </span>
                  <button
                    className="contact-detail__toggle-btn"
                    onClick={() => setShowApiKey(!showApiKey)}
                  >
                    {showApiKey ? '隐藏' : '显示'}
                  </button>
                </div>
              </div>
            </div>

            <div className="contact-detail__section">
              <div className="contact-detail__section-title">性格设定</div>

              {traits.length > 0 && (
                <div className="contact-detail__traits">
                  {traits.map((trait, i) => (
                    <span key={i} className="contact-detail__trait-tag">{trait}</span>
                  ))}
                </div>
              )}

              {catchphrase && (
                <div className="contact-detail__row">
                  <span className="contact-detail__label">口头禅</span>
                  <span className="contact-detail__value contact-detail__value--catchphrase">{catchphrase}</span>
                </div>
              )}
            </div>

            {persona && (
              <div className="contact-detail__section">
                <div className="contact-detail__section-title">
                  人设描述
                  {personaLong && (
                    <button
                      type="button"
                      className="contact-detail__collapse-toggle"
                      onClick={() => setPersonaOpen((o) => !o)}
                      aria-expanded={personaOpen}
                    >
                      {personaOpen ? '收起' : `展开（${activePersona.length} 字）`}
                      <ChevronDownIcon className={`contact-detail__collapse-arrow${personaOpen ? ' is-open' : ''}`} />
                    </button>
                  )}
                </div>
                <div
                  className={`contact-detail__persona${personaExpanded ? '' : ' contact-detail__persona--preview'}`}
                >
                  {personaExpanded ? persona : personaPreview}
                </div>
              </div>
            )}
          </>
        )}

        <div className="contact-detail__section">
          <div className="contact-detail__section-title">人格补丁</div>
          <p className="contact-detail__hint">
            只影响当前角色。拼 prompt 顺序：人设 → 已启用补丁（按 order）→ 基础规则，基础规则永远最后。
          </p>

          {/* 2026-12-12：从人设导出人格补丁包（.xuyu-plugin，prompt 类型） */}
          <div className="pack-export-row">
            <button
              type="button"
              className="pack-row__btn"
              disabled={packBusy === 'persona-export'}
              title="把当前「人设描述」打包成 .xuyu-plugin 人格补丁，可分享或在插件中心安装"
              onClick={() => void handleExportPersonaPack()}
            >
              {packBusy === 'persona-export' ? '导出中…' : '从人设导出补丁包'}
            </button>
            <span className="contact-detail__hint">
              打包为 .xuyu-plugin（prompt 类型），勾选后才会叠加进 prompt
            </span>
          </div>
          {personaNotice && (
            <div className="contact-detail__hint" role="status">{personaNotice}</div>
          )}

          {installedPacks.length === 0 && (
            <p className="contact-detail__hint">还没有提示词包，可以新建本地规则，或去插件中心安装。</p>
          )}

          <div className="pack-list">
            {installedPacks.map((plugin) => {
              const index = packIds.indexOf(plugin.id)
              const enabled = index >= 0
              return (
                <div
                  key={plugin.id}
                  className={`pack-row ${enabled ? 'pack-row--on' : ''} ${plugin.enabled ? '' : 'pack-row--off'}`}
                >
                  <label className="pack-row__check" title={plugin.enabled ? '' : '该补丁在插件中心被停用，先打开才能给角色使用'}>
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={!plugin.enabled || packBusy === plugin.id}
                      onChange={() => togglePack(plugin.id)}
                    />
                    <span className="pack-row__name">{plugin.prompt?.name || plugin.name}</span>
                    {plugin.local && <span className="pack-row__tag">本地</span>}
                    {!plugin.enabled && <span className="pack-row__tag pack-row__tag--off">未启用</span>}
                  </label>
                  <span className="pack-row__order">{plugin.prompt ? `order ${plugin.prompt.order}` : ''}</span>
                  <div className="pack-row__actions">
                    <button
                      type="button"
                      className="pack-row__btn"
                      disabled={!enabled || index <= 0}
                      onClick={() => movePack(index, -1)}
                      title="上移"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="pack-row__btn"
                      disabled={!enabled || index < 0 || index >= packIds.length - 1}
                      onClick={() => movePack(index, 1)}
                      title="下移"
                    >
                      ↓
                    </button>
                    {plugin.local && (
                      <button
                        type="button"
                        className="pack-row__btn"
                        onClick={() => setPackEditor({
                          id: plugin.id,
                          name: plugin.prompt?.name || plugin.name,
                          rules: plugin.prompt?.rules || '',
                          order: plugin.prompt?.order ?? 0
                        })}
                      >
                        编辑
                      </button>
                    )}
                    <button
                      type="button"
                      className="pack-row__btn"
                      disabled={packBusy === plugin.id}
                      onClick={() => void handleExportPack(plugin)}
                    >
                      导出
                    </button>
                    {!plugin.local && (
                      <button
                        type="button"
                        className="pack-row__btn"
                        disabled={packBusy === plugin.id}
                        onClick={() => void handleForkPack(plugin)}
                      >
                        复制
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {packEditor ? (
            <div className="pack-editor">
              <input
                className="contact-detail__input"
                type="text"
                value={packEditor.name}
                onChange={(event) => setPackEditor({ ...packEditor, name: event.target.value })}
                placeholder="补丁名称，如：傲娇模式"
                maxLength={60}
              />
              <textarea
                className="contact-detail__input contact-detail__textarea"
                value={packEditor.rules}
                onChange={(event) => setPackEditor({ ...packEditor, rules: event.target.value })}
                rows={5}
                placeholder="写给模型的行为规则，可用 {{char}} / {{user}} / {{time}}"
              />
              <div className="pack-editor__row">
                <label className="pack-editor__order">
                  顺序
                  <input
                    type="number"
                    value={packEditor.order}
                    onChange={(event) => setPackEditor({ ...packEditor, order: Number(event.target.value) || 0 })}
                  />
                </label>
                <button className="contact-detail__save-btn" disabled={packBusy === 'editor'} onClick={() => void savePackEditor()}>
                  {packBusy === 'editor' ? '保存中…' : '保存补丁'}
                </button>
                <button className="contact-detail__cancel-btn" onClick={() => setPackEditor(null)}>
                  取消
                </button>
              </div>
            </div>
          ) : (
            <button
              className="pack-add"
              type="button"
              onClick={() => setPackEditor({ name: '', rules: '', order: 0 })}
            >
              + 新建本地规则包
            </button>
          )}

          {packError && <span className="contact-detail__error" role="alert">{packError}</span>}
        </div>
      </div>

    </div>
  )
}
