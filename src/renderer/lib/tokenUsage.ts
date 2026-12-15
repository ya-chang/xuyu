// Token 估算与上下文窗口：只用于界面提醒，不参与请求计费。
// 服务商回传真实 usage 时优先用真实值；没有时按字符估算（中文约 1 字 1 token，
// 英文/符号约 4 字符 1 token），并在界面标 ≈ 号。

export interface TokenUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  /** true 表示按字符估算，不是服务商返回的真实用量 */
  estimated?: boolean
}

const CJK = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/

export function estimateTokens(text: string): number {
  if (!text) return 0
  let cjk = 0
  let other = 0
  for (const ch of text) {
    if (CJK.test(ch)) cjk += 1
    else other += 1
  }
  return Math.max(1, Math.ceil(cjk + other / 4))
}

export function estimateMessagesTokens(
  messages: Array<{ role?: string; content?: string }>
): number {
  // 每条消息固定有几枚角色/分隔 token，按 4 估算即可
  return messages.reduce((sum, message) => sum + 4 + estimateTokens(message.content ?? ''), 0)
}

const CONTEXT_RULES: Array<{ pattern: RegExp; window: number }> = [
  { pattern: /gemini/i, window: 1_000_000 },
  { pattern: /claude/i, window: 200_000 },
  { pattern: /gpt-4\.1|gpt-4o|gpt-4-turbo|o3|o4/i, window: 128_000 },
  { pattern: /gpt-3\.5/i, window: 16_385 },
  { pattern: /deepseek/i, window: 65_536 },
  { pattern: /qwen|qwq/i, window: 131_072 },
  { pattern: /glm/i, window: 128_000 },
  { pattern: /kimi|moonshot/i, window: 131_072 },
  { pattern: /doubao|seed/i, window: 128_000 },
  { pattern: /llama|mistral|mixtral/i, window: 131_072 },
  { pattern: /yi-/i, window: 32_768 }
]

/** 按模型名推断上下文窗口；认不出时按 128k 保守提醒。 */
export function contextWindowFor(_provider: string, model: string): number {
  for (const rule of CONTEXT_RULES) {
    if (rule.pattern.test(model)) return rule.window
  }
  return 128_000
}

/** 手动档位：给「上下文用量」胶囊点开的小菜单用。 */
export const CONTEXT_PRESETS: Array<{ label: string; value: number }> = [
  { label: '32k', value: 32_768 },
  { label: '64k', value: 65_536 },
  { label: '128k', value: 128_000 },
  { label: '200k', value: 200_000 },
  { label: '1M', value: 1_000_000 }
]

const OVERRIDE_PREFIX = 'xuyu:ctx-window:'

function overrideKey(provider: string, model: string): string {
  return `${OVERRIDE_PREFIX}${provider || 'any'}:${model || 'any'}`
}

/** 读手动设定的上下文窗口；没设过（或存的值非法）返回 null，表示用自动推断。 */
export function readContextOverride(provider: string, model: string): number | null {
  try {
    const raw = localStorage.getItem(overrideKey(provider, model))
    if (!raw) return null
    const value = Number(raw)
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

/** 写入手动窗口；传 null 清除，恢复自动推断。 */
export function writeContextOverride(provider: string, model: string, value: number | null): void {
  try {
    if (value && value > 0) localStorage.setItem(overrideKey(provider, model), String(value))
    else localStorage.removeItem(overrideKey(provider, model))
  } catch {
    /* 隐私模式等写不进去时只影响本次记忆，不影响功能 */
  }
}

/** 把 token 数缩写成「KM 这种」的单位（128k / 1M），不带小数点（2.2.11：用户要求去掉小数）。 */
export function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 1000) return String(Math.round(value))
  if (value < 1_000_000) return `${Math.round(value / 1000)}k`
  return `${Math.round(value / 1_000_000)}M`
}

/**
 * 精确整数展示（带千分位）：用于「用量 / 窗口」这种需要读出具体个数的场景。
 * 不用 formatTokens 的原因：formatTokens(114) 是 "114"、formatTokens(128000) 是 "128k"，
 * 拼在一起会变成「114 / 128k」，左边没有单位，分不清 114 是 114 个 token 还是 114k。
 */
export function formatTokensExact(value: number): string {
  const n = Number.isFinite(value) && value > 0 ? Math.ceil(value) : 0
  return n.toLocaleString('en-US')
}

export function usageFromMetadata(metadata: Record<string, unknown> | undefined): TokenUsage | null {
  const raw = metadata?.usage as Partial<TokenUsage> | undefined
  if (!raw || typeof raw.totalTokens !== 'number') return null
  return {
    promptTokens: Number(raw.promptTokens) || 0,
    completionTokens: Number(raw.completionTokens) || 0,
    totalTokens: Number(raw.totalTokens) || 0,
    estimated: Boolean(raw.estimated)
  }
}
