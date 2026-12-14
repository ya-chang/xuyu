// 2.1.2 TTS 语音线：朗读 / 停止 / 自动朗读。
// 纯逻辑（normalizeTtsSettings / shouldAutoRead）可单测；播放走 tts:speak 通道——
// 后端按「聊天服务商自带 TTS 优先、云端自填配置后备」合成 mp3 返回，前端 <audio> 播放。
// 2.1.2 起不再使用本机系统语音（SAPI）；apiKey 只存在本机 settings.json，绝不进仓库。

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
  /** 新消息自动朗读开关 */
  autoRead: boolean
  /** 云端 TTS 自填配置（聊天服务商自带 TTS 不可用时的后备） */
  cloud: TtsCloudSettings
}

export const DEFAULT_TTS_SETTINGS: TtsSettings = {
  voice: '',
  rate: 0,
  autoRead: false,
  cloud: { baseUrl: '', apiKey: '', model: '', voice: '' }
}

const clampRate = (value: unknown): number => {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0
  return Math.max(-10, Math.min(10, num))
}

const asString = (value: unknown): string => (typeof value === 'string' ? value : '')

/** 把 settings.json 里的 tts 块整理成完整结构；缺块/坏字段回默认值（旧 provider 字段忽略）。 */
export function normalizeTtsSettings(raw: unknown): TtsSettings {
  const block = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const cloudRaw = (block.cloud && typeof block.cloud === 'object' ? block.cloud : {}) as Record<string, unknown>
  return {
    voice: asString(block.voice),
    rate: clampRate(block.rate),
    autoRead: block.autoRead === true,
    cloud: {
      baseUrl: asString(cloudRaw.baseUrl),
      apiKey: asString(cloudRaw.apiKey),
      model: asString(cloudRaw.model),
      voice: asString(cloudRaw.voice)
    }
  }
}

export interface AutoReadCandidate {
  role: string
  type?: string
  content: string
  status?: string
}

/** 自动朗读判定：只读完整的对方文本消息；表情/红包/报错/占位符一律不读。 */
export function shouldAutoRead(autoRead: boolean, message: AutoReadCandidate): boolean {
  if (!autoRead) return false
  if (message.role !== 'assistant') return false
  if (message.type && message.type !== 'text') return false
  if (message.status === 'error') return false
  const text = (message.content || '').trim()
  if (!text || text.startsWith('[')) return false
  return true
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

// 自动朗读按消息 id 去重：replace 与 isLast 两个收尾路径都可能触发，只读一次。
const autoReadDone = new Set<string>()

/** 新消息收尾时调用：开了自动朗读才读，同一消息只读一次，失败静默。 */
export async function maybeAutoRead(
  messageId: string,
  message: AutoReadCandidate,
  characterId?: string
): Promise<void> {
  try {
    if (autoReadDone.has(messageId)) return
    const settings = (await window.electronAPI?.invoke('settings:get')) as { tts?: unknown } | null
    const tts = normalizeTtsSettings(settings?.tts)
    if (!shouldAutoRead(tts.autoRead, message)) return
    autoReadDone.add(messageId)
    if (autoReadDone.size > 300) {
      const first = autoReadDone.values().next().value
      if (first) autoReadDone.delete(first)
    }
    await speak(message.content, characterId)
  } catch {
    // 自动朗读失败不打断聊天
  }
}
