// 角色详情编辑回归：模型 / API Key / 名字改完要真的落库，并且同步列表与当前会话。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ContactDetail } from '../components/contacts/ContactDetail'
import { useContactStore } from '../stores/contactStore'
import { useChatListStore } from '../stores/chatListStore'
import { useChatSessionStore } from '../stores/chatSessionStore'
import { invalidateCharacterConfigCache } from '../hooks/useChat'

const character = {
  id: 'char-a',
  name: '小甲',
  avatar: '🌸',
  provider: 'deepseek',
  model: 'deepseek-chat',
  apiKey: 'sk-old-key-123456',
  baseUrl: 'https://api.deepseek.com/v1',
  traits: ['温柔', '体贴'],
  catchphrase: '嗯嗯~',
  persona: '你是小甲，一个温柔的恋人。'
}

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))

function installBridge(): void {
  Object.assign(window, {
    electronAPI: {
      invoke: mocks.invoke,
      send: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
      minimize: vi.fn(),
      maximize: vi.fn(),
      close: vi.fn()
    }
  })
}

beforeEach(() => {
  invalidateCharacterConfigCache()
  mocks.invoke.mockReset()
  mocks.invoke.mockImplementation(async (channel: string, payload?: unknown) => {
    if (channel === 'character:list') return [character]
    if (channel === 'character:update') {
      const updates = (payload as { updates?: Record<string, unknown> })?.updates ?? {}
      return { ...character, ...updates }
    }
    if (channel === 'avatar:load') return { success: false }
    return null
  })
  installBridge()

  useContactStore.setState({ selectedContactId: 'char-a' })
  useChatListStore.setState({
    sessions: [
      { id: 'char-a', name: '小甲', avatar: '🌸', lastMessage: '', time: '', unread: 0, online: true, pinned: false, avatarVersion: 0 }
    ]
  })
  useChatSessionStore.setState({
    currentSession: { id: 'char-a', name: '小甲', avatar: '🌸', online: true }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('角色详情编辑', () => {
  it('改名 + 换模型 + 换 Key 后状态与列表同步', async () => {
    render(<ContactDetail />)
    await waitFor(() => expect(screen.getByText('deepseek-chat')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: '编辑资料' }))

    fireEvent.change(screen.getByPlaceholderText('对方叫什么'), { target: { value: '小乙' } })
    fireEvent.change(screen.getByPlaceholderText('sk-...'), { target: { value: '  sk-new-key  ' } })
    fireEvent.change(screen.getByPlaceholderText('如：温柔,体贴,爱撒娇'), {
      target: { value: '傲娇, 嘴硬' }
    })

    // 模型改用可搜索下拉（ModelPicker）：点开触发器 → 点选项
    fireEvent.click(screen.getByRole('button', { name: /deepseek-chat/ }))
    fireEvent.click(screen.getByRole('option', { name: 'deepseek-reasoner' }))

    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      const call = mocks.invoke.mock.calls.find(([channel]) => channel === 'character:update')
      expect(call).toBeTruthy()
      const payload = call![1] as { id: string; updates: Record<string, unknown> }
      expect(payload.id).toBe('char-a')
      expect(payload.updates.name).toBe('小乙')
      expect(payload.updates.model).toBe('deepseek-reasoner')
      // 前后空格要去掉，否则 key 带上空格会 401
      expect(payload.updates.apiKey).toBe('sk-new-key')
      expect(payload.updates.traits).toEqual(['傲娇', '嘴硬'])
      // 非自定义商家必须回落到官方 baseUrl，不能把上一个商家的地址留着
      expect(payload.updates.baseUrl).toBe('https://api.deepseek.com/v1')
    })

    // 人设里写死了旧名字，改名时要一起替换，否则模型继续自称小甲
    const updateCall = mocks.invoke.mock.calls.find(([channel]) => channel === 'character:update')!
    expect((updateCall[1] as { updates: { persona: string } }).updates.persona).toBe(
      '你是小乙，一个温柔的恋人。'
    )

    await waitFor(() => {
      expect(useChatListStore.getState().sessions[0].name).toBe('小乙')
      expect(useChatSessionStore.getState().currentSession?.name).toBe('小乙')
    })

    // 编辑态收起来，回到只读视图
    await waitFor(() => expect(screen.getByRole('button', { name: '编辑资料' })).toBeTruthy())
  })

  it('名字为空时不发请求并给出提示', async () => {
    render(<ContactDetail />)
    await waitFor(() => expect(screen.getByText('deepseek-chat')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '编辑资料' }))
    fireEvent.change(screen.getByPlaceholderText('对方叫什么'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('名字不能为空'))
    expect(mocks.invoke.mock.calls.some(([channel]) => channel === 'character:update')).toBe(false)
  })

  it('清空 Key 时传 null，而不是空字符串', async () => {
    render(<ContactDetail />)
    await waitFor(() => expect(screen.getByText('deepseek-chat')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '编辑资料' }))
    fireEvent.change(screen.getByPlaceholderText('sk-...'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      const call = mocks.invoke.mock.calls.find(([channel]) => channel === 'character:update')
      expect((call![1] as { updates: { apiKey: unknown } }).updates.apiKey).toBeNull()
    })
  })
})
