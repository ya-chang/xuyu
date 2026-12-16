// 移动端判定（lib/platform.ts）单元测试：UA 优先、宽度兜底。

import { describe, expect, it } from 'vitest'
import { detectMobile } from '../lib/platform'

describe('detectMobile', () => {
  it('Android WebView 判为移动端', () => {
    expect(
      detectMobile('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36', 412)
    ).toBe(true)
  })

  it('iPhone UA 判为移动端', () => {
    expect(detectMobile('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile/15E148', 390)).toBe(true)
  })

  it('桌面 Chrome + 宽窗判为桌面', () => {
    expect(
      detectMobile('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36', 1200)
    ).toBe(false)
  })

  it('桌面 UA 但窄窗（≤768）也判为移动端', () => {
    expect(
      detectMobile('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36', 768)
    ).toBe(true)
  })

  it('桌面最小窗宽 900 不会误判', () => {
    expect(
      detectMobile('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36', 900)
    ).toBe(false)
  })
})
