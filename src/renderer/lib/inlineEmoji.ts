// 文本内联表情：把消息文本里的表情字符切成 文本/表情 片段，供消息气泡内联渲染。
// 表情字符就是普通 Unicode 字符（如 😀），插在文字后面或中间都行，随文本流转。

import { EMOJI_BY_CHAR, EMOJI_LIST, type EmojiItem } from '../data/emojiCatalog'

export type TextSegment =
  | { type: 'text'; value: string }
  | { type: 'emoji'; value: string; item: EmojiItem }

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// 长的排前面，保证多码点表情先匹配；不带变体选择符的字符兼容 ☺ / ☺️ 两种输入
const PATTERN = new RegExp(
  EMOJI_LIST.map(
    (item) =>
      escapeRegExp(item.char) + (item.char.endsWith('️') ? '' : '️?')
  )
    .sort((a, b) => b.length - a.length)
    .join('|'),
  'g'
)

/** 切分文本：命中的表情字符单独成段，其余原样保留（换行、空格不丢） */
export function splitEmojiSegments(text: string): TextSegment[] {
  const segments: TextSegment[] = []
  let last = 0
  for (const match of text.matchAll(PATTERN)) {
    const start = match.index ?? 0
    // 兼容带/不带 FE0F 的同一表情字符
    const item = EMOJI_BY_CHAR[match[0]] ?? EMOJI_BY_CHAR[match[0].replace(/️$/, '')]
    if (!item) continue
    if (start > last) segments.push({ type: 'text', value: text.slice(last, start) })
    segments.push({ type: 'emoji', value: match[0], item })
    last = start + match[0].length
  }
  if (last < text.length) segments.push({ type: 'text', value: text.slice(last) })
  return segments
}

/** 运行时加载动图（Vite public/emoji/ 随前端打包） */
export function emojiSrc(file: string): string {
  return `${import.meta.env.BASE_URL}emoji/${file}`
}

// 中文名 → 表情（1.6.0）：让 AI 用 [表情|中文名] 标记发内置表情（文件名即中文名，AI 可识别）
const EMOJI_BY_NAME: Record<string, EmojiItem> = Object.fromEntries(
  EMOJI_LIST.map((item) => [item.name, item])
)
const MARKER_PATTERN = /\[表情[|:]\s*([^[\]|:]{1,16}?)\s*\]/g

/** 把 [表情|嘿嘿] 这类标记换成对应表情字符；未知名字直接剔除标记（不吞周围内容） */
export function resolveEmojiMarkers(text: string): string {
  return text.replace(MARKER_PATTERN, (full, name: string) => {
    const item = EMOJI_BY_NAME[name.trim()]
    // 2.1.1：未解析的 [表情|xxx] 原样透传会显示成乱码文字（如「[表情|嗔怪]」），
    // 表情名不在 60 个目录里时整段标记丢弃，只保留周围正文。
    return item ? item.char : ''
  })
}
