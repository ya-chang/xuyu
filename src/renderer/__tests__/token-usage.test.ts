import { describe, expect, it } from 'vitest'
import {
  contextWindowFor,
  estimateMessagesTokens,
  estimateTokens,
  formatTokens,
  formatTokensExact,
  readContextOverride,
  usageFromMetadata,
  writeContextOverride
} from '../lib/tokenUsage'

describe('tokenUsage', () => {
  it('中文按字估算，英文按 4 字符估算', () => {
    expect(estimateTokens('你好')).toBe(2)
    expect(estimateTokens('hello world')).toBe(3)
    expect(estimateTokens('')).toBe(0)
  })

  it('历史消息按条叠加固定开销', () => {
    const tokens = estimateMessagesTokens([
      { role: 'system', content: '你是小薇' },
      { role: 'user', content: '在吗' }
    ])
    expect(tokens).toBe(4 + 4 + 4 + 2)
  })

  it('按模型名推断上下文窗口', () => {
    expect(contextWindowFor('deepseek', 'deepseek-chat')).toBe(65_536)
    expect(contextWindowFor('openai', 'gpt-4o-mini')).toBe(128_000)
    expect(contextWindowFor('anthropic', 'claude-3-5-sonnet')).toBe(200_000)
    expect(contextWindowFor('custom', 'unknown-model')).toBe(128_000)
  })

  it('token 数量格式化', () => {
    expect(formatTokens(0)).toBe('0')
    expect(formatTokens(856)).toBe('856')
    // 2.2.11：KM 单位不带小数点（1.2k → 1k）
    expect(formatTokens(1234)).toBe('1k')
    expect(formatTokens(128_000)).toBe('128k')
    expect(formatTokens(1_000_000)).toBe('1M')
  })

  it('上下文计数用精确整数（前面的计数数字），窗口用 KM（总共的）', () => {
    expect(formatTokensExact(0)).toBe('0')
    expect(formatTokensExact(114)).toBe('114')
    expect(formatTokensExact(128_000)).toBe('128,000')
    expect(formatTokensExact(1_000_000)).toBe('1,000,000')
    // 非法值回落为 0，不出现 NaN / Infinity
    expect(formatTokensExact(Number.NaN)).toBe('0')
  })

  it('手动上下文窗口：写入后能读回，清空后回到自动', () => {
    expect(readContextOverride('deepseek', 'deepseek-chat')).toBeNull()
    writeContextOverride('deepseek', 'deepseek-chat', 32_768)
    expect(readContextOverride('deepseek', 'deepseek-chat')).toBe(32_768)
    // 其它模型互不影响
    expect(readContextOverride('deepseek', 'deepseek-reasoner')).toBeNull()
    writeContextOverride('deepseek', 'deepseek-chat', null)
    expect(readContextOverride('deepseek', 'deepseek-chat')).toBeNull()
  })

  it('从消息 metadata 读 usage，缺字段时返回 null', () => {
    expect(usageFromMetadata(undefined)).toBeNull()
    expect(usageFromMetadata({ usage: { totalTokens: 12 } })).toEqual({
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 12,
      estimated: false
    })
    expect(
      usageFromMetadata({
        usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12, estimated: true }
      })
    ).toEqual({
      promptTokens: 10,
      completionTokens: 2,
      totalTokens: 12,
      estimated: true
    })
  })
})
