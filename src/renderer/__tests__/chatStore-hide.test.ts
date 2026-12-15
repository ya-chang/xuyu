// 2.1.3：删除 = 只消除前端显示。hideMessages 不写盘（聊天记录文件原样保留），
// 隐藏消息不进列表、不进 AI 上下文，隐藏清单按角色持久化到 kv。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore, type Message } from '../stores/chatStore'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn()
}))

const kvStore = new Map<string, unknown>()

beforeEach(() => {
  vi.useFakeTimers()
  kvStore.clear()
  mocks.invoke.mockReset()
  mocks.invoke.mockImplementation(async (channel: string, ...args: unknown[]) => {
    if (channel === 'kv:get') return kvStore.get(args[0] as string) ?? null
    if (channel === 'kv:set') {
      kvStore.set(args[0] as string, args[1])
      return true
    }
    if (channel === 'chat:history') return { success: true }
    return { success: true }
  })
  Object.assign(window, { electronAPI: { invoke: mocks.invoke } })
  useChatStore.setState({
    messagesByCharacter: {},
    messages: [],
    currentCharacterId: 'c1',
    isLoading: false,
    hiddenIdsByCharacter: {}
  })
})

afterEach(() => {
  vi.useRealTimers()
})

const addTwo = (): { first: string; second: string } => {
  const first = useChatStore.getState().addMessage({ role: 'user', content: '甲', type: 'text', characterId: 'c1' })
  const second = useChatStore.getState().addMessage({ role: 'assistant', content: '乙', type: 'text', characterId: 'c1' })
  return { first, second }
}

describe('hideMessages（前端隐藏，落盘不动）', () => {
  it('隐藏后不出现在可见列表，但消息数据仍在 store 里', () => {
    const { first } = addTwo()
    useChatStore.getState().hideMessages([first])

    const state = useChatStore.getState()
    expect(state.messages.map((m: Message) => m.id)).not.toContain(first)
    expect(state.messagesByCharacter.c1.map((m: Message) => m.id)).toContain(first)
    expect(state.getVisibleMessages('c1').map((m: Message) => m.id)).not.toContain(first)
  })

  it('隐藏不触发 chat:history 写盘（落盘记录原样保留）', () => {
    const { first } = addTwo()
    vi.advanceTimersByTime(600) // 让 addMessage 的延迟保存先落盘
    const writesBefore = mocks.invoke.mock.calls.filter((c) => c[0] === 'chat:history' && c[1]?.messages).length

    useChatStore.getState().hideMessages([first])
    vi.advanceTimersByTime(600)
    const writesAfter = mocks.invoke.mock.calls.filter((c) => c[0] === 'chat:history' && c[1]?.messages).length
    expect(writesAfter).toBe(writesBefore)
  })

  it('隐藏清单持久化到 kv，重启后继续不显示', async () => {
    const { first } = addTwo()
    useChatStore.getState().hideMessages([first])
    expect(kvStore.get('hiddenMsgIds-c1')).toEqual([first])

    // 模拟重启重载：state 清空后 loadCharacterMessages 回读隐藏清单
    useChatStore.setState({ messagesByCharacter: {}, messages: [], hiddenIdsByCharacter: {} })
    mocks.invoke.mockImplementation(async (channel: string, ...args: unknown[]) => {
      if (channel === 'kv:get') return kvStore.get(args[0] as string) ?? null
      if (channel === 'kv:set') {
        kvStore.set(args[0] as string, args[1])
        return true
      }
      if (channel === 'chat:history') {
        return {
          success: true,
          data: [
            { id: first, role: 'user', content: '甲', type: 'text', timestamp: 1, status: 'sent' },
            { id: 'm2', role: 'assistant', content: '乙', type: 'text', timestamp: 2, status: 'sent' }
          ]
        }
      }
      return { success: true }
    })
    await useChatStore.getState().loadCharacterMessages('c1')
    expect(useChatStore.getState().messages.map((m: Message) => m.id)).toEqual(['m2'])
  })

  it('getVisibleMessages 只返回未隐藏的（前端显示用；AI 上下文另读库里的全部）', () => {
    const { first, second } = addTwo()
    useChatStore.getState().hideMessages([first])
    const visible = useChatStore.getState().getVisibleMessages('c1')
    expect(visible.map((m: Message) => m.id)).toEqual([second])
    // 2.2.11：删除只藏前端显示，库里的全部消息（含隐藏）仍在，AI 上下文照常记得
    const all = useChatStore.getState().messagesByCharacter.c1 || []
    expect(all.map((m: Message) => m.id)).toEqual([first, second])
  })

  it('隐藏是幂等的，重复隐藏不报错、清单不重复', () => {
    const { first } = addTwo()
    useChatStore.getState().hideMessages([first])
    useChatStore.getState().hideMessages([first])
    expect(useChatStore.getState().hiddenIdsByCharacter.c1).toEqual([first])
  })

  it('新消息到达不会把已隐藏的带回来', () => {
    const { first } = addTwo()
    useChatStore.getState().hideMessages([first])
    useChatStore.getState().addMessage({ role: 'user', content: '丙', type: 'text', characterId: 'c1' })
    expect(useChatStore.getState().messages.map((m: Message) => m.id)).not.toContain(first)
    expect(useChatStore.getState().messages.map((m: Message) => m.content)).toContain('丙')
  })
})
