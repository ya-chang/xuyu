// src/renderer/components/layout/MobileShell.tsx
// 移动端外壳（QQ 式）：底部 4 Tab + 列表→详情推入式导航。
// 消息(ChatList→ChatWindow) / 通讯录(ContactList→ContactDetail) / 动态(MomentsPage) / 我的(角色管理·插件中心·设置)。
// 桌面布局零改动：AppLayout 只在 isMobile 时整棵替换为本组件。

import { useState, useCallback } from 'react'
import { ChatList } from './ChatList'
import { ChatWindow } from './ChatWindow'
import { ContactList } from '../contacts/ContactList'
import { ContactDetail } from '../contacts/ContactDetail'
import { CharacterSelector } from '../characters/CharacterSelector'
import { PluginCenter } from '../plugins/PluginCenter'
import { MomentsPage } from '../moments/MomentsPage'
import { SettingsPanel } from '../settings/SettingsPanel'
import { ErrorBoundary } from '../ErrorBoundary'
import { ChatIcon, ContactsIcon, CameraIcon, SettingsIcon, SparklesIcon, PuzzleIcon } from '../icons/Icons'
import { AvatarFallback, isPlaceholderAvatar } from '../ui/AvatarIcon'
import { useUIStore, type ViewType } from '../../stores/uiStore'
import { useUnreadStore } from '../../stores/unreadStore'
import { useChatSessionStore } from '../../stores/chatSessionStore'
import { useUserStore } from '../../stores/userStore'
import './MobileShell.css'

type MobileTab = 'chat' | 'contacts' | 'moments' | 'mine'

const TAB_ITEMS: Array<{ id: MobileTab; icon: typeof ChatIcon; label: string }> = [
  { id: 'chat', icon: ChatIcon, label: '消息' },
  { id: 'contacts', icon: ContactsIcon, label: '通讯录' },
  { id: 'moments', icon: CameraIcon, label: '动态' },
  { id: 'mine', icon: SettingsIcon, label: '我的' }
]

/** 详情页顶栏：‹ 返回 + 标题。 */
function MobileDetailBar({
  title,
  onBack
}: {
  title: string
  onBack: () => void
}): React.JSX.Element {
  return (
    <div className="mobile-detail-bar">
      <button className="mobile-detail-bar__back" onClick={onBack} aria-label="返回">
        ‹
      </button>
      <div className="mobile-detail-bar__title">{title}</div>
      <div className="mobile-detail-bar__right" />
    </div>
  )
}

