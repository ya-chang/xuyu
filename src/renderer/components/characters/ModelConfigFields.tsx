// 模型服务配置：服务商 / 地址 / 模型 / API Key。
// 新建角色有两处入口（聊天列表的 + 与角色管理页的新建），两块表单原先各写一份，
// 1.1.1 只在其中一处加了「更新可用模型」，另一处就漏了。这里抽成一份共用，
// 以后加功能只改这里，两个入口自动一致。
//
// 样式用自己的 model-config__* 命名，不依赖调用页面的 create-* 样式，
// 两个入口（聊天列表弹窗 / 角色管理页弹窗）都能保持同一外观。

import { useState } from 'react'
import { PROVIDERS, isCustomProvider } from '@shared/constants'
import { ModelPicker } from '../ui/ModelPicker'
import './ModelConfigFields.css'

/** 各服务商「去哪拿 API Key」的图文指引（0 预算，只给官方入口 + 三步说明）。 */
const KEY_GUIDES: Record<string, { title: string; url: string; steps: string[] }> = {
  deepseek: {
    title: 'DeepSeek',
    url: 'https://platform.deepseek.com/api_keys',
    steps: ['注册并登录开放平台', '左侧「API Keys」→ 创建', '复制 sk-… 粘贴到下方']
  },
  siliconflow: {
    title: '硅基流动 SiliconFlow',
    url: 'https://cloud.siliconflow.cn/account/ak',
    steps: ['注册登录控制台', '「API 密钥」→ 新建', '复制粘贴到下方（可选免费模型）']
  },
  zhipu: {
    title: '智谱 AI（GLM）',
    url: 'https://open.bigmodel.cn/usercenter/apikeys',
    steps: ['注册登录开放平台', '「API Keys」→ 生成', '复制粘贴到下方']
  },
  qwen: {
    title: '通义千问（百炼）',
    url: 'https://bailian.console.aliyun.com/?apiKey=1',
    steps: ['阿里云注册登录百炼', '「API-KEY」→ 创建', '复制粘贴到下方']
  },
  kimi: {
    title: 'Kimi（月之暗面）',
    url: 'https://platform.moonshot.cn/console/api-keys',
    steps: ['注册登录开放平台', '「API Key 管理」→ 新建', '复制粘贴到下方']
  },
  ollama: {
    title: 'Ollama（本地，无需 Key）',
    url: 'https://ollama.com/download',
    steps: ['下载安装 Ollama', '命令行 `ollama pull qwen2.5`', '本机地址留默认即可，无需 Key']
  }
}

export interface ModelFieldValue {
  provider: string
  /** 非自定义服务商时是下拉选中的模型 */
  model: string
  /** 自定义中转站时手填的模型 ID */
  customModel: string
  apiKey: string
  /** 自定义中转站的 OpenAI 兼容地址 */
  baseUrl: string
  /** 从 /models 拉到的候选模型，空数组表示还没拉过 */
  availableModels: string[]
}

interface ModelConfigFieldsProps {
  value: ModelFieldValue
  onChange: (patch: Partial<ModelFieldValue>) => void
  apiKeyPlaceholder?: string
}

/** 自定义中转站用 customModel，其余服务商用 model。 */
export function resolvedModelOf(value: ModelFieldValue): string {
  return (isCustomProvider(value.provider) ? value.customModel : value.model).trim()
}

/** 自定义中转站用 baseUrl，其余服务商用内置地址。 */
export function resolvedBaseUrlOf(value: ModelFieldValue): string {
  if (isCustomProvider(value.provider)) return value.baseUrl.trim()
  return (PROVIDERS[value.provider]?.baseUrl ?? '').trim()
}

