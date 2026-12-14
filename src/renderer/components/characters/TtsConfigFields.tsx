// 每角色语音配置：音色 / 语速（存角色 config，覆盖全局默认）。
// 与 ModelConfigFields 同一套 model-config__ 样式，两个新建入口 + 详情编辑共用。
// 2.1.2：音色列表为云端/服务商通用预设（tts:voices），无本机系统语音。

import { useEffect, useState } from 'react'
import './ModelConfigFields.css'

export interface TtsFieldValue {
  /** 音色 id（云端/服务商预设），空串 = 跟随全局默认 */
  ttsVoice: string
  /** 音色显示名（展示用） */
  ttsVoiceName: string
  /** 语速 -10..=10，null = 跟随全局 */
  ttsRate: number | null
}

export const EMPTY_TTS_FIELD: TtsFieldValue = {
  ttsVoice: '',
  ttsVoiceName: '',
  ttsRate: null
}

const RATE_OPTIONS = Array.from({ length: 21 }, (_, index) => index - 10)

interface TtsConfigFieldsProps {
  value: TtsFieldValue
  onChange: (patch: Partial<TtsFieldValue>) => void
}

export function TtsConfigFields({ value, onChange }: TtsConfigFieldsProps): React.JSX.Element {
  const [voices, setVoices] = useState<Array<{ name: string; lang: string }>>([])
  const [voicesError, setVoicesError] = useState('')

  useEffect(() => {
    let cancelled = false
    void window.electronAPI
      ?.invoke('tts:voices')
      .then((result) => {
        if (cancelled) return
        const list = Array.isArray(result)
          ? (result as Array<{ name?: unknown; lang?: unknown }>)
              .filter((item) => typeof item?.name === 'string' && item.name)
              .map((item) => ({
                name: String(item.name),
                lang: typeof item.lang === 'string' ? item.lang : ''
              }))
          : []
        setVoices(list)
        if (list.length === 0) setVoicesError('没有读到音色列表，将使用默认音色')
      })
      .catch(() => {
        if (!cancelled) setVoicesError('音色列表读取失败，将使用默认音色')
      })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <>
      <div className="model-config__field">
        <label className="model-config__label">语音音色（每角色）</label>
        <select
          className="model-config__select"
          value={value.ttsVoice}
          onChange={(e) => {
            const next = e.target.value
            const match = voices.find((voice) => voice.name === next)
            onChange({ ttsVoice: next, ttsVoiceName: match ? match.name : '' })
          }}
        >
          <option value="">跟随全局默认</option>
          {voices.map((voice) => (
            <option key={voice.name} value={voice.name}>
              {voice.name}
              {voice.lang ? `（${voice.lang}）` : ''}
            </option>
          ))}
        </select>
        {voicesError && <span className="model-config__hint">{voicesError}</span>}
      </div>

      <div className="model-config__field">
        <label className="model-config__label">语音语速</label>
        <select
          className="model-config__select"
          value={value.ttsRate ?? ''}
          onChange={(e) => {
            const raw = e.target.value
            onChange({ ttsRate: raw === '' ? null : Number(raw) })
          }}
        >
          <option value="">跟随全局</option>
          {RATE_OPTIONS.map((rate) => (
            <option key={rate} value={rate}>
              {rate === 0 ? '正常（0）' : rate > 0 ? `偏快（+${rate}）` : `偏慢（${rate}）`}
            </option>
          ))}
        </select>
        <span className="model-config__hint">朗读该角色消息时的语速；不设置则用全局设置。</span>
      </div>
    </>
  )
}
