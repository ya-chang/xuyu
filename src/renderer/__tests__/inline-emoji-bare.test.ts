// 2.1.3：AI 发的微信式表情代码（[害羞] 这类裸 [名字]）要渲染成真表情。
// 此前只认 [表情|中文名]，[害羞] 原样透传成文字。

import { describe, expect, it } from 'vitest'
import { resolveEmojiMarkers } from '../lib/inlineEmoji'
import { EMOJI_LIST } from '../data/emojiCatalog'

const charOf = (name: string): string =>
  EMOJI_LIST.find((item) => item.name === name)?.char ?? ''

describe('裸表情代码 [害羞] 渲染', () => {
  it('目录名直配：[羞涩微笑] → 对应表情字符', () => {
    expect(resolveEmojiMarkers('好呀[羞涩微笑]')).toBe(`好呀${charOf('羞涩微笑')}`)
  })

  it('别名映射：[害羞] → 羞涩微笑', () => {
    expect(resolveEmojiMarkers('有点[害羞]')).toBe(`有点${charOf('羞涩微笑')}`)
  })

  it('常见别名都能命中', () => {
    expect(resolveEmojiMarkers('[开心]')).toBe(charOf('哈哈'))
    expect(resolveEmojiMarkers('[哭]')).toBe(charOf('含泪的笑脸'))
    expect(resolveEmojiMarkers('[生气]')).toBe(charOf('不高兴'))
    expect(resolveEmojiMarkers('[么么哒]')).toBe(charOf('亲亲'))
    expect(resolveEmojiMarkers('[晚安]')).toBe(charOf('睡着了'))
  })

  it('名称互相包含时模糊兜底：[大笑脸] → 大笑', () => {
    expect(resolveEmojiMarkers('哈哈[大笑脸]')).toBe(`哈哈${charOf('大笑')}`)
  })

  it('认不出的裸代码剔除，不透传乱码', () => {
    expect(resolveEmojiMarkers('哼[嗔怪]')).toBe('哼')
    expect(resolveEmojiMarkers('[表情|嗔怪]再见')).toBe('再见')
  })

  it('[新消息] 分条分隔符不能被当表情吞掉', () => {
    expect(resolveEmojiMarkers('第一条[新消息]第二条')).toBe('第一条[新消息]第二条')
  })

  it('两种标记可混用', () => {
    const result = resolveEmojiMarkers('[害羞][表情|哈哈]')
    expect(result).toBe(charOf('羞涩微笑') + charOf('哈哈'))
  })

  it('不带方括号的正文原样保留', () => {
    expect(resolveEmojiMarkers('今天天气不错')).toBe('今天天气不错')
  })
})
