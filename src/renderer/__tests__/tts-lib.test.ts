// 2.0 TTS：纯逻辑单测（配置归一化 + 自动朗读判定）。
// 播放/停止走 IPC 与 <audio>，不在这里测。

import { describe, expect, it } from 'vitest'
import { DEFAULT_TTS_SETTINGS, normalizeTtsSettings, shouldAutoRead } from '../lib/tts'

describe('normalizeTtsSettings', () => {
  it('缺块与坏类型回默认值', () => {
    expect(normalizeTtsSettings(undefined)).toEqual(DEFAULT_TTS_SETTINGS)
    expect(normalizeTtsSettings(42)).toEqual(DEFAULT_TTS_SETTINGS)
    expect(normalizeTtsSettings({ provider: '怪值', rate: '很快', autoRead: 'yes', cloud: 'x' })).toEqual(
      DEFAULT_TTS_SETTINGS
    )
  })

  it('完整配置解析并夹紧语速', () => {
    const tts = normalizeTtsSettings({
      voice: 'alloy',
      rate: 99,
      autoRead: true,
      cloud: { baseUrl: 'https://tts.example.com/v1', apiKey: 'sk-local', model: 'tts-1', voice: 'nova' }
    })
    expect(tts.voice).toBe('alloy')
    expect(tts.rate).toBe(10)
    expect(tts.autoRead).toBe(true)
    expect(tts.cloud.baseUrl).toBe('https://tts.example.com/v1')
    expect(tts.cloud.model).toBe('tts-1')
    expect(tts.cloud.voice).toBe('nova')
  })

  it('旧版 provider 字段（sapi/cloud）被忽略（2.1.2 起无本机语音）', () => {
    expect(normalizeTtsSettings({ provider: 'sapi' })).toEqual(DEFAULT_TTS_SETTINGS)
    expect(normalizeTtsSettings({ provider: 'cloud' })).toEqual(DEFAULT_TTS_SETTINGS)
    expect(normalizeTtsSettings({ provider: 'SAPI' })).toEqual(DEFAULT_TTS_SETTINGS)
    expect(normalizeTtsSettings({ provider: 'sapi' })).not.toHaveProperty('provider')
  })
})

describe('shouldAutoRead', () => {
  const base = { role: 'assistant', type: 'text', content: '在呢，想我了吗', status: 'sent' }

  it('开关开启且是完整对方文本消息时朗读', () => {
    expect(shouldAutoRead(true, base)).toBe(true)
  })

  it('开关关闭不朗读', () => {
    expect(shouldAutoRead(false, base)).toBe(false)
  })

  it('非对方消息不朗读', () => {
    expect(shouldAutoRead(true, { ...base, role: 'user' })).toBe(false)
  })

  it('表情/红包等非文本不朗读', () => {
    expect(shouldAutoRead(true, { ...base, type: 'emoji' })).toBe(false)
    expect(shouldAutoRead(true, { ...base, type: 'red_packet' })).toBe(false)
  })

  it('报错气泡与空内容不朗读', () => {
    expect(shouldAutoRead(true, { ...base, status: 'error' })).toBe(false)
    expect(shouldAutoRead(true, { ...base, content: '   ' })).toBe(false)
  })

  it('占位符文本不朗读', () => {
    expect(shouldAutoRead(true, { ...base, content: '[表情包]' })).toBe(false)
    expect(shouldAutoRead(true, { ...base, content: '[emoji:happy]' })).toBe(false)
  })

  it('缺省 type 按文本处理', () => {
    expect(shouldAutoRead(true, { role: 'assistant', content: '好呀', status: 'sent' })).toBe(true)
  })
})
