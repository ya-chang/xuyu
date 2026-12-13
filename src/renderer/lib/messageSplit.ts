// src/renderer/lib/messageSplit.ts
// 2.1.1 分条发送：用户要求「每个问题各发一条」时，AI 在各条之间写 [新消息]，
// 系统把一段回复拆成多条独立消息发出去（此前会挤在一个气泡里）。

export const SPLIT_MARKER = '[新消息]'

const SPLIT_PATTERN = /\s*\[新消息\]\s*/g

/** 把一段回复按 [新消息] 拆成多条；无标记时原样返回单条 */
export function splitReplySegments(content: string): string[] {
  const segments = content
    .split(SPLIT_PATTERN)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
  return segments.length > 0 ? segments : [content]
}
