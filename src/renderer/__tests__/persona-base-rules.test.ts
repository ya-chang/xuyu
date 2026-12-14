// 2.1.3：基础规则修复 —— 「回复简短，不超过100字」把「写1000字故事」按成敷衍片段
// （聊天记录思考过程里有实锤），且出现假称「写好了」。新规则：用户要求的篇幅优先 + 说到做到。

import { describe, expect, it } from 'vitest'
import { buildPersona } from '../services/character'

const BASE = {
  name: '小薇',
  traits: ['温柔体贴'],
  catchphrase: '',
  speechStyle: '',
  background: '',
  customPersona: ''
}

describe('buildPersona 基础规则（2.1.3）', () => {
  const text = buildPersona(BASE)

  it('保留简短习惯，但明确要求的篇幅优先', () => {
    expect(text).toContain('通常不超过100字')
    expect(text).toContain('按对方要求的篇幅写全写够')
  })

  it('不再有无条件的「不超过100字」硬限制', () => {
    expect(text).not.toContain('回复简短，不超过100字')
  })

  it('要求真实执行、不假称完成', () => {
    expect(text).toContain('对方的要求是真实需求')
    expect(text).toContain('绝不假称已完成')
  })

  it('基础规则仍在最后', () => {
    expect(text.trimEnd().endsWith('绝不假称已完成')).toBe(true)
    expect(text.indexOf('## 基础规则')).toBeGreaterThan(text.indexOf('你是小薇'))
  })
})
