// 2.2.13：删除分两档——
//   hideMessages（仅隐藏）：不写盘、不显示、不进 AI 上下文，记录保留可恢复；
//   deleteMessages（彻底删除）：从本地聊天记录移除（写盘），不可恢复；
// 两档都不进 AI 上下文（useChat 发送用 getVisibleMessages）。隐藏清单按角色持久化到 kv。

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

  it('getVisibleMessages 只返回未隐藏的（界面、AI 上下文、token 计数同口径）', () => {
    const { first, second } = addTwo()
    useChatStore.getState().hideMessages([first])
    const visible = useChatStore.getState().getVisibleMessages('c1')
    expect(visible.map((m: Message) => m.id)).toEqual([second])
    // 2.2.13：隐藏只保留在本地记录里（可恢复），但发送请求只用可见消息
    const all = useChatStore.getState().messagesByCharacter.c1 || []
    expect(all.map((m: Message) => m.id)).toEqual([first, second])
    expect(visible.map((m: Message) => m.id)).not.toContain(first)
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

describe('restoreHiddenMessages（恢复已隐藏）', () => {
  it('不传 ids 恢复该角色全部已隐藏消息', () => {
    const { first, second } = addTwo()
    useChatStore.getState().hideMessages([first, second])
    useChatStore.getState().restoreHiddenMessages()
    expect(useChatStore.getState().hiddenIdsByCharacter.c1).toEqual([])
    expect(useChatStore.getState().messages.map((m: Message) => m.id)).toEqual([first, second])
  })

  it('传 ids 只恢复指定几条', () => {
    const { first, second } = addTwo()
    useChatStore.getState().hideMessages([first, second])
    useChatStore.getState().restoreHiddenMessages([first])
    expect(useChatStore.getState().hiddenIdsByCharacter.c1).toEqual([second])
    expect(useChatStore.getState().messages.map((m: Message) => m.id)).toEqual([first])
    expect(kvStore.get('hiddenMsgIds-c1')).toEqual([second])
  })
})

describe('deleteMessages（彻底删除，写盘移除）', () => {
  it('删除后从 store 移除并触发 chat:history 落盘（磁盘上不再有）', () => {
    const { first, second } = addTwo()
    vi.advanceTimersByTime(600)

    useChatStore.getState().deleteMessages([first])
    vi.advanceTimersByTime(600)
    const writes = mocks.invoke.mock.calls.filter((c) => c[0] === 'chat:history' && c[1]?.messages)
    expect(writes.length).toBeGreaterThan(0)
    const lastWrite = writes[writes.length - 1][1]
    expect(lastWrite.messages.map((m: Message) => m.id)).toEqual([second])
  })

  it('彻底删除同时清掉隐藏清单里的对应 id', () => {
    const { first, second } = addTwo()
    useChatStore.getState().hideMessages([first])
    useChatStore.getState().deleteMessages([first])
    expect(useChatStore.getState().hiddenIdsByCharacter.c1).toEqual([])
    expect(kvStore.get('hiddenMsgIds-c1')).toEqual([])
    expect(useChatStore.getState().messages.map((m: Message) => m.id)).toEqual([second])
  })

  it('删除后进 AI 上下文的 getVisibleMessages 里不再有被删消息', () => {
    const { first, second } = addTwo()
    useChatStore.getState().deleteMessages([first])
    const visible = useChatStore.getState().getVisibleMessages('c1')
    expect(visible.map((m: Message) => m.id)).toEqual([second])
    expect(useChatStore.getState().messagesByCharacter.c1.map((m: Message) => m.id)).toEqual([second])
  })
})
