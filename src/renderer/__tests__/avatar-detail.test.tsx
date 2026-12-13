// 头像点开角色详情（1.7.0）：
// 对方头像单击 → 打开角色详情页（通讯录对象详情），双击仍是碰一碰；
// 标题栏头像也可点开详情。单击延迟 220ms 等双击，两个手势才不打架。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, waitFor } from '@testing-library/react'
import { MessageBubble } from '../components/chat/MessageBubble'
import { TitleBar } from '../components/layout/TitleBar'
import { ChatWindow } from '../components/layout/ChatWindow'
import { useChatStore, type Message } from '../stores/chatStore'
import { useChatSessionStore } from '../stores/chatSessionStore'
import { useUIStore } from '../stores/uiStore'
import { useContactStore } from '../stores/contactStore'

const invoke = vi.fn()

beforeEach(() => {
  vi.restoreAllMocks()
  invoke.mockReset()
  invoke.mockResolvedValue(null)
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
  useUIStore.setState({ currentView: 'chat', showThinking: true, detailReturnView: 'contacts' })
  useContactStore.setState({ selectedContactId: null })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('消息头像单击开详情 / 双击碰一碰', () => {
  it('单击对方头像，220ms 后打开角色详情回调', async () => {
    const onAvatarClick = vi.fn()
    const { container } = render(
      <MessageBubble
        id="a1"
        role="assistant"
        content="你好呀"
        time="12:00"
        status="sent"
        avatar="🌸"
        onAvatarClick={onAvatarClick}
      />
    )
    fireEvent.click(container.querySelector('.message-avatar') as HTMLElement)
    expect(onAvatarClick).not.toHaveBeenCalled()
    await waitFor(() => expect(onAvatarClick).toHaveBeenCalledTimes(1), { timeout: 1000 })
  })

  it('双击对方头像走碰一碰，不触发详情', async () => {
    const onAvatarClick = vi.fn()
    const onPat = vi.fn()
    const { container } = render(
      <MessageBubble
        id="a2"
        role="assistant"
        content="你好呀"
        time="12:00"
        status="sent"
        avatar="🌸"
        onAvatarClick={onAvatarClick}
        onPat={onPat}
      />
    )
    fireEvent.doubleClick(container.querySelector('.message-avatar') as HTMLElement)
    expect(onPat).toHaveBeenCalledTimes(1)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(onAvatarClick).not.toHaveBeenCalled()
  })

  it('用户自己的头像仍是点击上传，不触发详情', () => {
    const onAvatarClick = vi.fn()
    const { container } = render(
      <MessageBubble
        id="a3"
        role="user"
        content="我说的话"
        time="12:00"
        status="sent"
        onAvatarClick={onAvatarClick}
      />
    )
    fireEvent.click(container.querySelector('.message-avatar') as HTMLElement)
    expect(onAvatarClick).not.toHaveBeenCalled()
  })

  it('双击自己的头像走碰一碰 self 分支（2.1.1）', () => {
    const onPat = vi.fn()
    const { container } = render(
      <MessageBubble
        id="a4"
        role="user"
        content="我说的话"
        time="12:00"
        status="sent"
        onPat={onPat}
      />
    )
    fireEvent.doubleClick(container.querySelector('.message-avatar') as HTMLElement)
    expect(onPat).toHaveBeenCalledTimes(1)
    expect(onPat).toHaveBeenCalledWith(expect.any(String), '', true)
  })
})

describe('标题栏头像', () => {
  it('点击标题栏头像触发打开详情', () => {
    const onOpenDetail = vi.fn()
    render(<TitleBar name="小薇" avatar="🌸" online onOpenDetail={onOpenDetail} />)
    fireEvent.click(document.querySelector('.titlebar__avatar') as HTMLElement)
    expect(onOpenDetail).toHaveBeenCalledTimes(1)
  })
})

describe('聊天页 → 角色详情页联动', () => {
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
    useChatStore.setState({
      messages: [message],
      messagesByCharacter: { c1: [message] },
      currentCharacterId: 'c1',
      isLoading: false
    })
    return message
  }

  it('单击聊天页头像：切到通讯录视图并选中该角色', async () => {
    setupSession()
    const { container } = render(<ChatWindow />)
    fireEvent.click(container.querySelector('.message-avatar') as HTMLElement)
    await waitFor(() => expect(useUIStore.getState().currentView).toBe('contacts'), { timeout: 1000 })
    expect(useContactStore.getState().selectedContactId).toBe('c1')
    expect(useUIStore.getState().detailReturnView).toBe('chat')
  })
})
