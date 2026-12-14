// src/renderer/services/character.ts
// 角色数据的唯一入口：拉取列表、生成人设、预载历史、和聊天列表对齐。
// 背景：ChatList 与 CharacterSelector 各自实现过一套「拉列表 + 造会话」，
// 字段和副作用逐渐分叉（一处在创建时忘了生成 persona，角色名进不了 system prompt）。

import { useChatListStore } from '../stores/chatListStore'
import { useChatStore, sanitizeLoadedMessages, type Message } from '../stores/chatStore'

export interface CharacterRecord {
  id: string
  name: string
  avatar?: string
  persona?: string
  traits?: string[]
  catchphrase?: string
  provider?: string
  model?: string
  apiKey?: string
  baseUrl?: string
  [key: string]: unknown
}

/** 拉取角色列表；IPC 失败返回 null（区别于「确实没有角色」的空数组）。 */
export async function fetchCharacters(): Promise<CharacterRecord[] | null> {
  try {
    const raw = await window.electronAPI?.invoke('character:list')
    if (!Array.isArray(raw)) return null
    return raw.filter(
      (item): item is CharacterRecord =>
        !!item && typeof item.id === 'string' && typeof item.name === 'string'
    )
  } catch (error) {
    console.warn('[character] character:list failed:', error)
    return null
  }
}

interface PersonaDraft {
  name: string
  traits: string[]
  catchphrase?: string
  speechStyle?: string
  background?: string
  customPersona?: string
}

/** 生成人设文本：保证角色名进 prompt，并带上被统一过的聊天规则。 */
export function buildPersona({
  name,
  traits,
  catchphrase,
  speechStyle,
  background,
  customPersona
}: PersonaDraft): string {
  const parts: string[] = []
  parts.push(`你是${name}，一个${traits.length ? traits.join('、') : '温柔体贴'}的恋人。`)

  if (catchphrase) {
    parts.push(`你的口头禅是"${catchphrase}"。`)
  }
  if (speechStyle) {
    parts.push(`\n## 说话风格\n${speechStyle}`)
  }
  if (background) {
    parts.push(`\n## 背景故事\n${background}`)
  }
  if (customPersona && customPersona.trim()) {
    parts.push(`\n## 行为规则\n${customPersona.trim()}`)
  }

  parts.push(`\n## 基础规则
1. 保持角色一致性，不要出戏
2. 回复自然，像真人聊天
3. 可以用表情、语气词、叠字
4. 不要暴露自己是AI
5. 回复自然简短，通常不超过100字；但对方明确要求字数、篇幅或完整作品时（如写1000字、写个故事），按对方要求的篇幅写全写够
6. 对方的要求是真实需求；说到做到，没做到就说没做到，绝不假称已完成`)

  return parts.join('\n')
}

export function formatClock(timestamp: number): string {
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`
}

/** 把某个角色的历史读进 store，返回消息列表（失败返回空数组，不抛）。 */
export async function primeHistory(characterId: string): Promise<Message[]> {
  try {
    const result = (await window.electronAPI?.invoke('chat:history', { characterId })) as
      | { success?: boolean; data?: Message[] }
      | null
    const list =
      result?.success && Array.isArray(result.data)
        ? sanitizeLoadedMessages(result.data, characterId)
        : []
    if (list.length) {
      useChatStore.setState((state) => ({
        messagesByCharacter: { ...state.messagesByCharacter, [characterId]: list },
        messages: state.currentCharacterId === characterId ? list : state.messages
      }))
    }
    return list
  } catch (error) {
    console.warn('[character] chat:history failed:', characterId, error)
    return []
  }
}

/**
 * 拉取角色列表 → 预载各角色最近一条消息 → 和聊天列表对齐。
 * 返回角色列表，调用方可以继续决定选中哪个会话。
 */
export async function loadCharactersAndSessions(): Promise<CharacterRecord[]> {
  const characters = await fetchCharacters()
  // 读取失败时不要拿空列表去同步会话，否则一次 IPC 抖动会把聊天列表清空
  if (!characters) return []
  const chatList = useChatListStore.getState()
  chatList.syncWithCharacters(characters)

  const histories = await Promise.all(
    characters.map(async (character) => [character.id, await primeHistory(character.id)] as const)
  )
  for (const [id, list] of histories) {
    if (!list.length) continue
    const last = list[list.length - 1]
    const text = (last.content || '').trim()
    if (text) {
      chatList.primeSession(id, text.length > 24 ? `${text.slice(0, 24)}…` : text, formatClock(last.timestamp))
    }
  }
  return characters
}
