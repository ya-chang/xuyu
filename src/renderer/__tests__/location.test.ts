// 2.2.14：地区识别——手动城市优先、IP 兜底、TTL 缓存、失败不抛异常。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  setManualLocation,
  getManualLocation,
  resolveUserLocation,
  __resetLocationForTest
} from '../lib/location'
import { renderPromptVars } from '../lib/promptVars'

describe('地区识别 resolveUserLocation', () => {
  beforeEach(() => {
    __resetLocationForTest()
    vi.restoreAllMocks()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('手动设置的城市优先，不发网络请求', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    setManualLocation('杭州')
    const result = await resolveUserLocation()
    expect(result.text).toBe('杭州')
    expect(result.source).toBe('manual')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('未设置城市时按 IP 归属地判断，并写入缓存', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ city: 'Hangzhou', region: 'Zhejiang', country_name: 'China' })
      })
    )
    const result = await resolveUserLocation()
    expect(result.source).toBe('ip')
    expect(result.text).toContain('Hangzhou')
    expect(result.ok).toBe(true)

    // 第二次走缓存，不再发请求
    const fetch2 = vi.fn()
    vi.stubGlobal('fetch', fetch2)
    await resolveUserLocation()
    expect(fetch2).not.toHaveBeenCalled()
  })

  it('定位接口全部失败时返回空串且不抛异常', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))
    const result = await resolveUserLocation()
    expect(result.text).toBe('')
    expect(result.ok).toBe(false)
    expect(result.source).toBe('none')
  })

  it('清空手动城市后回到自动判断', async () => {
    setManualLocation('杭州')
    expect(getManualLocation()).toBe('杭州')
    setManualLocation('')
    expect(getManualLocation()).toBe('')
  })
})

describe('{{location}} 变量注入', () => {
  it('把 location 替换进提示词', () => {
    const out = renderPromptVars('用户在{{location}}。', { location: '杭州' })
    expect(out).toBe('用户在杭州。')
  })

  it('location 缺失时替换为空，不留 {{location}} 占位', () => {
    const out = renderPromptVars('用户在{{location}}。', {})
    expect(out).toBe('用户在。')
  })
})
