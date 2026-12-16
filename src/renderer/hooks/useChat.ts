// src/renderer/hooks/useChat.ts
// 聊天 Hook — 支持碎片式交付 + 引用 + 实时更新列表

import { useEffect, useRef } from 'react'
import { useChatStore } from '../stores/chatStore'
import { useChatListStore } from '../stores/chatListStore'
import { useChatSessionStore } from '../stores/chatSessionStore'
import { useUserStore } from '../stores/userStore'
import { useUIStore } from '../stores/uiStore'
import { resolvePromptPacks } from '../stores/pluginStore'
import { assemblePersona } from '../lib/promptAssembly'
import { resolveUserLocation } from '../lib/location'
import { estimateMessagesTokens, estimateTokens, type TokenUsage } from '../lib/tokenUsage'
import { extractMoneyActions } from '../lib/money'
import { playNotifySound } from '../lib/notify'
import { kvGet } from '../ipc/storage'
import { loadCompressed, summaryAsHistoryEntry } from '../lib/contextCompress'
import { resolveEmojiMarkers } from '../lib/inlineEmoji'
import { splitReplySegments, SPLIT_MARKER } from '../lib/messageSplit'
import { useLedgerStore } from '../stores/ledgerStore'
import type { Message } from '../stores/chatStore'
import type { RedPacketMeta } from '@shared/types'

// 模块级去重：记录已处理的 chunkId，防止 StrictMode 重复处理
const processedChunkIds = new Set<string>()

// 2.1.1：提示音只在每条回复的第一条内容到达时响一次（此前等完整回复才响，
// 打字节奏慢时提示音滞后一大截）
const soundPlayedIds = new Set<string>()
const notifiedIds = new Set<string>()

// 2.2.0：消息通知——右下角胶囊弹窗 + 托盘闪烁。2.2.7 起新消息到达即提醒；
// 2.2.9：头像与聊天内同步（优先自定义头像）；2.2.10 内容统一显示「新消息」，不露原文。
function fireMessageNotification(_content: string): void {
  try {
    const session = useChatSessionStore.getState().currentSession
    const name = session?.name || '絮语'
    const charId = session?.id
    // 头像同步：优先自定义头像(data URL)，否则会话头像(emoji 或图片地址)
    void (async () => {
      let avatar = session?.avatar || ''
      if (charId) {
        try {
          const custom = await kvGet<string>(`char-avatar-${charId}`)
          if (custom && custom.startsWith('data:image')) avatar = custom
        } catch {
          // 取不到就用会话头像兜底
        }
      }
      void window.electronAPI?.invoke('show-notification', {
        characterName: name,
        content: '新消息',
        iconDataUrl: avatar
      })
    })()
  } catch {
    // 通知失败不影响聊天
  }
}

// 把一段回复按 [新消息] 拆成多条独立消息（用户要求「每个问题各发一条」时用）。
// 第一条写回原消息，其余追加为新的 assistant 消息。
const emitReplySegments = (ownerId: string, id: string, content: string): string => {
  const store = useChatStore.getState()
  const segments = splitReplySegments(content)
  const first = segments[0] ?? ''
  store.updateMessage(id, { content: first, status: 'sent' }, ownerId)
  let lastText = first
  for (const segment of segments.slice(1)) {
    const segId = store.addMessage({
      role: 'assistant',
      content: segment,
      type: 'text',
      characterId: ownerId
    })
    store.updateMessage(segId, { status: 'sent' }, ownerId)
    lastText = segment
  }
  return lastText
}

