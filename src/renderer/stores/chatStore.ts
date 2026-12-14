// src/renderer/stores/chatStore.ts
// 聊天状态管理 — 按角色隔离消息 + 文件系统持久化

import { create } from 'zustand'
import { kvGet, kvSetSync } from '../ipc/storage'

export interface Message {
  id: string
  characterId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  type: 'text' | 'pat' | 'red_packet' | 'emoji'
  timestamp: number
  status: 'sending' | 'sent' | 'error'
  error?: string
  /** 模型思考过程（豆包等思考模型的 reasoning_content），随消息持久化 */
  reasoning?: string
  metadata?: Record<string, unknown>
}

type AddMessageInput = Omit<Message, 'id' | 'timestamp' | 'status' | 'characterId'> & {
  type?: Message['type']
  metadata?: Record<string, unknown>
  /** 显式指定归属角色；省略时落到当前聊天角色 */
  characterId?: string
}

/**
 * 清洗磁盘读回的消息。
 * 审计修复：流式中途退出会把「空内容 + sending」的 assistant 占位消息一起落盘，
 * 重启后气泡上一直转圈，看上去像 AI 永远在输入。这里直接丢掉这类残留占位。
 */
export function sanitizeLoadedMessages(list: Message[], characterId: string): Message[] {
  return list
    .filter((message) => {
      if (!message || typeof message !== 'object') return false
      const interrupted =
        message.role === 'assistant' &&
        message.status === 'sending' &&
        !String(message.content ?? '').trim()
      return !interrupted
    })
    .map((message) => ({
      ...message,
      characterId: message.characterId || characterId
    }))
}

// 2.1.3：删除只隐藏前端显示——落盘的聊天记录原样保留，隐藏清单单独存 kv。
const filterHidden = (list: Message[], hidden: string[]): Message[] => {
  if (!hidden.length) return list
  const hiddenSet = new Set(hidden)
  return list.filter((message) => !hiddenSet.has(message.id))
}

// 延迟保存 — 避免每条消息都写文件。
// 按角色分别挂起：切角色时不能覆盖上一个角色尚未落盘的消息。
let saveTimer: ReturnType<typeof setTimeout> | null = null
const pendingSaves = new Map<string, Message[]>()

const flushAllPending = (): void => {
  // 测试环境在 teardown 后仍可能触发 500ms 定时器；此时 window 已不存在，
  // 直接丢弃待写队列即可，不能让未处理的异常污染整轮测试。
  if (typeof window === 'undefined') {
    pendingSaves.clear()
    return
  }
  for (const [characterId, messages] of pendingSaves) {
    // 后端 Err 是 reject：原先没有 catch，退出/切角色时会留下未处理拒绝
    void window.electronAPI?.invoke('chat:history', { characterId, messages }).catch((error) => {
      console.warn('[chatStore] 保存消息失败:', characterId, error)
    })
  }
  pendingSaves.clear()
}

const debouncedSave = (characterId: string, messages: Message[]): void => {
  pendingSaves.set(characterId, messages)
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    flushAllPending()
  }, 500)
}

// 立即保存所有待写入的消息（退出时调用）
const flushPendingSave = (): void => {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  flushAllPending()
}

// 退出前立即保存
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', flushPendingSave)
}

interface ChatState {
  messagesByCharacter: Record<string, Message[]>
  messages: Message[]
  currentCharacterId: string | null
  isLoading: boolean
  /** 2.1.3：被「删除」隐藏的消息 id（按角色）——只影响前端显示，不影响落盘数据 */
  hiddenIdsByCharacter: Record<string, string[]>

  setCurrentCharacter: (characterId: string) => void
  loadCharacterMessages: (characterId: string) => Promise<void>
  addMessage: (msg: AddMessageInput) => string
  findMessageCharacter: (id: string) => string | undefined
  updateMessage: (id: string, updates: Partial<Message>, targetCharacterId?: string) => void
  setLoading: (loading: boolean) => void
  deleteMessages: (ids: string[]) => void
  /** 2.1.3：删除 = 只隐藏前端显示（落盘记录不动，重启后按隐藏清单继续不显示） */
  hideMessages: (ids: string[]) => void
  /** 未被隐藏的消息（AI 上下文、界面渲染都用它，隐藏消息不参与） */
  getVisibleMessages: (characterId: string) => Message[]
  clearMessages: () => void
  clearCharacterMessages: (characterId: string) => void
}

