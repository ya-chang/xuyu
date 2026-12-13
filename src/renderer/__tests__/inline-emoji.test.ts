// 内置表情（可加在文字后面）切分与加载逻辑

import { describe, expect, it } from 'vitest'
import { splitEmojiSegments, emojiSrc, resolveEmojiMarkers } from '../lib/inlineEmoji'
import { EMOJI_LIST, EMOJI_BY_CHAR } from '../data/emojiCatalog'

describe('内置表情内联渲染', () => {
  it('纯文本原样保留（换行空格不丢）', () => {
    const segments = splitEmojiSegments('你好 世界\n第二行')
    expect(segments).toEqual([{ type: 'text', value: '你好 世界\n第二行' }])
  })

  it('加在文字后面的表情单独成段', () => {
    const segments = splitEmojiSegments('今天好开心😀')
    expect(segments).toHaveLength(2)
    expect(segments[0]).toEqual({ type: 'text', value: '今天好开心' })
    expect(segments[1]?.type).toBe('emoji')
    expect(segments[1]?.type === 'emoji' && segments[1].item.file).toBe('嘿嘿.gif')
  })

  it('夹在文字中间的表情也能识别', () => {
    const segments = splitEmojiSegments('嗯😂确实')
    expect(segments.map((segment) => segment.type)).toEqual(['text', 'emoji', 'text'])
    expect(segments[2]).toEqual({ type: 'text', value: '确实' })
  })

  it('多个表情连发逐个拆开', () => {
    const segments = splitEmojiSegments('好耶😄👍'.replace('👍', '😆'))
    expect(segments.filter((segment) => segment.type === 'emoji')).toHaveLength(2)
  })

  it('清单里没有的字符不乱拆', () => {
    const segments = splitEmojiSegments('这个👍不在清单里')
    expect(segments).toHaveLength(1)
    expect(segments[0].type).toBe('text')
  })

  it('带变体选择符的 ☺️ 按整体匹配（兼容清单里的 ☺）', () => {
    const segments = splitEmojiSegments('微笑☺️吧')
    expect(segments[1]?.type === 'emoji' && segments[1].item.file).toBe('微笑.gif')
  })

  it('清单完整：60 个表情、中文文件名与字符一一对应', () => {
    expect(EMOJI_LIST).toHaveLength(60)
    expect(new Set(EMOJI_LIST.map((item) => item.file)).size).toBe(60)
    expect(Object.keys(EMOJI_BY_CHAR)).toHaveLength(60)
    for (const item of EMOJI_LIST) {
      expect(item.file).toMatch(/\.gif$/)
      expect(item.file).toContain(item.name)
      expect(item.name.length).toBeGreaterThan(0)
    }
  })

  it('动图路径走 BASE_URL 下的 emoji 目录', () => {
    expect(emojiSrc('嘿嘿.gif')).toMatch(/emoji\/.+\.gif$/)
  })
})

describe('AI 表情标记（中文名可识别）', () => {
  it('[表情|中文名] 转成表情字符', () => {
    expect(resolveEmojiMarkers('今天真开心[表情|嘿嘿]')).toBe('今天真开心😀')
    expect(resolveEmojiMarkers('晚安[表情:睡着了]')).toBe('晚安😴')
  })

  it('未知名字的标记剔除，不吞周围内容（2.1.1：不再原样透传 [表情|xxx]）', () => {
    expect(resolveEmojiMarkers('你好[表情|不存在]')).toBe('你好')
    expect(resolveEmojiMarkers('[表情|嗔怪]')).toBe('')
    expect(resolveEmojiMarkers('前[表情|不存在]后')).toBe('前后')
    expect(resolveEmojiMarkers('普通文本')).toBe('普通文本')
  })
})
