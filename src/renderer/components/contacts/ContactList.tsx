// src/renderer/components/contacts/ContactList.tsx
// 通讯录 — 左侧列表，点击选中后右侧显示详情

import { useState, useEffect } from 'react'
import { useChatListStore } from '../../stores/chatListStore'
import { useContactStore } from '../../stores/contactStore'
import { kvGetSync, kvGet } from '../../ipc/storage'
import { SearchIcon, MinimizeIcon, MaximizeIcon, CloseIcon } from '../icons/Icons'
import { useUIStore } from '../../stores/uiStore'
import { AvatarFallback, isPlaceholderAvatar } from '../ui/AvatarIcon'
import './ContactList.css'

export function ContactList({ onContactOpen }: { onContactOpen?: () => void } = {}): React.JSX.Element {
  const sessions = useChatListStore((s) => s.sessions)
  const [searchText, setSearchText] = useState('')
  const selectedContactId = useContactStore((s) => s.selectedContactId)
  const setSelectedContactId = useContactStore((s) => s.setSelectedContactId)

  const filteredSessions = sessions.filter((s) =>
    s.name.toLowerCase().includes(searchText.toLowerCase())
  )

  const stopDrag = (e: React.MouseEvent): void => e.stopPropagation()

  return (
    <div className="contact-list">
      <div className="contact-list__header" data-tauri-drag-region>
        <span className="contact-list__title">通讯录</span>
        <div className="contact-list__window-controls">
          <button className="contact-list__win-btn" onClick={() => window.electronAPI?.minimize()} onMouseDown={stopDrag} title="最小化" aria-label="最小化">
            <MinimizeIcon size={12} />
          </button>
          <button className="contact-list__win-btn" onClick={() => window.electronAPI?.maximize()} onMouseDown={stopDrag} title="最大化" aria-label="最大化">
            <MaximizeIcon size={12} />
          </button>
          <button className="contact-list__win-btn contact-list__win-btn--close" onClick={() => window.electronAPI?.close()} onMouseDown={stopDrag} title="关闭" aria-label="关闭窗口">
            <CloseIcon size={12} />
          </button>
        </div>
      </div>

      <div className="contact-list__search">
        <div className="contact-list__search-wrapper">
          <span className="contact-list__search-icon"><SearchIcon size={15} /></span>
          <input
            type="text"
            className="contact-list__search-input"
            placeholder="搜索联系人"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
        </div>
      </div>

      <div className="contact-list__section">
        <div className="contact-list__section-title">聊天对象</div>
        {filteredSessions.map((session) => (
          <ContactListItem
            key={session.id}
            session={session}
            selected={session.id === selectedContactId}
            onClick={() => {
              // 从通讯录点开的详情，返回时回通讯录（覆盖从聊天页带过来的返回标记）
              useUIStore.getState().setDetailReturnView('contacts')
              setSelectedContactId(session.id)
              // 移动端外壳监听：详情推入（桌面不传该回调，行为不变）
              onContactOpen?.()
            }}
          />
        ))}
        {filteredSessions.length === 0 && (
          <div className="contact-list__empty">暂无联系人</div>
        )}
      </div>
    </div>
  )
}

// ============================================================
// 联系人列表项 — 支持图片头像 + 选中高亮
// ============================================================

function ContactListItem({ session, selected, onClick }: {
  session: { id: string; name: string; avatar: string; online: boolean; avatarVersion: number }
  selected: boolean
  onClick: () => void
}): React.JSX.Element {
  const [customAvatar, setCustomAvatar] = useState<string | null>(() => {
    return kvGetSync<string>(`char-avatar-${session.id}`)
  })

  useEffect(() => {
    kvGet<string>(`char-avatar-${session.id}`).then((saved) => {
      setCustomAvatar(saved && saved.startsWith('data:image') ? saved : null)
    })
  }, [session.id, session.avatarVersion])

  const isImage = (customAvatar && customAvatar.startsWith('data:image')) || session.avatar.startsWith('data:image')
  const displayAvatar = isImage ? (customAvatar || session.avatar) : session.avatar

  return (
    <div
      className={`contact-list__item ${selected ? 'contact-list__item--selected' : ''}`}
      onClick={onClick}
      role="button"
      tabIndex={0}
      aria-current={selected ? 'true' : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick()
        }
      }}
    >
      <div className="contact-list__item-avatar">
        {isImage ? (
          <img src={displayAvatar} alt="avatar" className="contact-list__item-avatar-img" />
        ) : isPlaceholderAvatar(displayAvatar) ? (
          <AvatarFallback kind="bot" size={26} />
        ) : (
          <span className="contact-list__item-emoji">{displayAvatar}</span>
        )}
        {session.online && <span className="contact-list__item-online-dot" />}
      </div>
      <div className="contact-list__item-info">
        <span className="contact-list__item-name">{session.name}</span>
        <span className="contact-list__item-detail">
          {session.online ? '在线' : '离线'}
        </span>
      </div>
    </div>
  )
}