export function ModelConfigFields({
  value,
  onChange,
  apiKeyPlaceholder = 'sk-...（可选，也可用全局配置）'
}: ModelConfigFieldsProps): React.JSX.Element {
  const [showKey, setShowKey] = useState(false)
  const [modelsBusy, setModelsBusy] = useState(false)
  const [modelsMessage, setModelsMessage] = useState('')
  const [modelsError, setModelsError] = useState('')
  const [probeBusy, setProbeBusy] = useState(false)
  const [probeMessage, setProbeMessage] = useState('')
  const [probeOk, setProbeOk] = useState(false)

  const custom = isCustomProvider(value.provider)
  const baseUrl = resolvedBaseUrlOf(value)
  const modelName = resolvedModelOf(value)
  const builtinModels = PROVIDERS[value.provider]?.models ?? []
  const modelOptions = value.availableModels.length > 0 ? value.availableModels : builtinModels

  const handleProviderChange = (next: string): void => {
    const cfg = PROVIDERS[next]
    onChange({
      provider: next,
      model: cfg?.defaultModel ?? '',
      customModel: '',
      availableModels: []
    })
    setModelsMessage('')
    setModelsError('')
    setProbeMessage('')
  }

  const handleRefreshModels = async (): Promise<void> => {
    if (modelsBusy) return
    if (!baseUrl) {
      setModelsError('请先填写中转站地址')
      setModelsMessage('')
      return
    }
    setModelsBusy(true)
    setModelsError('')
    setModelsMessage('')
    try {
      const result = (await window.electronAPI?.invoke('provider:models', {
        baseUrl,
        apiKey: value.apiKey.trim() || undefined
      })) as { models?: unknown } | null
      const models = Array.isArray(result?.models)
        ? result.models.filter(
            (item): item is string => typeof item === 'string' && item.trim().length > 0
          )
        : []
      if (models.length === 0) {
        setModelsError('接口没有返回模型，确认地址是 OpenAI 兼容的 /v1')
        return
      }
      const patch: Partial<ModelFieldValue> = { availableModels: models }
      if (!models.includes(modelName)) {
        if (custom) patch.customModel = models[0]
        else patch.model = models[0]
      }
      onChange(patch)
      setModelsMessage(`已获取 ${models.length} 个模型`)
    } catch (error) {
      setModelsError(`获取失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setModelsBusy(false)
    }
  }

  // 用真实模型发一条最小请求：能连通就说明地址/Key/模型名都对
  const handleProbe = async (): Promise<void> => {
    if (probeBusy) return
    if (!baseUrl) {
      setProbeOk(false)
      setProbeMessage('请先填写中转站地址')
      return
    }
    if (!modelName) {
      setProbeOk(false)
      setProbeMessage('请先填写模型名称')
      return
    }
    setProbeBusy(true)
    setProbeOk(false)
    setProbeMessage('')
    try {
      const result = (await window.electronAPI?.invoke('provider:probe', {
        baseUrl,
        apiKey: value.apiKey.trim() || undefined,
        model: modelName
      })) as { reply?: string; latencyMs?: number } | null
      setProbeOk(true)
      setProbeMessage(
        `连接成功（${result?.latencyMs ?? 0}ms）${result?.reply ? `，模型回复：${result.reply}` : ''}`
      )
    } catch (error) {
      setProbeMessage(`连接失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setProbeBusy(false)
    }
  }

  return (
    <>
      <div className="model-config__field">
        <label className="model-config__label">模型服务</label>
        <select
          className="model-config__select"
          value={value.provider}
          onChange={(e) => handleProviderChange(e.target.value)}
        >
          {Object.entries(PROVIDERS).map(([key, cfg]) => (
            <option key={key} value={key}>{cfg.name}</option>
          ))}
        </select>
      </div>

      {custom && (
        <div className="model-config__field">
          <label className="model-config__label">中转站地址（OpenAI 兼容 baseUrl）</label>
          <input
            className="model-config__input"
            type="text"
            value={value.baseUrl}
            onChange={(e) => onChange({ baseUrl: e.target.value })}
            placeholder="https://你的中转站/v1"
            spellCheck={false}
          />
          <span className="model-config__hint">填 One API / New API 等中转站的兼容地址，末尾一般带 /v1</span>
        </div>
      )}

      <div className="model-config__field">
        <div className="model-config__label-row">
          <label className="model-config__label">模型名称</label>
          <button
            type="button"
            className="model-config__inline-btn"
            onClick={() => void handleRefreshModels()}
            disabled={modelsBusy}
            title="从服务商的 /models 接口获取当前可用模型"
          >
            {modelsBusy ? '获取中…' : '更新可用模型'}
          </button>
        </div>
        <ModelPicker
          options={custom ? value.availableModels : modelOptions}
          value={custom ? value.customModel : value.model}
          onChange={(next) => onChange(custom ? { customModel: next } : { model: next })}
          allowCustom={custom}
          placeholder={custom ? '中转站支持的模型 ID，如 deepseek-chat' : '选择模型'}
        />
        {modelsMessage && <span className="model-config__hint">{modelsMessage}</span>}
        {modelsError && (
          <span className="model-config__hint model-config__hint--error" role="alert">{modelsError}</span>
        )}
      </div>

      <div className="model-config__field">
        <div className="model-config__label-row">
          <label className="model-config__label">API Key</label>
          <span className="model-config__key-actions">
            <button
              type="button"
              className="model-config__inline-btn"
              onClick={() => setShowKey((prev) => !prev)}
              aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
            >
              {showKey ? '隐藏' : '显示'}
            </button>
            <button
              type="button"
              className="model-config__inline-btn"
              onClick={() => void handleProbe()}
              disabled={probeBusy}
              title="用当前地址、Key、模型发一条测试消息"
            >
              {probeBusy ? '测试中…' : '测试连接'}
            </button>
          </span>
        </div>
        <input
          className="model-config__input"
          type={showKey ? 'text' : 'password'}
          value={value.apiKey}
          onChange={(e) => onChange({ apiKey: e.target.value })}
          placeholder={apiKeyPlaceholder}
          autoComplete="new-password"
          spellCheck={false}
        />
        <span className="model-config__hint">只保存在本机，不会上传；粘贴后会自动去掉首尾空格。</span>
        {probeMessage && (
          <span
            className={`model-config__hint ${probeOk ? 'model-config__hint--ok' : 'model-config__hint--error'}`}
            role="status"
          >
            {probeMessage}
          </span>
        )}
        {KEY_GUIDES[value.provider] && (
          <details className="model-config__guide">
            <summary>不知道 Key 从哪来？</summary>
            <div className="model-config__guide-body">
              <ol>
                {KEY_GUIDES[value.provider].steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <a
                className="model-config__guide-link"
                href={KEY_GUIDES[value.provider].url}
                target="_blank"
                rel="noopener noreferrer"
              >
                打开 {KEY_GUIDES[value.provider].title} 获取 Key →
              </a>
            </div>
          </details>
        )}
      </div>
    </>
  )
}
