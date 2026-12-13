// src/renderer/__tests__/notify-sound.test.ts
// 2026-12-12：消息通知提示音的回归测试。
// 开关由 uiStore.soundEnabled 控制（设置里持久化）；关闭时不触发任何播放；
// 播放失败（无音频设备/策略拦截）不抛错。

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { playNotifySound, resetNotifySound } from '../lib/notify'
import { useUIStore } from '../stores/uiStore'

const playMock = vi.fn(() => Promise.resolve())

beforeEach(() => {
  resetNotifySound()
  playMock.mockClear()
  useUIStore.setState({ soundEnabled: true })
  // jsdom 没有真实音频输出，替换 Audio 为可观察的桩（2.1.1：补 load()，预热路径用）
  vi.stubGlobal(
    'Audio',
    vi.fn(() => ({
      play: playMock,
      pause: vi.fn(),
      load: vi.fn(),
      currentTime: 0,
      volume: 1
    }))
  )
})

describe('消息通知提示音', () => {
  it('开关开启时播放一次', () => {
    playNotifySound()
    expect(playMock).toHaveBeenCalledTimes(1)
  })

  it('开关关闭时不播放', () => {
    useUIStore.setState({ soundEnabled: false })
    playNotifySound()
    expect(playMock).not.toHaveBeenCalled()
  })

  it('连续触发各自播放（回复到达即响）', () => {
    playNotifySound()
    playNotifySound()
    expect(playMock).toHaveBeenCalledTimes(2)
  })

  it('播放被拒绝（浏览器自动播放策略）不抛错', () => {
    playMock.mockImplementationOnce(() => Promise.reject(new Error('NotAllowedError')))
    expect(() => playNotifySound()).not.toThrow()
  })

  it('Audio 构造失败（无设备）不抛错', () => {
    vi.stubGlobal('Audio', vi.fn(() => {
      throw new Error('no audio device')
    }))
    resetNotifySound()
    expect(() => playNotifySound()).not.toThrow()
    expect(playMock).not.toHaveBeenCalled()
  })

  it('启动预热只构造一次 Audio（2.1.1 预加载）', async () => {
    const { preloadNotifySound } = await import('../lib/notify')
    preloadNotifySound()
    preloadNotifySound()
    expect(vi.mocked(global.Audio)).toHaveBeenCalledTimes(1)
  })
})
