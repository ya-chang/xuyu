// 2.1.3 TTS 语音线：只保留手动朗读（点消息上的喇叭）。
// 2.1.2 起不再使用本机系统语音（SAPI）；2.1.3 起不再自动朗读（自动合成本就耗服务商 token，
// 只允许用户手动触发）。播放走 tts:speak 通道——后端按「聊天服务商自带 TTS 优先、
// 云端自填配置后备」合成 mp3 返回，前端 <audio> 播放。apiKey 只存本机 settings.json，绝不进仓库。

export interface TtsCloudSettings {
  baseUrl: string
  apiKey: string
  model: string
  voice: string
}

export interface TtsSettings {
  /** 全局默认音色（云端 voice id），空串 = 默认 alloy */
  voice: string
  /** 语速，-10..=10 */
  rate: number
  /** 云端 TTS 自填配置（聊天服务商自带 TTS 不可用时的后备） */
  cloud: TtsCloudSettings
}

export const DEFAULT_TTS_SETTINGS: TtsSettings = {
  voice: '',
  rate: 0,
  cloud: { baseUrl: '', apiKey: '', model: '', voice: '' }
}

const clampRate = (value: unknown): number => {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0
  return Math.max(-10, Math.min(10, num))
}

const asString = (value: unknown): string => (typeof value === 'string' ? value : '')

/** 把 settings.json 里的 tts 块整理成完整结构；缺块/坏字段回默认值（旧 provider/autoRead 字段忽略）。 */
export function normalizeTtsSettings(raw: unknown): TtsSettings {
  const block = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const cloudRaw = (block.cloud && typeof block.cloud === 'object' ? block.cloud : {}) as Record<string, unknown>
  return {
    voice: asString(block.voice),
    rate: clampRate(block.rate),
    cloud: {
      baseUrl: asString(cloudRaw.baseUrl),
      apiKey: asString(cloudRaw.apiKey),
      model: asString(cloudRaw.model),
      voice: asString(cloudRaw.voice)
    }
  }
}

// ---------- 播放 ----------

let cloudAudio: HTMLAudioElement | null = null

interface SpeakResult {
  /** 'provider'（聊天服务商自带 TTS）或 'cloud'（云端自填配置） */
  source?: 'provider' | 'cloud'
  audioBase64?: string
  mime?: string
}

/** 朗读一条消息（打断上一条）。返回实际使用的语音源。 */
export async function speak(text: string, characterId?: string): Promise<'provider' | 'cloud'> {
  stopSpeak()
  const result = (await window.electronAPI?.invoke('tts:speak', {
    text,
    characterId
  })) as SpeakResult | null
  if (!result?.audioBase64) throw new Error('语音通道不可用')
  const mime = result.mime || 'audio/mpeg'
  cloudAudio = new Audio(`data:${mime};base64,${result.audioBase64}`)
  await cloudAudio.play()
  return result.source || 'provider'
}

/** 停止朗读（前端停 <audio>；后端无常驻进程），幂等。 */
export function stopSpeak(): void {
  if (cloudAudio) {
    cloudAudio.pause()
    cloudAudio = null
  }
  void window.electronAPI?.invoke('tts:stop').catch(() => {})
}
