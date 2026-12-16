// src/renderer/lib/notices.ts
// 免费 token / 活动公告板（P1）：本地公告板，不是联网弹窗广告。
// 数据来自官方 registry 同域的 notices.json（随插件市场同一套 LXI→raw→Pages 三级兜底拉取）。
// 纯逻辑放这里便于单测；网络拉取与 UI 分别在 Rust 命令和 NoticeBoard 组件。

export interface Notice {
  id: string
  title: string
  body: string
  /** 信息来源标识（哪家商家），必填——不冒充官方 */
  source: string
  /** 可选跳转链接 */
  url?: string
  /** 生效窗口（ISO 日期，含端点）；缺省即长期有效 */
  startsAt?: string
  endsAt?: string
}

const DISMISS_KEY = 'xuyu.dismissedNotices'

export function getDismissedNotices(): string[] {
  try {
    const raw = localStorage.getItem(DISMISS_KEY)
    return raw ? (JSON.parse(raw) as string[]) : []
  } catch {
    return []
  }
}

/** 「不再显示」——记住已关闭的公告 id。 */
export function dismissNotice(id: string): void {
  const list = getDismissedNotices()
  if (!list.includes(id)) {
    list.push(id)
    try {
      localStorage.setItem(DISMISS_KEY, JSON.stringify(list))
    } catch {
      /* 存失败忽略 */
    }
  }
}

/** 公告是否在生效窗口内（startsAt ≤ now ≤ endsAt），无窗口即长期有效。 */
export function isNoticeActive(notice: Notice, now: Date = new Date()): boolean {
  if (notice.startsAt) {
    const start = new Date(notice.startsAt).getTime()
    if (Number.isFinite(start) && now.getTime() < start) return false
  }
  if (notice.endsAt) {
    const end = new Date(notice.endsAt).getTime()
    if (Number.isFinite(end) && now.getTime() > end) return false
  }
  return true
}

/** 过滤出「当前有效且未被关闭」的公告；被关闭的不再出现。 */
export function filterActiveNotices(
  notices: Notice[],
  dismissed: string[],
  now: Date = new Date()
): Notice[] {
  return notices.filter((notice) => notice && notice.id && isNoticeActive(notice, now) && !dismissed.includes(notice.id))
}

/** 解析 notices.json：兼容顶层数组或 { notices: [...] }；脏数据跳过不抛。 */
export function parseNotices(data: unknown): Notice[] {
  const arr = Array.isArray(data) ? data : ((data as { notices?: unknown })?.notices ?? [])
  if (!Array.isArray(arr)) return []
  return arr.filter(
    (item): item is Notice =>
      !!item &&
      typeof (item as Notice).id === 'string' &&
      typeof (item as Notice).title === 'string' &&
      typeof (item as Notice).source === 'string'
  )
}
