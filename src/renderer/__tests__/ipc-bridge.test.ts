// IPC 桥接层测试：18 个可达通道、':'/'-' → '_' 映射、参数形状、结果包壳、事件与窗口控制。

import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  close: vi.fn(),
  hide: vi.fn()
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    minimize: mocks.minimize,
    toggleMaximize: mocks.toggleMaximize,
    close: mocks.close,
    hide: mocks.hide
  })
}))

import { electronAPI, closeWindowDirectly, hideWindow, setCloseGuard } from '../ipc-bridge'
import { useCloseDialogStore } from '../stores/closeDialogStore'
import { IPC_CHANNELS } from '@shared/ipc-channels'

type ChannelCase = {
  channel: string
  command: string
  args: unknown[]
  payload: unknown
}

const CASES: ChannelCase[] = [
  { channel: IPC_CHANNELS.CHAT_SEND, command: 'chat_send', args: [{ content: '你好' }], payload: { params: { content: '你好' } } },
  { channel: IPC_CHANNELS.CHAT_HISTORY, command: 'chat_history', args: [{ characterId: 'c1' }], payload: { params: { characterId: 'c1' } } },
  { channel: IPC_CHANNELS.CHAT_EXPORT, command: 'chat_export', args: [{ characterId: 'c1', format: 'json' }], payload: { params: { characterId: 'c1', format: 'json' } } },
  { channel: IPC_CHANNELS.CHARACTER_LIST, command: 'character_list', args: [], payload: {} },
  { channel: IPC_CHANNELS.CHARACTER_ACTIVE, command: 'character_active', args: [], payload: {} },
  { channel: IPC_CHANNELS.CHARACTER_CREATE, command: 'character_create', args: [{ name: '小薇' }], payload: { params: { name: '小薇' } } },
  { channel: IPC_CHANNELS.CHARACTER_SWITCH, command: 'character_switch', args: [{ id: 'c1' }], payload: { params: { id: 'c1' } } },
  { channel: IPC_CHANNELS.CHARACTER_UPDATE, command: 'character_update', args: [{ id: 'c1', updates: {} }], payload: { params: { id: 'c1', updates: {} } } },
  { channel: IPC_CHANNELS.CHARACTER_DELETE, command: 'character_delete', args: [{ id: 'c1' }], payload: { params: { id: 'c1' } } },
  { channel: IPC_CHANNELS.SETTINGS_GET, command: 'settings_get', args: [], payload: {} },
  { channel: IPC_CHANNELS.SETTINGS_UPDATE, command: 'settings_update', args: [{ theme: 'dark' }], payload: { updates: { theme: 'dark' } } },
  { channel: IPC_CHANNELS.USER_LOAD_PROFILE, command: 'user_load_profile', args: [], payload: {} },
  { channel: IPC_CHANNELS.USER_SAVE_PROFILE, command: 'user_save_profile', args: [{ name: '小张' }], payload: { params: { name: '小张' } } },
  { channel: IPC_CHANNELS.AVATAR_LOAD, command: 'avatar_load', args: [{ id: 'a1' }], payload: { params: { id: 'a1' } } },
  { channel: IPC_CHANNELS.AVATAR_SAVE, command: 'avatar_save', args: [{ id: 'a1', dataUrl: 'data:image/png;base64,AA' }], payload: { params: { id: 'a1', dataUrl: 'data:image/png;base64,AA' } } },
  { channel: IPC_CHANNELS.KV_GET, command: 'kv_get', args: ['key1'], payload: { key: 'key1' } },
  { channel: IPC_CHANNELS.KV_SET, command: 'kv_set', args: ['key1', 42], payload: { key: 'key1', value: 42 } }
]

beforeEach(() => {
  mocks.invoke.mockImplementation(async () => ({ ok: true }))
  mocks.listen.mockImplementation(async () => vi.fn())
  mocks.minimize.mockImplementation(async () => undefined)
  mocks.toggleMaximize.mockImplementation(async () => undefined)
  mocks.close.mockImplementation(async () => undefined)
  mocks.hide.mockImplementation(async () => undefined)
})

