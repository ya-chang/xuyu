// TTS：纯逻辑单测（配置归一化 + 只手动朗读约束）。
// 播放/停止走 IPC 与 <audio>，不在这里测。
// 2.1.3：自动朗读已整体移除（自动合成本就耗服务商 token），只保留点喇叭手动朗读。

import { describe, expect, it } from 'vitest'
import * as ttsModule from '../lib/tts'
import { DEFAULT_TTS_SETTINGS, normalizeTtsSettings } from '../lib/tts'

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
      cloud: { baseUrl: 'https://tts.example.com/v1', apiKey: 'sk-local', model: 'tts-1', voice: 'nova' }
    })
    expect(tts.voice).toBe('alloy')
    expect(tts.rate).toBe(10)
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

describe('只手动朗读（2.1.3）', () => {
  it('旧配置里的 autoRead 字段被丢弃，不会复活自动朗读', () => {
    const tts = normalizeTtsSettings({ voice: 'nova', autoRead: true })
    expect(tts).not.toHaveProperty('autoRead')
    expect(tts).toEqual({ ...DEFAULT_TTS_SETTINGS, voice: 'nova' })
  })

  it('默认配置不带任何自动朗读开关', () => {
    expect(DEFAULT_TTS_SETTINGS).not.toHaveProperty('autoRead')
  })

  it('自动朗读入口已从模块移除（不再导出 maybeAutoRead / shouldAutoRead）', () => {
    expect(ttsModule).not.toHaveProperty('maybeAutoRead')
    expect(ttsModule).not.toHaveProperty('shouldAutoRead')
  })

  it('手动朗读入口保留（speak / stopSpeak）', () => {
    expect(typeof ttsModule.speak).toBe('function')
    expect(typeof ttsModule.stopSpeak).toBe('function')
  })

  it('归一化对 null / 数组等脏输入同样回默认值', () => {
    expect(normalizeTtsSettings(null)).toEqual(DEFAULT_TTS_SETTINGS)
    expect(normalizeTtsSettings([])).toEqual(DEFAULT_TTS_SETTINGS)
    expect(normalizeTtsSettings({ cloud: null })).toEqual(DEFAULT_TTS_SETTINGS)
  })
})