// 1.5.1：AI 主动发红包/转账 —— 从回复文本提取 [[红包|金额|祝福语]] / [[转账|金额|留言]]
// 标记转成卡片消息（留在消息流里可回看），并把用户之前发出、还待收的转账标记为已收款。
const finalizeMoneyActions = (ownerId: string, content: string): string => {
  const { text, actions } = extractMoneyActions(content)
  const store = useChatStore.getState()
  for (const action of actions) {
    const meta: RedPacketMeta =
      action.kind === 'transfer'
        ? {
            kind: 'transfer',
            amount: action.amountCents / 100,
            message: action.message,
            opened: true,
            status: 'pending'
          }
        : {
            kind: 'normal',
            amount: action.amountCents / 100,
            message: action.message,
            opened: false,
            status: 'received'
          }
    store.addMessage({
      role: 'assistant',
      content: action.kind === 'transfer' ? '[转账]' : '[红包]',
      type: 'red_packet',
      metadata: { ...(meta as unknown as Record<string, unknown>), characterId: ownerId },
      characterId: ownerId
    })
    useChatListStore
      .getState()
      .updateLastMessage(ownerId, action.kind === 'transfer' ? '[转账]' : '[红包]')
  }
  // AI 回复 = 对方"到场"，用户发给它的待收转账自动转为已收款（钱在发送时已记支出）
  const pending = (store.messagesByCharacter[ownerId] || []).filter((message) => {
    const meta = message.metadata as RedPacketMeta | undefined
    return (
      message.type === 'red_packet' &&
      message.role === 'user' &&
      meta?.kind === 'transfer' &&
      meta?.status === 'pending'
    )
  })
  for (const message of pending) {
    store.updateMessage(
      message.id,
      { metadata: { ...(message.metadata ?? {}), status: 'received' } },
      ownerId
    )
  }
  // 1.6.0：[表情|中文名] 标记转成内置表情字符，随文字内联渲染成动图
  return resolveEmojiMarkers(text)
}

// 判断一段重复单元是否只是「同一个字重复」——「哈哈哈哈」「嗯嗯嗯」是正常语气，
// 不能被当成模型复读删掉。
const isSameCharRun = (text: string): boolean => {
  const chars = Array.from(text)
  return chars.length > 0 && chars.every((ch) => ch === chars[0])
}

