// 2.2.14：活动公告板纯逻辑——生效窗口过滤 + 「不再显示」。
import { describe, it, expect, beforeEach } from 'vitest'
import {
  isNoticeActive,
  filterActiveNotices,
  dismissNotice,
  getDismissedNotices,
  parseNotices,
  type Notice
} from '../lib/notices'

function notice(id: string, extra: Partial<Notice> = {}): Notice {
  return { id, title: 't', body: 'b', source: 's', ...extra }
}

describe('公告板生效窗口', () => {
  it('无窗口即长期有效', () => {
    expect(isNoticeActive(notice('a'))).toBe(true)
  })

  it('未到 startsAt 不显示，过了 endsAt 不显示', () => {
    const now = new Date('2026-12-20')
    expect(isNoticeActive(notice('a', { startsAt: '2026-12-25' }), now)).toBe(false)
    expect(isNoticeActive(notice('b', { endsAt: '2026-12-15' }), now)).toBe(false)
    expect(isNoticeActive(notice('c', { startsAt: '2026-12-15', endsAt: '2026-12-25' }), now)).toBe(true)
  })
})

describe('过滤有效且未关闭的公告', () => {
  it('剔除被关闭的与过期的', () => {
    const now = new Date('2026-12-20')
    const list = [notice('a'), notice('b'), notice('c', { endsAt: '2026-12-15' })]
    const out = filterActiveNotices(list, ['b'], now)
    expect(out.map((n) => n.id)).toEqual(['a'])
  })
})

describe('「不再显示」持久化', () => {
  beforeEach(() => {
    localStorage.removeItem('xuyu.dismissedNotices')
  })

  it('dismiss 后进入已关闭列表', () => {
    dismissNotice('free-token-1')
    dismissNotice('free-token-1') // 幂等
    expect(getDismissedNotices()).toEqual(['free-token-1'])
    expect(filterActiveNotices([notice('free-token-1')], getDismissedNotices())).toEqual([])
  })
})

describe('parseNotices 容错', () => {
  it('兼容顶层数组与 { notices: [] }', () => {
    const arr = [{ id: 'a', title: 't', source: 's' }]
    expect(parseNotices(arr)).toHaveLength(1)
    expect(parseNotices({ notices: arr })).toHaveLength(1)
  })

  it('脏数据/缺字段跳过', () => {
    expect(parseNotices([{ id: 'a' }, null, { title: 'x', source: 'y' }])).toEqual([])
    expect(parseNotices('not-an-array')).toEqual([])
  })
})
