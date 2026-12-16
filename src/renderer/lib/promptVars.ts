// src/renderer/lib/promptVars.ts
// 提示词变量替换：{{char}} / {{user}} / {{time}}。
// 只做纯文本替换，不执行任何表达式，未知变量原样保留，避免把用户规则写坏。

export interface PromptVarContext {
  char?: string
  user?: string
  time?: Date | string | number
  /** 2.2.14：用户当前位置（见 lib/location.ts），供 {{location}} 注入。 */
  location?: string
}

/** 统一时间格式 YYYY-MM-DD HH:mm（本地时区）。 */
export function formatPromptTime(input?: Date | string | number): string {
  const date = input === undefined ? new Date() : new Date(input)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number): string => value.toString().padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const VAR_PATTERN = /\{\{\s*(char|user|time|location)\s*\}\}/gi

/**
 * 替换已知变量；值缺失时用空串，避免把 {{char}} 这种占位符直接发给模型。
 * 未知变量（如 {{mood}}）原样保留，方便后续版本扩展。
 */
export function renderPromptVars(text: string, context: PromptVarContext = {}): string {
  if (!text || !text.includes('{{')) return text
  const values: Record<string, string> = {
    char: (context.char || '').trim(),
    user: (context.user || '').trim(),
    time: formatPromptTime(context.time),
    location: (context.location || '').trim()
  }
  return text.replace(VAR_PATTERN, (_match, key: string) => values[key.toLowerCase()] ?? '')
}
