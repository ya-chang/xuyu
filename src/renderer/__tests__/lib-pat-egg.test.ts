// 碰一碰回复纯函数测试：阈值边界、文案、后缀兜底、非法随机数回退。
// 2.1.1：彩蛋已按用户要求下线，只剩「碰回来 / 无反应」两档。

import { describe, expect, it } from 'vitest'
import { maybeAiPatBack, pickPatReply } from '../lib/patEgg'

describe('pickPatReply 碰一碰回复', () => {
  it('roll < 0.1（原彩蛋区间）也碰回来，不再掉彩蛋', () => {
    const reply = pickPatReply(0.01, '小薇', '小脑袋')
    expect(reply.kind).toBe('pat')
    expect(reply.text).toBe('小薇碰了碰你的小脑袋')
  })

  it('0.1 <= roll < 0.55 对方碰回来', () => {
    const reply = pickPatReply(0.3, '小薇', '肩膀')
    expect(reply.kind).toBe('pat')
    expect(reply.text).toBe('小薇碰了碰你的肩膀')
  })

  it('roll >= 0.55 没有反应', () => {
    expect(pickPatReply(0.55, '小薇', '小脑袋').kind).toBe('none')
    expect(pickPatReply(0.99, '小薇', '小脑袋').kind).toBe('none')
  })

  it('空后缀回退「小脑袋」', () => {
    expect(pickPatReply(0.3, '小薇', '   ').suffix).toBe('小脑袋')
    expect(pickPatReply(0.3, '小薇', '').text).toBe('小薇碰了碰你的小脑袋')
  })

  it('非法随机数回退到碰回来区间，不抛异常', () => {
    expect(pickPatReply(NaN, '小薇', '小脑袋').kind).toBe('pat')
    expect(pickPatReply(1.5, '小薇', '小脑袋').kind).toBe('none')
    expect(pickPatReply(-1, '小薇', '小脑袋').kind).toBe('pat')
  })

  it('回复文案不含彩蛋字样', () => {
    const reply = pickPatReply(0.01, '小薇', '小脑袋')
    expect(reply.text).not.toContain('彩蛋')
  })
})

describe('maybeAiPatBack AI 随机碰一碰（2.1.2 留桩）', () => {
  it('当前恒不触发', () => {
    expect(maybeAiPatBack('小薇', '小脑袋').kind).toBe('none')
    expect(maybeAiPatBack('小薇', '').kind).toBe('none')
  })

  it('桩不消耗随机数、后缀兜底小脑袋', () => {
    const reply = maybeAiPatBack('小薇', '   ')
    expect(reply.text).toBe('')
    expect(reply.suffix).toBe('小脑袋')
  })
})
