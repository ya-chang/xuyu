// 碰一碰集成测试（2.1.2 语义）：双击对方头像只出「你碰了碰对方」；双击自己头像只出
// 「我自己碰了碰我自己的」；对方回碰不再是双击对方的副作用（原行为是 bug）。
// 「AI 随机碰回来」为留桩（maybeAiPatBack），当前恒不触发。
// 注意：chatStore 消息 id 用 Math.random 生成，随机数链式注入保证 id 不撞；
// 每个用例前彻底重置 store，杜绝跨用例累积。

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { ChatWindow } from '../components/layout/ChatWindow'
import { useChatStore, type Message } from '../stores/chatStore'
import { useChatSessionStore } from '../stores/chatSessionStore'

const invoke = vi.fn()

beforeEach(() => {
  vi.restoreAllMocks()
  invoke.mockReset()
  invoke.mockResolvedValue(null)
  // jsdom 没有 scrollIntoView，ChatWindow 自动滚动会炸（与 components-chat.test.tsx 同款兜底）
  Element.prototype.scrollIntoView = vi.fn()
  window.electronAPI = {
    invoke,
    send: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    minimize: vi.fn(),
    maximize: vi.fn(),
    close: vi.fn()
  }
})

function setupSession(withUserMessage = false): Message {
  const message: Message = {
    id: 'm-1',
    characterId: 'c1',
    role: 'assistant',
    content: '你好呀',
    type: 'text',
    timestamp: 1_700_000_000_000,
    status: 'sent'
  }
  const messages = [message]
  if (withUserMessage) {
    messages.push({
      id: 'm-2',
      characterId: 'c1',
      role: 'user',
      content: '在吗',
      type: 'text',
      timestamp: 1_700_000_001_000,
      status: 'sent'
    })
  }
  useChatSessionStore.setState({
    currentSession: { id: 'c1', name: '小薇', avatar: '🌸', online: true }
  })
  // 完全重置：messagesByCharacter 不重置的话，上个用例的消息会累积进本用例
  useChatStore.setState({
    messages,
    messagesByCharacter: { c1: messages },
    currentCharacterId: 'c1',
    isLoading: false
  })
  return message
}

/** 注入随机数：id 生成不撞即可（2.1.2 起碰一碰本身不再掷随机数） */
function mockRandom(): void {
  vi.spyOn(Math, 'random')
    .mockReturnValueOnce(0.51)
    .mockReturnValueOnce(0.52)
    .mockReturnValue(0.53)
}

describe('碰一碰（双击头像）', () => {
  it('双击对方头像只出「你碰了碰对方」，不再触发对方回碰', () => {
    mockRandom()
    setupSession()
    const { container } = render(<ChatWindow />)
    fireEvent.doubleClick(container.querySelector('.message-avatar') as HTMLElement)

    const messages = useChatStore.getState().messages
    expect(messages).toHaveLength(2)
    expect(messages[1].type).toBe('pat')
    expect(messages[1].content).toBe('你碰了碰小薇的小脑袋')
  })

  it('双击对方头像在低随机数下也不回碰（原 0.01 彩蛋/回碰区间已关闭）', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.01)
    setupSession()
    const { container } = render(<ChatWindow />)
    fireEvent.doubleClick(container.querySelector('.message-avatar') as HTMLElement)

    const messages = useChatStore.getState().messages
    expect(messages).toHaveLength(2)
    expect(messages[1].content).toBe('你碰了碰小薇的小脑袋')
    expect(messages.some((m) => m.content.includes('小薇碰了碰你'))).toBe(false)
  })

  it('双击自己头像只出「我自己碰了碰我自己的」，桩不触发', () => {
    mockRandom()
    setupSession(true)
    const { container } = render(<ChatWindow />)
    const avatars = container.querySelectorAll('.message-avatar')
    fireEvent.doubleClick(avatars[avatars.length - 1] as HTMLElement)

    const messages = useChatStore.getState().messages
    expect(messages).toHaveLength(3)
    expect(messages[2].type).toBe('pat')
    expect(messages[2].content).toBe('我自己碰了碰我自己的小脑袋')
    expect(messages.some((m) => m.content.includes('小薇碰了碰你'))).toBe(false)
  })
})
