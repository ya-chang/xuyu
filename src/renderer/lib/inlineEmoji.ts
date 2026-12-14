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

// 2.1.3：AI 实测爱写 [害羞] 这类微信式表情代码（而不是 [表情|害羞]）。
// 别名表 + 目录名模糊兜底，让 [害羞] 也渲染成真表情；认不出的仍然剔除，不透传乱码。
const EMOJI_ALIASES: Record<string, string> = {
  害羞: '羞涩微笑', 羞: '羞涩微笑', 害臊: '羞涩微笑', 不好意思: '羞涩微笑',
  开心: '哈哈', 高兴: '嘻嘻', 欢乐: '嘻嘻', 笑: '嘿嘿',
  偷笑: '斜眼笑', 坏笑: '斜眼笑', 奸笑: '斜眼笑',
  笑哭: '笑哭了', 哭笑: '笑哭了', 笑喷: '笑得满地打滚', 打滚: '笑得满地打滚',
  哭: '含泪的笑脸', 哭泣: '含泪的笑脸', 伤心: '含泪的笑脸', 难过: '含泪的笑脸', 泪: '含泪的笑脸',
  尴尬: '苦笑', 汗: '苦笑', 苦恼: '苦笑',
  生气: '不高兴', 愤怒: '不高兴', 哼: '不高兴', 不爽: '不高兴',
  震惊: '爆炸头', 惊讶: '爆炸头', 吓: '爆炸头', 懵: '晕头转向', 头晕: '晕头转向',
  想: '想一想', 思考: '想一想',
  亲: '亲亲', 么么: '亲亲', 么么哒: '亲亲', 吻: '亲亲',
  爱你: '喜笑颜开', 比心: '喜笑颜开', 心心: '喜笑颜开',
  抱: '抱抱', 拥抱: '抱抱',
  睡: '睡着了', 晚安: '睡着了', 困了: '困', 打哈欠: '困',
  酷: '得意', 嘚瑟: '得意',
  鄙视: '翻白眼',
  调皮: '吐舌', 吐舌头: '吐舌', 嘻: '嘻嘻',
  星星眼: '好崇拜哦', 崇拜: '好崇拜哦', 哇: '好崇拜哦',
  谢谢: '微笑', 笑眯眯: '微笑',
  嘘: '安静的脸', 保密: '安静的脸',
  吃饭: '好吃', 馋: '流口水', 好饿: '好吃',
  感冒了: '感冒', 发烧了: '发烧', 生病: '感冒',
  恶心想吐: '呕吐',
  聚会: '聚会笑脸', 庆祝: '聚会笑脸', 生日: '聚会笑脸',
  骗人: '说谎',
  冷: '冷脸', 冻: '冷脸', 热: '脸发烧',
  钱: '发财'
}

/** 裸 [名字] 解析：目录名 → 别名 → 名称互相包含的模糊兜底 */
function lookupBareEmoji(name: string): EmojiItem | undefined {
  const key = name.trim()
  if (!key) return undefined
  return (
    EMOJI_BY_NAME[key] ??
    EMOJI_BY_NAME[EMOJI_ALIASES[key]] ??
    EMOJI_LIST.find((item) => item.name.includes(key) || key.includes(item.name))
  )
}

const BARE_PATTERN = /\[([一-龥A-Za-z]{1,8})\]/g

/** 把 [表情|嘿嘿] / [害羞] 这类标记换成对应表情字符；未知名字直接剔除标记（不吞周围内容） */
export function resolveEmojiMarkers(text: string): string {
  const withLong = text.replace(MARKER_PATTERN, (full, name: string) => {
    const item = EMOJI_BY_NAME[name.trim()]
    // 2.1.1：未解析的 [表情|xxx] 原样透传会显示成乱码文字（如「[表情|嗔怪]」），
    // 表情名不在 60 个目录里时整段标记丢弃，只保留周围正文。
    return item ? item.char : ''
  })
  return withLong.replace(BARE_PATTERN, (full, name: string) => {
    // [新消息] 是分条发送的分隔符（上层拆条消费），不能当表情标记吞掉
    if (name.trim() === '新消息') return full
    const item = lookupBareEmoji(name)
    return item ? item.char : ''
  })
}