// 去除重复片段 — 支持空格分隔、标点分隔、连续重复
export const deduplicateText = (text: string): string => {
  if (!text || text.length < 4) return text
  
  let result = text
  
  // 1. 空格分隔的重复（如 "xxx xxx"）
  result = result.replace(/(.{2,80}?)\s+\1/g, '$1')
  
  // 2. 标点分隔的重复（如 "xxx、xxx、"）
  result = result.replace(/(.{2,80}?)([。！？.!?\~～…，,、；;：:"""''「」『』【】《》〈〉（）()〔〕\[\]{}])\1\2/g, '$1$2')
  
  // 3. 连续重复（如表情符号 "(xxx)(xxx)"）。
  // 审计修复：原先会把「哈哈哈哈」压成「哈哈」，笑声被吞掉一半。
  result = result.replace(/(.{2,40}?)\1+/g, (match, unit: string) =>
    isSameCharRun(unit) ? match : unit
  )
  
  // 递归处理多层重复
  if (result.length < text.length) {
    return deduplicateText(result)
  }
  
  return result
}

// 默认角色配置 — DeepSeek 官方模型
const DEFAULT_CHAR = {
  id: 'default',
  provider: 'deepseek',
  model: 'deepseek-v4-flash'
}

// 角色配置缓存。
// 审计修复：原先每发一条消息都 invoke 一次 character:list，而 list 会序列化全部角色
// （历史版本还把头像 base64 写在 config.yaml 里）。配置在几秒内不会变，缓存 5 秒，
// 既保住「改了 key 立刻生效」的手感，也不再每条消息都拉一遍全量。
const CONFIG_TTL_MS = 5000
let configCache: { at: number; list: Array<Record<string, unknown>> } | null = null

export async function loadCharacterConfigList(): Promise<Array<Record<string, unknown>>> {
  const now = Date.now()
  if (configCache && now - configCache.at < CONFIG_TTL_MS) return configCache.list
  const raw = await window.electronAPI?.invoke('character:list')
  const list = Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : []
  configCache = { at: now, list }
  return list
}

/** 创建/删除角色、改配置后调用，避免 5 秒内读到旧列表 */
export function invalidateCharacterConfigCache(): void {
  configCache = null
}

/**
 * 拼装发给模型的历史。
 * - 丢掉报错气泡：错误文案不是 AI 说过的话，带上去会污染上下文；
 * - 碰一碰转成文字事件带进去（2.1.1：此前被当本地事件丢掉，AI 看不见拍一拍）；
 * - 表情 / 红包仍丢掉：正文只是占位符；
 * - 系统事件统一按 user 处理（引擎侧也会再兜一次）；
 * - 有上下文压缩摘要时，摘要条目排在最前（2026-12-12）。
 */
function buildHistory(
  list: Message[],
  summaryEntry?: { role: 'user'; content: string } | null
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const recent = list
    .slice(-20)
    .filter((message) => message.status !== 'error')
    .filter((message) => !message.type || message.type === 'text' || message.type === 'pat')
    .filter((message) => (message.content || '').trim().length > 0)
    .map((message) => {
      if (message.type === 'pat') {
        // 碰一碰事件 → 文字上下文（如「你碰了碰小薇的小脑袋」），让 AI 感知到
        const from = (message.metadata as { from?: string } | undefined)?.from ?? ''
        return {
          role: from === '我' || from === '你' ? ('user' as const) : ('assistant' as const),
          content: `[碰一碰] ${message.content}`
        }
      }
      return {
        role: message.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content: message.role === 'assistant' ? deduplicateText(message.content) : message.content
      }
    })
  return summaryEntry ? [summaryEntry, ...recent] : recent
}

export const useChat = (): {
  messages: Message[]
  isLoading: boolean
  /** 返回 true 表示消息已被接受（调用方可以清空输入框）；false 表示被锁或发送前就失败 */
  sendMessage: (content: string, quoteMessageId?: string) => Promise<boolean>
  sendEmojiMessage: (emojiId: string, filePath: string) => void
  sendRedPacketMessage: (meta: RedPacketMeta) => void
  clearMessages: () => void
} => {
  const {
    messages,
    isLoading,
    addMessage,
    updateMessage,
    setLoading,
    clearMessages
  } = useChatStore()

  const { updateLastMessage } = useChatListStore()
  const assistantIdRef = useRef<string | null>(null)
  // 发送时估算的 prompt token（含人设/历史/本条），用于服务商不回传 usage 时兜底
  const pendingPromptTokensRef = useRef<Map<string, number>>(new Map())

  const resolveUsage = (
    id: string,
    content: string,
    data: { usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number } }
  ): TokenUsage => {
    const prompt = Number(data.usage?.promptTokens) || pendingPromptTokensRef.current.get(id) || 0
    const completion = Number(data.usage?.completionTokens) || estimateTokens(content)
    const total = Number(data.usage?.totalTokens) || prompt + completion
    return {
      promptTokens: prompt,
      completionTokens: completion,
      totalTokens: total,
      estimated: !data.usage
    }
  }

  // 监听碎片事件（模块级去重，防止 StrictMode 重复注册）
  useEffect(() => {
    if (!window.electronAPI) return

    const handleChunk = (...args: unknown[]): void => {
      const data = args[0] as {
        chunkId: string
        content: string
        index: number
        total: number
        isLast: boolean
        replace?: boolean
        firstToken?: boolean
        emoji?: boolean
        emojiId?: string
        emojiFilePath?: string
        characterId?: string
        reasoning?: string
        usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number }
      }

      // 表情包消息：独立处理，不依赖 assistantIdRef
      if (data.emoji && data.emojiId && data.emojiFilePath) {
        // 去重：同一 chunkId 只处理一次
        if (processedChunkIds.has(data.chunkId)) return
        processedChunkIds.add(data.chunkId)
        // 清理旧记录，保留最近100条
        if (processedChunkIds.size > 100) {
          const first = processedChunkIds.values().next().value
          if (first) processedChunkIds.delete(first)
        }

        const charId = data.characterId || useChatStore.getState().currentCharacterId || 'default'
        useChatStore.getState().addMessage({
          role: 'assistant',
          content: `[emoji:${data.emojiId}]`,
          type: 'emoji',
          metadata: { emojiId: data.emojiId, filePath: data.emojiFilePath, characterId: charId }
        })
        useChatListStore.getState().updateLastMessage(charId, '[表情包]')
        return
      }

      // 思考过程增量（豆包 reasoning_content）：只追加 reasoning，不动正文与状态
      if (data.reasoning) {
        const id = assistantIdRef.current
        if (!id) return
        const ownerId = useChatStore.getState().findMessageCharacter(id)
          || useChatStore.getState().currentCharacterId
          || 'default'
        const current = useChatStore.getState().messagesByCharacter[ownerId]?.find((m) => m.id === id)
        useChatStore.getState().updateMessage(id, {
          reasoning: (current?.reasoning ?? '') + data.reasoning
        }, ownerId)
        return
      }

      const id = assistantIdRef.current
      if (!id) return
      // 用户可能在模型流式输出期间切换角色；按消息归属写回，避免串到当前角色。
      const ownerId = useChatStore.getState().findMessageCharacter(id)
        || useChatStore.getState().currentCharacterId
        || 'default'
      const current = useChatStore.getState().messagesByCharacter[ownerId]?.find((m) => m.id === id)

      // 2.1.3：首字信号——AI 思考完、正文第一个字符到达的瞬间就播提示音，
      // 不等打字节奏缓冲出第一个分片（此前听感是「提示音迟到」）
      if (data.firstToken) {
        if (!soundPlayedIds.has(id)) {
          soundPlayedIds.add(id)
          playNotifySound()
        }
        return
      }
      // 消息提示音兜底：模板/碰一碰这类不经首字信号的路径，第一条内容到达即响；
      // 音频已在启动时预热
      if ((data.content || data.replace) && !soundPlayedIds.has(id)) {
        soundPlayedIds.add(id)
        playNotifySound()
      }
      // 2.2.0：新消息到达 → 右下角弹窗 + 托盘闪烁（窗口聚焦时静默）
      if ((data.content || data.replace) && !notifiedIds.has(id)) {
        notifiedIds.add(id)
        fireMessageNotification(data.content || current?.content || '')
      }
      // 清理旧记录，保留最近 100 条
      if (soundPlayedIds.size > 100) {
        const first = soundPlayedIds.values().next().value
        if (first) soundPlayedIds.delete(first)
      }

      // replace 模式：直接替换内容（人味儿处理后）
      if (data.replace) {
        const content = finalizeMoneyActions(ownerId, data.content || current?.content || '')
        const usage = resolveUsage(id, content, data)
        const lastText = emitReplySegments(ownerId, id, content)
        useChatStore.getState().updateMessage(id, {
          metadata: { ...(current?.metadata ?? {}), usage }
        }, ownerId)
        pendingPromptTokensRef.current.delete(id)
        useChatListStore.getState().updateLastMessage(ownerId, lastText.length > 20 ? lastText.slice(0, 20) + '...' : lastText)
        return
      }

      const existingContent = current?.content ?? ''
      
      // 拼接内容并实时去重
      const rawContent = existingContent + data.content
      const newContent = data.isLast ? finalizeMoneyActions(ownerId, deduplicateText(rawContent)) : deduplicateText(rawContent)

      // 分条发送（2.1.1）：流式过程中遇到 [新消息] 就把已完成的一条落成独立消息，
      // 剩余部分开新气泡继续累积，不再挤在一个气泡里
      const markerIdx = data.isLast ? -1 : newContent.indexOf(SPLIT_MARKER)
      if (markerIdx >= 0) {
        const head = newContent.slice(0, markerIdx).trim()
        const tail = newContent.slice(markerIdx + SPLIT_MARKER.length)
        if (!head) {
          useChatStore.getState().updateMessage(id, { content: tail, status: 'sending' }, ownerId)
          return
        }
        useChatStore.getState().updateMessage(id, {
          content: finalizeMoneyActions(ownerId, head),
          status: 'sent'
        }, ownerId)
        const nextId = useChatStore.getState().addMessage({
          role: 'assistant',
          content: tail,
          type: 'text',
          characterId: ownerId
        })
        const pending = pendingPromptTokensRef.current.get(id)
        if (pending !== undefined) pendingPromptTokensRef.current.set(nextId, pending)
        assistantIdRef.current = nextId
        useChatStore.getState().updateMessage(nextId, { status: 'sending' }, ownerId)
        return
      }

      if (!data.isLast) {
        useChatStore.getState().updateMessage(id, {
          content: newContent,
          status: 'sending'
        }, ownerId)
        return
      }

      // 最后一个碎片：分条拆分后写回，更新归属角色的聊天列表 lastMessage
      const lastText = emitReplySegments(ownerId, id, newContent)
      useChatStore.getState().updateMessage(id, {
        metadata: {
          ...(current?.metadata ?? {}),
          usage: resolveUsage(id, newContent, data)
        }
      }, ownerId)
      pendingPromptTokensRef.current.delete(id)
      useChatListStore.getState().updateLastMessage(ownerId, lastText.length > 20 ? lastText.slice(0, 20) + '...' : lastText)
    }

    window.electronAPI.on('chat:chunk', handleChunk)

    return () => {
      window.electronAPI?.off('chat:chunk', handleChunk)
    }
  }, []) // 空依赖，只注册一次

  const sendMessage = async (content: string, quoteMessageId?: string): Promise<boolean> => {
    // 审计修复：用 getState() 实时读锁，不用渲染闭包里的旧 isLoading。
    // 同一帧内两次点击时闭包值都是 false，原实现会连发两条并让 chunk 串台。
    if (!content.trim() || useChatStore.getState().isLoading) return false
    // 立即同步置位，第二次调用在同一个 tick 内就能看到锁
    setLoading(true)

    // 会话 id 与 currentCharacterId 正常是同一个；以会话为准，保证人设、模型、
    // 记忆、消息归属落在同一个角色上。
    const charId =
      useChatSessionStore.getState().currentSession?.id
      || useChatStore.getState().currentCharacterId
      || DEFAULT_CHAR.id

    // 只拉一次角色列表，provider/model/persona 全从这里取（原先每发一条要拉两次）
    let provider = DEFAULT_CHAR.provider
    let model = DEFAULT_CHAR.model
    let apiKey = ''
    let baseUrl = ''
    let persona = ''
    let personaCharName = ''
    let promptPacks: string[] = []
    let configError = ''

    try {
      const charList = await loadCharacterConfigList()
      const charConfig = charList.find((item) => item.id === charId)
      if (charConfig) {
        if (charConfig.provider) provider = charConfig.provider as string
        if (charConfig.model) model = charConfig.model as string
        if (charConfig.apiKey) apiKey = charConfig.apiKey as string
        if (charConfig.baseUrl) baseUrl = charConfig.baseUrl as string
        if (charConfig.persona) persona = charConfig.persona as string
        if (charConfig.name) personaCharName = charConfig.name as string
        if (Array.isArray(charConfig.promptPacks)) {
          promptPacks = charConfig.promptPacks.filter(
            (id): id is string => typeof id === 'string'
          )
        }
      }
    } catch (error) {
      // 读不到角色配置时不能用默认 key 盲发，否则用户只会看到误导性的 401。
      configError = '角色配置读取失败，请检查角色设置后重试'
      console.warn('[chat] character:list failed:', error)
    }

    if (configError) {
      // 不落用户消息：保留输入框内容，修好配置可以直接重发
      const errorId = addMessage({ role: 'assistant', content: '', type: 'text', characterId: charId })
      updateMessage(errorId, { content: configError, status: 'error', error: configError }, charId)
      updateLastMessage(charId, configError)
      setLoading(false)
      return false
    }

    // 1.1.0 人格补丁：人设 → 该角色启用的包（按 order）→ 基础规则（永远最后）。
    // 没有启用任何包时输出与 1.0.9 完全一致。
    // 2.2.14：地区识别——{{location}} 注入当前位置（手动城市优先，否则 IP 归属地）。
    // 只在启用的提示词包里出现 {{location}} 时才解析，避免无谓的网络请求。
    let locationText = ''
    if (resolvePromptPacks(promptPacks).some((pack) => (pack.rules || '').includes('{{location}}'))) {
      locationText = (await resolveUserLocation()).text
    }
    persona = assemblePersona(persona, resolvePromptPacks(promptPacks), {
      char: personaCharName,
      user: useUserStore.getState().name || '',
      time: new Date(),
      location: locationText
    }).text

    // 1.5.1：告知 AI 红包/转账标记约定 —— 想发就在回复里写标记，系统转成卡片消息
    persona +=
      '\n\n【红包/转账标记】想给对方发红包或转账时，在回复文本里写标记即可：' +
      '[[红包|金额|祝福语]]（普通红包）或 [[转账|金额|留言]]。金额单位元（0.01~9999.99，两位小数内），' +
      '祝福语/留言 30 字以内。标记会被系统转成红包卡片，不出现在文字里。仅在合适的时机偶尔使用，不要每条都发。'

    // 1.6.0：告知 AI 内置表情标记 —— [表情|中文名] 会转成跟在文字后面的动图表情
    persona +=
      '\n\n【内置表情】想在文字后面加表情时写 [表情|表情名]，系统会转成动图表情跟在文字后面。' +
      '也可以直接写 [害羞] 这类 [表情名] 简写，系统同样会转成动图表情。' +
      '表情名用中文（如 嘿嘿、哈哈、大笑、抱抱、发财、困、睡着了、好崇拜哦、滑稽、含泪的笑脸' +
      '等，共 60 个）。仅在合适的情绪处偶尔用一个，不要堆砌。注意：表情名必须是上面这类常见情绪词，' +
      '系统不认识的名字（如「嗔怪」）会被直接丢弃，不要自造表情名。'

    // 2.1.1：分条发送 —— 用户要求「每个问题各发一条/逐条发」时，用 [新消息] 分隔
    persona +=
      '\n\n【分条发送】当对方明确要求「每个问题各发一条」「逐条发」「分开发」时，' +
      '把你的话拆成多条独立消息，相邻两条之间写 [新消息]，系统会拆成多条消息逐条发出。' +
      '没被要求时不要用。'

    // 2.1.1：称呼规则 —— 用户名（如单字「1」）被插进句中导致读起来突兀
    const userNameForRule = useUserStore.getState().name || ''
    if (userNameForRule) {
      persona +=
        '\n\n【称呼规则】称呼对方「' + userNameForRule + '」时只放在句首或句尾当称呼用，' +
        '不要把名字插进句子中间。'
    }

    // 2.1.3：篇幅与真话 —— 实测「写1000字故事」被 100 字基础规则按住变成敷衍片段，
    // 还出现「说写好了其实没发」的假称完成；这里显式覆盖：用户要求的篇幅优先、说到做到
    persona +=
      '\n\n【篇幅与真话】对方明确要求字数、篇幅或完整作品（如「写1000字」「写个完整故事」）时，' +
      '以对方的要求为准，认真写全写够，不要以「太长了」为由打折扣、只给片段。' +
      '对方的要求是真实需求；没做到的事不要说做到了，没写完就说没写完，绝不假称已完成。'

    // 更新聊天列表的 lastMessage 为用户消息
    updateLastMessage(charId, content.length > 20 ? content.slice(0, 20) + '...' : content)

    // 构建引用元数据 — 直接从 messagesByCharacter 查找，确保切换角色后也能找到
    const quoteMeta: Record<string, unknown> | undefined = quoteMessageId
      ? (() => {
          const state = useChatStore.getState()
          const charMessages = state.messagesByCharacter[charId] || []
          const quotedMsg = charMessages.find((m) => m.id === quoteMessageId)
          return quotedMsg && quotedMsg.content
            ? {
                quotedMessageId: quotedMsg.id,
                quotedContent: quotedMsg.content,
                quotedRole: quotedMsg.role
              }
            : undefined
        })()
      : undefined

    // 先取 history，再 addMessage，避免 history 包含当前用户消息。
    // 2.2.13：两档删除都让消息退出 AI 上下文——「仅隐藏」保留本地记录可恢复但不再发给模型，
    // 「彻底删除」直接从记录移除；token 估算同步用可见消息，口径与请求一致。
    const history = buildHistory(
      useChatStore.getState().getVisibleMessages(charId),
      summaryAsHistoryEntry(loadCompressed(charId))
    )

    // 服务商不回传 usage 时，用（人设 + 历史 + 本条）估算输入 token
    const promptEstimate = estimateMessagesTokens([
      { role: 'system', content: persona },
      ...history.map((item) => ({
        role: String(item.role ?? ''),
        content: String(item.content ?? '')
      })),
      { role: 'user', content }
    ])

    addMessage({
      role: 'user',
      content,
      type: 'text',
      metadata: quoteMeta,
      characterId: charId
    })

    const assistantId = addMessage({
      role: 'assistant',
      content: '',
      type: 'text',
      characterId: charId
    })
    assistantIdRef.current = assistantId
    pendingPromptTokensRef.current.set(assistantId, promptEstimate)

    try {
      const result = await window.electronAPI?.invoke('chat:send', {
        content,
        characterId: charId,
        provider,
        model,
        apiKey,
        baseUrl,
        history,
        persona,
        quoteContent: quoteMeta?.quotedContent as string | undefined,
        userName: useUserStore.getState().name || undefined,
        // 打字速度三档（standard/fast/instant），由后端控制逐段投递节奏
        typingPace: useUIStore.getState().typingPace
      })

      const response = result as {
        success: boolean
        data?: { content: string; model: string }
        error?: string
      }

      if (!response?.success) {
        // 解析具体错误原因
        let errorMsg = '消息发送失败，请重试'
        const err = response?.error || ''
        const lower = err.toLowerCase()
        if (err.includes('401') || err.includes('Unauthorized')) {
          errorMsg = 'API Key 无效或已过期，请检查角色配置'
        } else if (err.includes('402') || lower.includes('insufficient') || lower.includes('balance') || lower.includes('quota')) {
          // 余额不足是最高频的「看起来像程序坏了」的报错，必须说人话
          errorMsg = '账户余额不足或额度用尽，请到模型服务商后台充值后重试'
        } else if (err.includes('429') || lower.includes('rate')) {
          errorMsg = '请求过于频繁，请稍后再试'
        } else if (lower.includes('context_length') || lower.includes('maximum context') || err.includes('413')) {
          errorMsg = '对话超出了模型上下文长度，试试清理一些较早的聊天记录'
        } else if (err.includes('404') || lower.includes('model_not_found') || lower.includes('does not exist')) {
          errorMsg = '模型不存在或不可用，请检查角色设置里的模型名称'
        } else if (err.includes('timeout') || err.includes('超时')) {
          errorMsg = 'AI 响应超时，请稍后再试'
        } else if (err.includes('500') || err.includes('502') || err.includes('503')) {
          // 服务端 5xx 的原因千差万别（模型名不支持、余额、网关报错…），
          // 只回一句「服务不可用」用户无从下手，这里把上游原始报错截一段带上。
          const detail = err.replace(/^API 调用失败:\s*/, '').slice(0, 160)
          errorMsg = `AI 服务暂时不可用（${detail}）`
        } else if (err.includes('fetch failed') || err.includes('network')) {
          errorMsg = '网络连接失败，请检查网络'
        } else if (err.includes('模型返回为空')) {
          errorMsg = '模型这次没有返回正文：可能触发了内容审核、额度不足，或该模型不支持当前接口，换个模型或稍后重试'
        } else if (err) {
          errorMsg = `发送失败: ${err.slice(0, 80)}`
        }
        updateMessage(assistantId, {
          content: errorMsg,
          status: 'error',
          error: response?.error
        }, charId)
        updateLastMessage(charId, errorMsg)
      }
    } catch (error) {
      updateMessage(assistantId, {
        content: '网络连接异常，请检查网络后重试',
        status: 'error',
        error: error instanceof Error ? error.message : '未知错误'
      }, charId)
      updateLastMessage(charId, '网络连接异常')
    } finally {
      setLoading(false)
      assistantIdRef.current = null
      pendingPromptTokensRef.current.delete(assistantId)
    }
    return true
  }

  const sendEmojiMessage = (emojiId: string, filePath: string): void => {
    const charId = useChatStore.getState().currentCharacterId || DEFAULT_CHAR.id

    // 更新聊天列表的 lastMessage
    updateLastMessage(charId, '[表情包]')

    // 添加表情包消息
    addMessage({
      role: 'user',
      content: `[emoji:${emojiId}]`,
      type: 'emoji',
      metadata: { emojiId, filePath, characterId: charId }
    })
  }

  // 1.5.1 发红包/转账：消息进流（留痕可回看），用户侧发送即记支出（仅供娱乐）
  const sendRedPacketMessage = (meta: RedPacketMeta): void => {
    const charId = useChatStore.getState().currentCharacterId || DEFAULT_CHAR.id
    updateLastMessage(charId, meta.kind === 'transfer' ? '[转账]' : '[红包]')
    addMessage({
      role: 'user',
      content: meta.kind === 'transfer' ? '[转账]' : '[红包]',
      type: 'red_packet',
      metadata: { ...(meta as unknown as Record<string, unknown>), characterId: charId },
      characterId: charId
    })
    void useLedgerStore.getState().record({
      direction: 'expense',
      kind: meta.kind === 'lucky' ? 'lucky' : meta.kind === 'transfer' ? 'transfer' : 'red_packet',
      amountCents: Math.round(meta.amount * 100),
      note: meta.kind === 'transfer' ? '转出' : meta.kind === 'lucky' ? '发出手气红包' : '发出红包'
    })
  }

  return { messages, isLoading, sendMessage, sendEmojiMessage, sendRedPacketMessage, clearMessages }
}
