// 2.2.14：活动公告板（P1）——本地公告卡片，非联网弹窗广告。
// 启动后从官方 registry 同域拉 notices.json（LXI→raw→Pages 三级兜底），只展示
// 「有效且未关闭」的公告；断网/失败完全静默、零打扰；每条可「不再显示」，带来源标识。
import { useEffect, useState } from 'react'
import {
  filterActiveNotices,
  parseNotices,
  dismissNotice,
  getDismissedNotices,
  type Notice
} from '../../lib/notices'
import './NoticeBoard.css'

const DEFAULT_NOTICES_URL = 'https://xuyu.lxi.be/notices.json'
const FALLBACK_NOTICE_URLS = [
  'https://raw.githubusercontent.com/ya-chang/xuyu-plugins/main/notices.json',
  'https://ya-chang.github.io/xuyu-plugins/notices.json'
]

async function fetchNoticesChain(): Promise<Notice[]> {
  for (const url of [DEFAULT_NOTICES_URL, ...FALLBACK_NOTICE_URLS]) {
    try {
      const data = (await window.electronAPI?.invoke('notice:list', { url })) as unknown
      const list = parseNotices(data)
      if (list.length > 0) return list
    } catch {
      // 静默降级到下一个源；全部失败就当没有公告，不打扰用户
    }
  }
  return []
}

export function NoticeBoard(): React.JSX.Element | null {
  const [notices, setNotices] = useState<Notice[]>([])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const list = await fetchNoticesChain()
      if (cancelled) return
      setNotices(filterActiveNotices(list, getDismissedNotices()))
    })()
    return () => {
      cancelled = true
    }
  }, [])

  if (notices.length === 0) return null

  const current = notices[0]
  const handleClose = (): void => {
    dismissNotice(current.id)
    setNotices((prev) => prev.filter((n) => n.id !== current.id))
  }

  return (
    <div className="notice-board" role="status">
      <div className="notice-board__head">
        <span className="notice-board__tag">活动</span>
        <span className="notice-board__source">来源：{current.source}</span>
        <button className="notice-board__close" onClick={handleClose} title="不再显示">
          ✕
        </button>
      </div>
      <div className="notice-board__title">{current.title}</div>
      {current.body && <div className="notice-board__body">{current.body}</div>}
      {current.url && (
        <a className="notice-board__link" href={current.url} target="_blank" rel="noopener noreferrer">
          查看详情 →
        </a>
      )}
    </div>
  )
}