describe('ipc-bridge 通道映射', () => {
  it('声明的 18 个通道全部可达，命令名与参数形状正确', async () => {
    expect(Object.keys(IPC_CHANNELS)).toHaveLength(18)
    // 18 个声明通道里 chat:chunk 是事件通道（只能 on，不能 invoke），其余 17 个可调用。
    expect(CASES).toHaveLength(17)
    expect(IPC_CHANNELS.CHAT_CHUNK).toBe('chat:chunk')

    for (const testCase of CASES) {
      mocks.invoke.mockClear()
      const result = await electronAPI.invoke(testCase.channel, ...testCase.args)
      const wrapped =
        testCase.channel === 'chat:export'
          ? { success: true, path: { ok: true } }
          : ['chat:send', 'chat:history'].includes(testCase.channel)
            ? { success: true, data: { ok: true } }
            : { ok: true }
      expect(result).toEqual(wrapped)
      expect(mocks.invoke).toHaveBeenCalledTimes(1)
      const [command, payload] = mocks.invoke.mock.calls[0] as [string, unknown]
      expect(command, testCase.channel).toBe(testCase.command)
      expect(payload, testCase.channel).toEqual(testCase.payload)
    }
  })

  it("':' 与 '-' 都映射到下划线，userProfile 使用完整 snake_case 覆盖", async () => {
    await electronAPI.invoke('emoji:get-config', 'c1')
    expect(mocks.invoke.mock.calls[0][0]).toBe('emoji_get_config')
    expect(mocks.invoke.mock.calls[0][1]).toEqual({ id: 'c1' })

    mocks.invoke.mockClear()
    await electronAPI.invoke('emoji:update-config', 'c1', { frequencyMode: 'random' })
    expect(mocks.invoke.mock.calls[0][0]).toBe('emoji_update_config')
    expect(mocks.invoke.mock.calls[0][1]).toEqual({ id: 'c1', config: { frequencyMode: 'random' } })

    mocks.invoke.mockClear()
    await electronAPI.invoke('notification:settings-updated', { enabled: true })
    expect(mocks.invoke.mock.calls[0][0]).toBe('notification_settings_updated')

    mocks.invoke.mockClear()
    await electronAPI.invoke('test-notification', { characterName: '小薇' })
    expect(mocks.invoke.mock.calls[0][0]).toBe('test_notification')

    mocks.invoke.mockClear()
    await electronAPI.invoke('user:loadProfile')
    expect(mocks.invoke.mock.calls[0][0]).toBe('user_load_profile')

    mocks.invoke.mockClear()
    await electronAPI.invoke('user:saveProfile', { name: '小张' })
    expect(mocks.invoke.mock.calls[0][0]).toBe('user_save_profile')
  })

  it('chat 三通道把 Rust 返回值包成 Electron 风格 { success, data/path }', async () => {
    mocks.invoke.mockResolvedValueOnce({ id: 'm1', content: '你好' })
    expect(await electronAPI.invoke('chat:send', { content: 'hi' })).toEqual({
      success: true,
      data: { id: 'm1', content: '你好' }
    })

    mocks.invoke.mockResolvedValueOnce([{ role: 'user' }])
    expect(await electronAPI.invoke('chat:history', { characterId: 'c1' })).toEqual({
      success: true,
      data: [{ role: 'user' }]
    })

    mocks.invoke.mockResolvedValueOnce('C:/tmp/聊天记录.txt')
    expect(await electronAPI.invoke('chat:export', { characterId: 'c1' })).toEqual({
      success: true,
      path: 'C:/tmp/聊天记录.txt'
    })

    mocks.invoke.mockResolvedValueOnce({ success: false, error: 'already' })
    expect(await electronAPI.invoke('chat:send', { content: 'hi' })).toEqual({
      success: false,
      error: 'already'
    })
  })

  it('错误分支：chat 通道返回 success=false，其他通道抛出', async () => {
    mocks.invoke.mockRejectedValueOnce(new Error('boom'))
    expect(await electronAPI.invoke('chat:send', { content: 'hi' })).toEqual({
      success: false,
      error: 'boom'
    })

    mocks.invoke.mockRejectedValueOnce(new Error('denied'))
    await expect(electronAPI.invoke('character:list')).rejects.toThrow('denied')
  })

  it('send 为 fire-and-forget，失败不冒泡', async () => {
    mocks.invoke.mockRejectedValueOnce(new Error('ignored'))
    expect(() => electronAPI.send('ping')).not.toThrow()
    await Promise.resolve()
    expect(mocks.invoke).toHaveBeenCalledWith('ping', {})
  })
})

