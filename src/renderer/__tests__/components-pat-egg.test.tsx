// 碰一碰彩蛋集成测试：双击头像 → 用户碰一碰 + 对方按随机数碰回来/掉彩蛋/无反应。
// 注意：chatStore 消息 id 也用 Math.random 生成，随机数按「id → roll → id」链式注入，
// 保证消息 id 唯一、彩蛋掷点可控；每个用例前彻底重置 store，杜绝跨用例累积。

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

function setupSession(): Message {
  const message: Message = {
    id: 'm-1',
    characterId: 'c1',
    role: 'assistant',
    content: '你好呀',
    type: 'text',
    timestamp: 1_700_000_000_000,
    status: 'sent'
  }
  useChatSessionStore.setState({
    currentSession: { id: 'c1', name: '小薇', avatar: '🌸', online: true }
  })
  // 完全重置：messagesByCharacter 不重置的话，上个用例的消息会累积进本用例
  useChatStore.setState({
    messages: [message],
    messagesByCharacter: { c1: [message] },
    currentCharacterId: 'c1',
    isLoading: false
  })
  return message
}

/** 注入随机数：两次 id 生成用 0.51/0.52 保证 id 不撞，中间一次是彩蛋掷点 */
function mockRoll(roll: number): void {
  vi.spyOn(Math, 'random')
    .mockReturnValueOnce(0.51)
    .mockReturnValueOnce(roll)
    .mockReturnValueOnce(0.52)
    .mockReturnValue(0.53)
}

describe('碰一碰（双击头像）', () => {
  it('固定随机数 0.01（原彩蛋区间）：对方碰回来，不再掉彩蛋', () => {
    mockRoll(0.01)
    setupSession()
    const { container } = render(<ChatWindow />)
    fireEvent.doubleClick(container.querySelector('.message-avatar') as HTMLElement)

    const messages = useChatStore.getState().messages
    expect(messages).toHaveLength(3)
    expect(messages[1].content).toBe('你碰了碰小薇的小脑袋')
    expect(messages[2].type).toBe('pat')
    expect(messages[2].content).toBe('小薇碰了碰你的小脑袋')
    expect(messages[2].content).not.toContain('彩蛋')
  })

  it('固定随机数 0.3：对方碰回来一条碰一碰消息', () => {
    mockRoll(0.3)
    setupSession()
    const { container } = render(<ChatWindow />)
    fireEvent.doubleClick(container.querySelector('.message-avatar') as HTMLElement)

    const messages = useChatStore.getState().messages
    expect(messages).toHaveLength(3)
    expect(messages[2].type).toBe('pat')
    expect(messages[2].content).toBe('小薇碰了碰你的小脑袋')
  })

  it('固定随机数 0.9：只记录用户碰一碰，无回复', () => {
    mockRoll(0.9)
    setupSession()
    const { container } = render(<ChatWindow />)
    fireEvent.doubleClick(container.querySelector('.message-avatar') as HTMLElement)

    const messages = useChatStore.getState().messages
    expect(messages).toHaveLength(2)
    expect(messages[1].content).toBe('你碰了碰小薇的小脑袋')
  })
})
