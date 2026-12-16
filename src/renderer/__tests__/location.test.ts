// 2.2.15：地区识别——纯本地、手动设置（用户想设哪就是哪），不做 IP 兜底。
import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  setManualLocation,
  getManualLocation,
  resolveUserLocation,
  __resetLocationForTest
} from '../lib/location'
import { renderPromptVars } from '../lib/promptVars'

describe('地区识别 resolveUserLocation（手动设置）', () => {
  beforeEach(() => {
    __resetLocationForTest()
    vi.restoreAllMocks()
  })

  it('手动设置哪就返回哪，不发网络请求', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    setManualLocation('杭州')
    const result = await resolveUserLocation()
    expect(result.text).toBe('杭州')
    expect(result.source).toBe('manual')
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('用户改到哪就是哪', async () => {
    setManualLocation('上海')
    expect((await resolveUserLocation()).text).toBe('上海')
    setManualLocation('东京')
    expect((await resolveUserLocation()).text).toBe('东京')
  })

  it('未设置时返回空串，不联网、不抛异常', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const result = await resolveUserLocation()
    expect(result.text).toBe('')
    expect(result.ok).toBe(false)
    expect(result.source).toBe('none')
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('设置空串即清除', () => {
    setManualLocation('杭州')
    expect(getManualLocation()).toBe('杭州')
    setManualLocation('')
    expect(getManualLocation()).toBe('')
  })
})

describe('{{location}} 变量注入', () => {
  it('把 location 替换进提示词', () => {
    expect(renderPromptVars('用户在{{location}}。', { location: '杭州' })).toBe('用户在杭州。')
  })

  it('location 缺失时替换为空，不留 {{location}} 占位', () => {
    expect(renderPromptVars('用户在{{location}}。', {})).toBe('用户在。')
  })
})