describe('ipc-bridge 事件与窗口控制', () => {
  it('on/off 使用原始事件通道名，回调收到 payload', async () => {
    let handler: ((event: { payload: unknown }) => void) | undefined
    const unlisten = vi.fn()
    mocks.listen.mockImplementationOnce(async (_channel: string, callback: (event: { payload: unknown }) => void) => {
      handler = callback
      return unlisten
    })
    const callback = vi.fn()
    electronAPI.on(IPC_CHANNELS.CHAT_CHUNK, callback)
    await Promise.resolve()
    expect(mocks.listen.mock.calls[0][0]).toBe(IPC_CHANNELS.CHAT_CHUNK)
    handler?.({ payload: { index: 1 } })
    expect(callback).toHaveBeenCalledWith({ index: 1 })

    electronAPI.off('chat:chunk', callback)
    expect(unlisten).toHaveBeenCalledTimes(1)
  })

  it('先 off 后 on 注册完成也能正确释放监听', async () => {
    let resolveListen: ((fn: () => void) => void) | undefined
    const unlisten = vi.fn()
    mocks.listen.mockImplementationOnce(
      () =>
        new Promise<() => void>((resolve) => {
          resolveListen = resolve
        })
    )
    const callback = vi.fn()
    electronAPI.on('notification:show', callback)
    electronAPI.off('notification:show', callback)
    resolveListen?.(unlisten)
    await Promise.resolve()
    await Promise.resolve()
    expect(unlisten).toHaveBeenCalledTimes(1)
  })

  it('三个窗口按钮确实调用 Tauri 窗口 API', async () => {
    // 2.1.1 语义变更：close() 不再直调窗口 close，而是弹三选一选项
    setCloseGuard(null)
    electronAPI.minimize()
    electronAPI.maximize()
    electronAPI.close()
    await Promise.resolve()
    expect(mocks.minimize).toHaveBeenCalledTimes(1)
    expect(mocks.toggleMaximize).toHaveBeenCalledTimes(1)
    expect(mocks.close).toHaveBeenCalledTimes(1)
    setCloseGuard(() => useCloseDialogStore.getState().openDialog())
  })

  it('2.1.1 close() 默认弹出关闭选项，不直接关窗', () => {
    useCloseDialogStore.setState({ open: false })
    electronAPI.close()
    expect(mocks.close).not.toHaveBeenCalled()
    expect(useCloseDialogStore.getState().open).toBe(true)
  })

  it('2.1.1 setCloseGuard(null) 后 close() 放行真关窗', async () => {
    setCloseGuard(null)
    electronAPI.close()
    await Promise.resolve()
    expect(mocks.close).toHaveBeenCalledTimes(1)
    setCloseGuard(() => useCloseDialogStore.getState().openDialog())
  })

  it('2.1.1 closeWindowDirectly 忽略拦截器直接关窗', async () => {
    useCloseDialogStore.setState({ open: false })
    closeWindowDirectly()
    await Promise.resolve()
    expect(mocks.close).toHaveBeenCalledTimes(1)
    expect(useCloseDialogStore.getState().open).toBe(false)
  })

  it('2.1.1 hideWindow 隐藏窗口（最小化到后台）', async () => {
    hideWindow()
    await Promise.resolve()
    expect(mocks.hide).toHaveBeenCalledTimes(1)
  })

  it('桥接层安装到 window.electronAPI', () => {
    expect(window.electronAPI).toBe(electronAPI)
  })
})