export function MobileShell(): React.JSX.Element {
  const currentView = useUIStore((s) => s.currentView)
  const setView = useUIStore((s) => s.setView)
  const totalUnread = useUnreadStore((s) => s.totalUnread)
  const currentSession = useChatSessionStore((s) => s.currentSession)
  const name = useUserStore((s) => s.name)
  const avatar = useUserStore((s) => s.avatar)
  const signature = useUserStore((s) => s.signature)
  const [chatOpen, setChatOpen] = useState(false)
  const [contactOpen, setContactOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  // currentView 是唯一真源：characters/plugins 归入「我的」域；设置是本地子页。
  const tab: MobileTab =
    currentView === 'contacts'
      ? 'contacts'
      : currentView === 'moments'
        ? 'moments'
        : currentView === 'chat' || currentView === 'music'
          ? 'chat'
          : 'mine'

  const handleTab = useCallback(
    (next: MobileTab) => {
      if (next === tab) {
        // QQ 行为：再点当前 Tab 回到该 Tab 顶层
        if (next === 'chat') setChatOpen(false)
        if (next === 'contacts') setContactOpen(false)
        if (next === 'mine') {
          setSettingsOpen(false)
          setView('mine')
        }
        return
      }
      setSettingsOpen(false)
      setView(next as ViewType)
    },
    [tab, setView]
  )

  return (
    <div className="mobile-shell">
      <div className="mobile-shell__body">
        {tab === 'chat' &&
          (chatOpen ? (
            <ErrorBoundary section="聊天">
              <div className="mobile-detail">
                <MobileDetailBar title={currentSession?.name ?? '聊天'} onBack={() => setChatOpen(false)} />
                <div className="mobile-detail__content">
                  <ChatWindow />
                </div>
              </div>
            </ErrorBoundary>
          ) : (
            <ErrorBoundary section="会话列表">
              <ChatList onSessionOpen={() => setChatOpen(true)} />
            </ErrorBoundary>
          ))}
        {tab === 'contacts' &&
          (contactOpen ? (
            <ErrorBoundary section="联系人详情">
              <div className="mobile-detail">
                <MobileDetailBar title="详细资料" onBack={() => setContactOpen(false)} />
                <div className="mobile-detail__content">
                  <ContactDetail />
                </div>
              </div>
            </ErrorBoundary>
          ) : (
            <ErrorBoundary section="通讯录">
              <ContactList onContactOpen={() => setContactOpen(true)} />
            </ErrorBoundary>
          ))}
        {tab === 'moments' && (
          <ErrorBoundary section="动态">
            <MomentsPage />
          </ErrorBoundary>
        )}
        {tab === 'mine' && (
          <ErrorBoundary section="我的">
            {currentView === 'characters' ? (
              <div className="mobile-detail">
                <MobileDetailBar title="角色管理" onBack={() => setView('mine')} />
                <div className="mobile-detail__content">
                  <CharacterSelector />
                </div>
              </div>
            ) : currentView === 'plugins' ? (
              <div className="mobile-detail">
                <MobileDetailBar title="插件中心" onBack={() => setView('mine')} />
                <div className="mobile-detail__content">
                  <PluginCenter />
                </div>
              </div>
            ) : settingsOpen ? (
              <div className="mobile-detail">
                <MobileDetailBar title="设置" onBack={() => setSettingsOpen(false)} />
                <div className="mobile-detail__content mobile-detail__content--settings">
                  <SettingsPanel onClose={() => setSettingsOpen(false)} />
                </div>
              </div>
            ) : (
              <MobileMineHome
                name={name}
                avatar={avatar}
                signature={signature}
                onCharacters={() => setView('characters')}
                onPlugins={() => setView('plugins')}
                onSettings={() => setSettingsOpen(true)}
              />
            )}
          </ErrorBoundary>
        )}
      </div>

      <nav className="mobile-tabbar" aria-label="主导航">
        {TAB_ITEMS.map((item) => {
          const Icon = item.icon
          return (
            <button
              key={item.id}
              className={`mobile-tabbar__item ${tab === item.id ? 'mobile-tabbar__item--active' : ''}`}
              onClick={() => handleTab(item.id)}
              aria-label={item.label}
              aria-current={tab === item.id ? 'page' : undefined}
            >
              <span className="mobile-tabbar__icon">
                <Icon size={22} />
                {item.id === 'chat' && totalUnread > 0 && (
                  <span className="mobile-tabbar__badge">{totalUnread > 99 ? '99+' : totalUnread}</span>
                )}
              </span>
              <span className="mobile-tabbar__label">{item.label}</span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}

/** 「我的」页：头像昵称 + 功能入口（角色管理 / 插件中心 / 设置）。 */
function MobileMineHome({
  name,
  avatar,
  signature,
  onCharacters,
  onPlugins,
  onSettings
}: {
  name: string
  avatar: string
  signature: string
  onCharacters: () => void
  onPlugins: () => void
  onSettings: () => void
}): React.JSX.Element {
  return (
    <div className="mobile-mine">
      <div className="mobile-mine__profile">
        <div className="mobile-mine__avatar">
          {avatar && !isPlaceholderAvatar(avatar) ? (
            <img src={avatar} alt={name} />
          ) : (
            <AvatarFallback kind="user" size={56} />
          )}
        </div>
        <div className="mobile-mine__meta">
          <div className="mobile-mine__name">{name || '未设置昵称'}</div>
          <div className="mobile-mine__signature">{signature || '这个人很酷，什么都没写'}</div>
        </div>
      </div>
      <div className="mobile-mine__rows">
        <button className="mobile-mine__row" onClick={onCharacters}>
          <span className="mobile-mine__row-icon"><SparklesIcon size={20} /></span>
          <span className="mobile-mine__row-label">角色管理</span>
          <span className="mobile-mine__row-arrow">›</span>
        </button>
        <button className="mobile-mine__row" onClick={onPlugins}>
          <span className="mobile-mine__row-icon"><PuzzleIcon size={20} /></span>
          <span className="mobile-mine__row-label">插件中心</span>
          <span className="mobile-mine__row-arrow">›</span>
        </button>
        <button className="mobile-mine__row" onClick={onSettings}>
          <span className="mobile-mine__row-icon"><SettingsIcon size={20} /></span>
          <span className="mobile-mine__row-label">设置</span>
          <span className="mobile-mine__row-arrow">›</span>
        </button>
      </div>
    </div>
  )
}
