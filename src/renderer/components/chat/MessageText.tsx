// src/renderer/components/chat/MessageText.tsx
// 消息正文渲染（2.1.1）：轻量 markdown 加粗/斜体 + 内联表情 + 清理系统标记残留。
// 背景：AI 回复里的 **加粗**、*斜体*、[新消息]、未解析的 [表情|x] 原样透传成文字，
// 观感是「乱码」。

import React from 'react'
import { InlineEmojiText } from './InlineEmojiText'
import { resolveEmojiMarkers } from '../../lib/inlineEmoji'

interface TextPart {
  bold: boolean
  italic: boolean
  value: string
}

/** 去掉不成对的残留 **（成对的在 splitEmphasis 里已消费） */
function stripStrayBold(value: string): string {
  return value.replace(/\*\*/g, '')
}

/** 按 **加粗** / *斜体* 切段；无标记时整段为普通文本 */
function splitEmphasis(text: string): TextPart[] {
  const parts: TextPart[] = []
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*/g
  let last = 0
  for (const match of text.matchAll(re)) {
    const start = match.index ?? 0
    if (start > last) parts.push({ bold: false, italic: false, value: stripStrayBold(text.slice(last, start)) })
    if (match[1] !== undefined) {
      parts.push({ bold: true, italic: false, value: match[1] })
    } else {
      parts.push({ bold: false, italic: true, value: match[2] })
    }
    last = start + match[0].length
  }
  if (last < text.length) parts.push({ bold: false, italic: false, value: stripStrayBold(text.slice(last)) })
  return parts
}

export function MessageText({ text }: { text: string }): React.JSX.Element {
  // [新消息] 是分条发送的系统分隔符，流式过程中可能短暂露出，渲染时剔除；
  // [表情|x] 标记兜底解析（未知名字直接剔除，不再透传成乱码文字）
  const cleaned = resolveEmojiMarkers(text.replace(/\[新消息\]/g, ''))
  const parts = splitEmphasis(cleaned)
  return (
    <>
      {parts.map((part, index) => {
        const inner = <InlineEmojiText key={index} text={part.value} />
        if (part.bold) return <strong key={index}>{inner}</strong>
        if (part.italic) return <em key={index}>{inner}</em>
        return inner
      })}
    </>
  )
}