export const useChatStore = create<ChatState>((set, get) => ({
  messagesByCharacter: {},
  messages: [],
  currentCharacterId: null,
  isLoading: false,
  hiddenIdsByCharacter: {},

  // 切换角色 — 从文件加载该角色的消息
  setCurrentCharacter: (characterId: string) => {
    const state = get()
    // 如果已有缓存，直接切换
    if (state.messagesByCharacter[characterId]) {
      set({ currentCharacterId: characterId, messages: state.messagesByCharacter[characterId] })
      return
    }
    // 否则异步加载
    set({ currentCharacterId: characterId, messages: [] })
    get().loadCharacterMessages(characterId)
  },

  // 从文件系统加载消息
  loadCharacterMessages: async (characterId: string) => {
    try {
      const result = await window.electronAPI?.invoke('chat:history', { characterId }) as {
        success: boolean
        data?: Message[]
      }
      if (result?.success && result.data) {
        const data = sanitizeLoadedMessages(result.data, characterId)
        // 2.1.3：回读隐藏清单——被「删除」的消息记录还在文件里，界面上继续不显示
        const hidden = (await kvGet<string[]>(`hiddenMsgIds-${characterId}`)) || []
        set((state) => ({
          hiddenIdsByCharacter: { ...state.hiddenIdsByCharacter, [characterId]: hidden },
          messagesByCharacter: { ...state.messagesByCharacter, [characterId]: data },
          messages:
            state.currentCharacterId === characterId ? filterHidden(data, hidden) : state.messages
        }))
      }
    } catch (error) {
      // 加载失败时保留旧缓存并显式告警，不静默吞错
      console.warn('[chatStore] 加载消息失败:', characterId, error)
    }
  },

  addMessage: (msg) => {
    const state = get()
    const characterId = msg.characterId || state.currentCharacterId || 'default'

    const id = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    const message: Message = {
      ...msg,
      id,
      characterId,
      timestamp: Date.now(),
      status: 'sending'
    }

    const characterMessages = state.messagesByCharacter[characterId] || []
    const updatedMessages = [...characterMessages, message]
    const newData = {
      ...state.messagesByCharacter,
      [characterId]: updatedMessages
    }

    set({
      messagesByCharacter: newData,
      // 只有当前正在看的角色才同步到 messages，避免把别的角色消息显示到当前窗口
      ...(characterId === state.currentCharacterId
        ? { messages: filterHidden(updatedMessages, state.hiddenIdsByCharacter[characterId] || []) }
        : {})
    })

    // 延迟保存到文件
    debouncedSave(characterId, updatedMessages)

    return id
  },

  findMessageCharacter: (id) => {
    const state = get()
    return Object.entries(state.messagesByCharacter)
      .find(([, list]) => list.some((m) => m.id === id))?.[0]
  },

  updateMessage: (id, updates, targetCharacterId?) => {
    const state = get()
    // 流式 chunk 可能晚于用户切角色到达；按消息 id 找到真正的归属角色，避免串台。
    const characterId = targetCharacterId
      || Object.entries(state.messagesByCharacter).find(([, list]) => list.some((m) => m.id === id))?.[0]
      || state.currentCharacterId
      || 'default'

    const characterMessages = state.messagesByCharacter[characterId] || []
    const updatedMessages = characterMessages.map((m) =>
      m.id === id ? { ...m, ...updates } : m
    )
    const newData = {
      ...state.messagesByCharacter,
      [characterId]: updatedMessages
    }

    // 只有当目标角色是当前聊天角色时，才更新 messages
    const shouldUpdateMessages = characterId === state.currentCharacterId

    set({
      messagesByCharacter: newData,
      ...(shouldUpdateMessages
        ? { messages: filterHidden(updatedMessages, state.hiddenIdsByCharacter[characterId] || []) }
        : {})
    })

    // 延迟保存到文件
    debouncedSave(characterId, updatedMessages)
  },

  setLoading: (loading) => set({ isLoading: loading }),

  deleteMessages: (ids: string[]) => {
    const state = get()
    const characterId = state.currentCharacterId || 'default'
    const characterMessages = state.messagesByCharacter[characterId] || []
    const updatedMessages = characterMessages.filter((m) => !ids.includes(m.id))
    const newData = {
      ...state.messagesByCharacter,
      [characterId]: updatedMessages
    }

    set({
      messagesByCharacter: newData,
      messages: updatedMessages
    })

    // 延迟保存到文件
    debouncedSave(characterId, updatedMessages)
  },

  // 2.1.3：删除 = 只消除前端显示。不写盘（聊天记录文件原样保留），
  // 隐藏清单存 kv，重启后继续不显示；隐藏消息不进 AI 上下文。
  hideMessages: (ids: string[]) => {
    const state = get()
    const characterId = state.currentCharacterId || 'default'
    const prevHidden = state.hiddenIdsByCharacter[characterId] || []
    const nextHidden = Array.from(new Set([...prevHidden, ...ids]))
    const characterMessages = state.messagesByCharacter[characterId] || []

    set({
      hiddenIdsByCharacter: { ...state.hiddenIdsByCharacter, [characterId]: nextHidden },
      ...(characterId === state.currentCharacterId
        ? { messages: filterHidden(characterMessages, nextHidden) }
        : {})
    })

    kvSetSync(`hiddenMsgIds-${characterId}`, nextHidden)
  },

  getVisibleMessages: (characterId: string) => {
    const state = get()
    const list =
      state.messagesByCharacter[characterId] ||
      (characterId === state.currentCharacterId ? state.messages : [])
    return filterHidden(list, state.hiddenIdsByCharacter[characterId] || [])
  },

  clearMessages: () => {
    const state = get()
    const characterId = state.currentCharacterId || 'default'
    const newData = {
      ...state.messagesByCharacter,
      [characterId]: []
    }

    set({
      messagesByCharacter: newData,
      messages: []
    })

    debouncedSave(characterId, [])
  },

  clearCharacterMessages: (characterId: string) => {
    const state = get()
    const newData = { ...state.messagesByCharacter }
    delete newData[characterId]

    // 审计修复：切角色/发消息后 500ms 内删除角色时，pendingSaves 里还压着这个角色的旧消息，
    // 定时器一 flush 就把刚清空的历史写回磁盘（角色目录已经被 purge，等于凭空复活聊天记录）。
    pendingSaves.delete(characterId)

    set({
      messagesByCharacter: newData,
      messages: state.currentCharacterId === characterId ? [] : state.messages
    })

    // 通过 chat:history 写入空历史
    void window.electronAPI?.invoke('chat:history', { characterId, messages: [] }).catch((error) => {
      console.warn('[chatStore] 清空历史失败:', characterId, error)
    })
  }
}))
