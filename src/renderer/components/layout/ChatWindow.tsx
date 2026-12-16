// src/renderer/components/layout/ChatWindow.tsx
// 右侧聊天窗口 — 自动滚到底部 + 引用 + 背景 + 正在输入

import { useState, useCallback, useRef, useEffect } from 'react'
import { MessageBubble } from '../chat/MessageBubble'
import { InputArea } from '../chat/InputArea'
import { TitleBar } from './TitleBar'
import { SearchBar } from '../search/SearchBar'
import { useChatStore } from '../../stores/chatStore'
import { useChatSessionStore } from '../../stores/chatSessionStore'
import { useChatBgStore } from '../../stores/chatBgStore'
import { useChatListStore } from '../../stores/chatListStore'
import { useContactStore } from '../../stores/contactStore'
import { useUIStore } from '../../stores/uiStore'
import { confirmAction } from '../../stores/confirmStore'
import { invalidateCharacterConfigCache } from '../../hooks/useChat'
import { kvGet, kvSetSync, kvDeleteSync } from '../../ipc/storage'
import { maybeAiPatBack } from '../../lib/patEgg'
import { dustDissolve } from '../../lib/dustDissolve'
import { EmptyChatIcon, WaveIcon, ChevronDownIcon } from '../icons/Icons'
import './ChatWindow.css'

interface QuoteTarget {
  id: string
  content: string
}

/** 长会话一次渲染的最大条数（运行内存优化，2026-12-12）：更早的按需加载 */
const RENDER_WINDOW = 200
const LOAD_MORE_STEP = 200

export function ChatWindow(): React.JSX.Element {
  const messages = useChatStore((s) => s.messages)
  const isLoading = useChatStore((s) => s.isLoading)
  const currentSession = useChatSessionStore((s) => s.currentSession)
  // 2.2.13：当前会话被「仅隐藏」的消息数——工具栏显示「恢复已隐藏」入口
  const hiddenCount = useChatStore((s) =>
    currentSession ? s.hiddenIdsByCharacter[currentSession.id]?.length ?? 0 : 0
  )
  const chatBgStore = useChatBgStore()
  const [quoteMessage, setQuoteMessage] = useState<QuoteTarget | null>(null)
  const [patSuffix, setPatSuffixState] = useState('小脑袋')
  const [objectAvatar, setObjectAvatar] = useState<string | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const [isAutoScroll, setIsAutoScroll] = useState(true)
  const [showSearch, setShowSearch] = useState(false)
  const [highlightMessageId, setHighlightMessageId] = useState<string | null>(null)
  const [deleteMode, setDeleteMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  // 操作失败的一次性提示（删除角色失败原先只进 console，界面上完全没反应）
  const [actionError, setActionError] = useState('')
  // 运行内存优化（2026-12-12）：长会话只渲染最近 RENDER_WINDOW 条，
  // 「加载更早」按需补 200 条——DOM 节点与图片解码占用随会话长度不再无限增长
  const [visibleCount, setVisibleCount] = useState(RENDER_WINDOW)

  // 切角色重置渲染窗口
  useEffect(() => {
    setVisibleCount(RENDER_WINDOW)
  }, [currentSession?.id])

  // 搜索跳转到较早的消息时，自动把渲染窗口扩到包含它
  useEffect(() => {
    if (!highlightMessageId) return
    const index = messages.findIndex((m) => m.id === highlightMessageId)
    if (index < 0) return
    const fromEnd = messages.length - index
    if (fromEnd > visibleCount) {
      setVisibleCount(fromEnd + 20)
    }
  }, [highlightMessageId, messages, visibleCount])
  // 定时器统一登记，切角色 / 卸载时清掉，避免对已卸载组件 setState
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrollFrameRef = useRef<number | null>(null)
  const actionErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showActionError = useCallback((text: string): void => {
    setActionError(text)
    if (actionErrorTimerRef.current) clearTimeout(actionErrorTimerRef.current)
    actionErrorTimerRef.current = setTimeout(() => {
      actionErrorTimerRef.current = null
      setActionError('')
    }, 3200)
  }, [])

  useEffect(() => () => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    if (actionErrorTimerRef.current) clearTimeout(actionErrorTimerRef.current)
    if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current)
  }, [])

  // Ctrl+F 打开搜索
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.ctrlKey && e.key === 'f') {
        e.preventDefault()
        setShowSearch(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // Esc 退出删除模式：进入后只能点标题栏菜单才能出来，键盘用户会被困住
  useEffect(() => {
    if (!deleteMode) return
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setDeleteMode(false)
        setSelectedIds(new Set())
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [deleteMode])

  // 跳转到消息：全部消息都在 DOM 里，直接滚动即可
  const handleJumpToMessage = useCallback((messageId: string): void => {
    const msgElement = document.getElementById(`msg-${messageId}`)
    if (!msgElement) return
    setHighlightMessageId(messageId)
    msgElement.scrollIntoView({ behavior: 'smooth', block: 'center' })
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null
      setHighlightMessageId(null)
    }, 3000)
  }, [])

  // 监听搜索跳转事件
  useEffect(() => {
    const handleJump = (e: Event): void => {
      const detail = (e as CustomEvent).detail
      if (detail?.messageId) {
        handleJumpToMessage(detail.messageId)
      }
    }
    window.addEventListener('search:jumpTo', handleJump)
    return () => window.removeEventListener('search:jumpTo', handleJump)
  }, [handleJumpToMessage])

  // 滚动只用来判断「是否贴着底部」：在底部才自动跟随，往上翻时不打断阅读
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const handleScroll = (): void => {
      const { scrollTop, scrollHeight, clientHeight } = container
      setIsAutoScroll(scrollHeight - scrollTop - clientHeight < 100)
    }
    container.addEventListener('scroll', handleScroll, { passive: true })
    return () => container.removeEventListener('scroll', handleScroll)
  }, [])

  // 消息变化时自动滚到底部
  useEffect(() => {
    if (isAutoScroll && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'auto' })
    }
  }, [messages, isLoading, isAutoScroll])

  // 切换角色：清掉上一段会话的临时 UI 状态并回读该角色的背景/头像/碰一碰后缀
  useEffect(() => {
    // 快速 A→B 连切时，A 的 kvGet 可能晚于 B 返回并覆盖 B 的头像/后缀
    let cancelled = false
    setIsAutoScroll(true)
    setQuoteMessage(null)
    setDeleteMode(false)
    setSelectedIds(new Set())
    setHighlightMessageId(null)
    setActionError('')

    const charId = currentSession?.id
    if (!charId) {
      setPatSuffixState('小脑袋')
      setObjectAvatar(null)
      return () => {
        cancelled = true
      }
    }

    void useChatBgStore.getState().loadBg(charId)
    kvGet<string>(`patSuffix-${charId}`).then((saved) => {
      if (!cancelled) setPatSuffixState(saved || '小脑袋')
    }).catch(() => {
      if (!cancelled) setPatSuffixState('小脑袋')
    })
    kvGet<string>(`char-avatar-${charId}`).then((saved) => {
      if (!cancelled) setObjectAvatar(saved && saved.startsWith('data:image') ? saved : null)
    }).catch(() => {
      if (!cancelled) setObjectAvatar(null)
    })

    if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current)
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto' })
    })
    return () => {
      cancelled = true
    }
  }, [currentSession?.id])
  const chatBg = currentSession?.id ? chatBgStore.getBg(currentSession.id) : '#FFFFFF'

  const handleQuote = useCallback((messageId: string): void => {
    const msg = messages.find((m) => m.id === messageId)
    if (msg) {
      setQuoteMessage({ id: msg.id, content: msg.content })
    }
  }, [messages])

  const handlePat = useCallback((_targetAvatar: string, suffix: string, self?: boolean): void => {
    const charId = useChatStore.getState().currentCharacterId || 'default'
    const { addMessage } = useChatStore.getState()
    const targetName = currentSession?.name || '对方'
    const finalSuffix = suffix || patSuffix
    const { updateLastMessage } = useChatListStore.getState()

    if (self) {
      // 2.1.2：双击己方头像 = 自己碰自己；「AI 随机碰回来」留桩（maybeAiPatBack），当前恒不触发
      const text = `我自己碰了碰我自己的${finalSuffix}`
      addMessage({
        role: 'system',
        content: text,
        type: 'pat',
        metadata: { from: '我自己', to: '我自己', suffix: finalSuffix }
      })
      updateLastMessage(charId, text)

      const aiReply = maybeAiPatBack(targetName, finalSuffix)
      if (aiReply.kind === 'pat') {
        addMessage({
          role: 'system',
          content: aiReply.text,
          type: 'pat',
          metadata: { from: targetName, to: '你', suffix: aiReply.suffix }
        })
        updateLastMessage(charId, aiReply.text)
      }
      return
    }

    // 2.1.2：双击对方头像只出「你碰了碰对方」，不再触发对方回碰（原回碰是 bug）
    const text = `你碰了碰${targetName}的${finalSuffix}`
    addMessage({
      role: 'system',
      content: text,
      type: 'pat',
      metadata: { from: '你', to: targetName, suffix: finalSuffix }
    })
    updateLastMessage(charId, text)
  }, [currentSession?.name, patSuffix])

  const handlePatSuffixChange = useCallback((suffix: string): void => {
    const next = suffix || '小脑袋'
    const charId = useChatSessionStore.getState().currentSession?.id
    if (charId) kvSetSync(`patSuffix-${charId}`, next)
    setPatSuffixState(next)
  }, [])

  const handleAvatarChange = useCallback((dataUrl: string): void => {
    setObjectAvatar(dataUrl)
    const charId = useChatSessionStore.getState().currentSession?.id
    if (charId) {
      kvSetSync(`char-avatar-${charId}`, dataUrl)
      useChatListStore.getState().bumpAvatarVersion(charId)
    }
  }, [])

  // 点头像打开角色详情页（复用通讯录的对象详情），返回时回到聊天
  const handleOpenDetail = useCallback((): void => {
    const charId = useChatSessionStore.getState().currentSession?.id
    if (!charId) return
    useContactStore.getState().setSelectedContactId(charId)
    const ui = useUIStore.getState()
    ui.setDetailReturnView('chat')
    ui.setView('contacts')
  }, [])

  const handleDelete = useCallback(async (): Promise<void> => {
    if (!currentSession?.id) return
    const deletedId = currentSession.id

    try {
      await window.electronAPI?.invoke('character:delete', { id: deletedId })
      invalidateCharacterConfigCache()

      kvDeleteSync(`char-data-${deletedId}`)
      kvDeleteSync(`char-avatar-${deletedId}`)
      kvDeleteSync(`patSuffix-${deletedId}`)
      kvDeleteSync(`chatBg-${deletedId}`)

      useChatStore.getState().clearCharacterMessages(deletedId)
      useChatListStore.getState().removeSession(deletedId)
      useChatSessionStore.getState().setCurrentSession(null)
      setObjectAvatar(null)

      // 删除后自动落到下一个会话，不留空白窗口
      const next = useChatListStore.getState().sessions[0]
      if (next) {
        useChatSessionStore.getState().setCurrentSession({
          id: next.id,
          name: next.name,
          avatar: next.avatar,
          online: next.online
        })
        useChatStore.getState().setCurrentCharacter(next.id)
        // 后端 active_character.json 还指向刚删掉的角色时会被清空，
        // 这里同步切到下一个角色，重启/角色管理页才不会显示「无当前角色」。
        void window.electronAPI?.invoke('character:switch', { id: next.id }).catch((error) => {
          console.warn('[ChatWindow] character:switch after delete failed:', error)
        })
      }
    } catch (error) {
      console.error('删除角色失败:', error)
      const message = error instanceof Error ? error.message : String(error)
      showActionError(`删除失败：${message.slice(0, 60)}`)
    }
  }, [currentSession, showActionError])

  const handleClearQuote = useCallback((): void => {
    setQuoteMessage(null)
  }, [])

  const handleRestoreQuote = useCallback((quote: QuoteTarget): void => {
    setQuoteMessage(quote)
  }, [])

  // 回到最新消息：往上翻完历史后一键滑到底部
  const handleScrollToLatest = useCallback((): void => {
    setIsAutoScroll(true)
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [])

  // 删除模式相关函数
  const toggleDeleteMode = useCallback((): void => {
    setDeleteMode(prev => !prev)
    setSelectedIds(new Set())
  }, [])

  const handleSelectMessage = useCallback((id: string, selected: boolean): void => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (selected) {
        next.add(id)
      } else {
        next.delete(id)
      }
      return next
    })
  }, [])

  const handleSelectAll = useCallback((): void => {
    if (selectedIds.size === messages.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(messages.map(m => m.id)))
    }
  }, [messages, selectedIds.size])

  // 2.1.3：长按菜单选「删除」→ 进入多选删除模式并预选这条
  const handleDeleteRequest = useCallback((messageId: string): void => {
    setDeleteMode(true)
    setSelectedIds(new Set([messageId]))
  }, [])

  // 2.2.13：两档删除——① 仅隐藏：灰飞消散 + 不进 AI 上下文，记录保留可恢复；② 彻底删除：从本地记录移除
  const handleHideSelected = useCallback((): void => {
    if (selectedIds.size === 0) return
    const ids = Array.from(selectedIds)
    for (const id of ids) {
      const row = document.getElementById(`msg-${id}`)
      const target =
        row?.querySelector<HTMLElement>('.message-bubble') ||
        row?.querySelector<HTMLElement>('.message-content') ||
        row
      if (target) dustDissolve(target)
    }
    useChatStore.getState().hideMessages(ids)
    setSelectedIds(new Set())
    setDeleteMode(false)
  }, [selectedIds])

  // 彻底删除：二次确认（不可恢复）后从本地聊天记录文件移除
  const handleDeleteSelected = useCallback(async (): Promise<void> => {
    if (selectedIds.size === 0) return
    const ok = await confirmAction(
      `彻底删除选中的 ${selectedIds.size} 条消息？将从此设备上的聊天记录中移除，不可恢复。`,
      { danger: true }
    )
    if (!ok) return
    const ids = Array.from(selectedIds)
    useChatStore.getState().deleteMessages(ids)
    setSelectedIds(new Set())
    setDeleteMode(false)
  }, [selectedIds])

  // 恢复当前会话已隐藏的消息
  const handleRestoreHidden = useCallback((): void => {
    useChatStore.getState().restoreHiddenMessages()
  }, [])

  // 清空全部：彻底删除当前会话全部聊天记录（含已隐藏的），需二次确认
  const handleClearAll = useCallback(async (): Promise<void> => {
    const store = useChatStore.getState()
    const characterId = store.currentCharacterId || 'default'
    const all = store.messagesByCharacter[characterId] || store.messages
    if (all.length === 0) return
    const ok = await confirmAction(
      `彻底删除当前会话的全部 ${all.length} 条聊天记录（含已隐藏的消息）？将从此设备上移除，不可恢复。`,
      { danger: true }
    )
    if (!ok) return
    for (const msg of store.messages) {
      const row = document.getElementById(`msg-${msg.id}`)
      const target =
        row?.querySelector<HTMLElement>('.message-bubble') ||
        row?.querySelector<HTMLElement>('.message-content') ||
        row
      if (target) dustDissolve(target)
    }
    store.deleteMessages(all.map((m) => m.id))
    setSelectedIds(new Set())
    setDeleteMode(false)
  }, [])

  const displayName = currentSession?.name || '选择一个聊天'
  const isOnline = currentSession?.online ?? false

  const displayAvatar = (objectAvatar && objectAvatar.startsWith('data:image'))
    ? objectAvatar
    : (currentSession?.avatar || '💬')

  const bgStyle: React.CSSProperties = chatBg.startsWith('data:') || chatBg.startsWith('http')
    ? { backgroundImage: `url(${chatBg})`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : { backgroundColor: chatBg }

  return (
    <div className="chat-window">
      <TitleBar
        name={displayName}
        avatar={objectAvatar || displayAvatar}
        online={isOnline}
        isTyping={isLoading}
        currentPatSuffix={patSuffix}
        onPatSuffixChange={handlePatSuffixChange}
        onAvatarChange={handleAvatarChange}
        onOpenDetail={handleOpenDetail}
        onDelete={handleDelete}
        onSearch={() => setShowSearch(true)}
        onToggleDeleteMode={toggleDeleteMode}
        deleteMode={deleteMode}
        characterId={currentSession?.id}
      />

      <SearchBar
        visible={showSearch}
        onClose={() => setShowSearch(false)}
        onJumpTo={handleJumpToMessage}
      />

      {actionError && (
        <div className="chat-window__notice" role="alert">{actionError}</div>
      )}

      {/* 删除模式工具栏 */}
      {deleteMode && (
        <div className="chat-window__delete-toolbar">
          <label className="chat-window__delete-select-all">
            <input
              type="checkbox"
              checked={selectedIds.size === messages.length && messages.length > 0}
              onChange={handleSelectAll}
            />
            <span>全选 ({selectedIds.size}/{messages.length})</span>
          </label>
          <button
            className="chat-window__delete-btn"
            onClick={handleHideSelected}
            disabled={selectedIds.size === 0}
            title="仅隐藏：不显示、也不再发给 AI；聊天记录仍保留在本地，可随时恢复"
          >
            仅隐藏 ({selectedIds.size})
          </button>
          <button
            className="chat-window__delete-btn chat-window__delete-btn--danger"
            onClick={() => void handleDeleteSelected()}
            disabled={selectedIds.size === 0}
            title="彻底删除：从此设备上的聊天记录文件中移除，不可恢复"
          >
            彻底删除 ({selectedIds.size})
          </button>
          {hiddenCount > 0 && (
            <button
              className="chat-window__delete-btn chat-window__delete-btn--warning"
              onClick={handleRestoreHidden}
              title="恢复当前会话所有已隐藏的消息"
            >
              恢复已隐藏 ({hiddenCount})
            </button>
          )}
          <button
            className="chat-window__delete-btn chat-window__delete-btn--danger"
            onClick={() => void handleClearAll()}
            title="彻底删除当前会话全部聊天记录（含已隐藏），不可恢复"
          >
            清空全部
          </button>
          <button
            className="chat-window__delete-btn"
            onClick={toggleDeleteMode}
          >
            取消
          </button>
        </div>
      )}

      <div className="chat-window__messages-wrap">
      <div className="chat-window__messages" ref={containerRef} style={bgStyle}>
        {!currentSession ? (
          <div className="chat-window__empty">
            <div className="chat-window__empty-icon"><EmptyChatIcon size={56} /></div>
            <div className="chat-window__empty-title">选择一个聊天</div>
            <div className="chat-window__empty-subtitle">从左侧列表选择一个对话开始</div>
          </div>
        ) : messages.length === 0 ? (
          <div className="chat-window__empty">
            <div className="chat-window__empty-icon"><WaveIcon size={56} /></div>
            <div className="chat-window__empty-title">开始聊天吧</div>
            <div className="chat-window__empty-subtitle">发送一条消息，和TA说说话</div>
          </div>
        ) : (
          <>
            {messages.length > visibleCount && (
              <button
                type="button"
                className="chat-window__load-earlier"
                onClick={() => setVisibleCount((count) => Math.min(messages.length, count + LOAD_MORE_STEP))}
              >
                加载更早的 {Math.min(messages.length - visibleCount, LOAD_MORE_STEP)} 条消息
              </button>
            )}
            {messages.slice(-visibleCount).map((msg) => (
              <MessageBubble
                key={msg.id}
                id={msg.id}
                role={msg.role}
                content={msg.content}
                type={msg.type}
                time={new Date(msg.timestamp).toLocaleTimeString('zh-CN', {
                  hour: '2-digit',
                  minute: '2-digit'
                })}
                avatar={msg.role === 'assistant' ? displayAvatar : undefined}
                status={msg.status}
                metadata={msg.metadata}
                reasoning={msg.reasoning}
                onQuote={handleQuote}
                onDeleteRequest={handleDeleteRequest}
                onPat={handlePat}
                onAvatarClick={handleOpenDetail}
                highlight={msg.id === highlightMessageId}
                selectMode={deleteMode}
                selected={selectedIds.has(msg.id)}
                onSelect={handleSelectMessage}
              />
            ))}
            <div ref={messagesEndRef} />
          </>
        )}
      </div>
        {currentSession && messages.length > 0 && !isAutoScroll && (
          <button
            type="button"
            className="chat-window__scroll-latest"
            onClick={handleScrollToLatest}
            title="回到最新消息"
          >
            <ChevronDownIcon size={15} />
            回到最新
          </button>
        )}
      </div>

      <InputArea
        quoteMessage={quoteMessage}
        onClearQuote={handleClearQuote}
        onRestoreQuote={handleRestoreQuote}
        disabled={!currentSession?.id}
        busy={isLoading}
        characterId={currentSession?.id}
        onOpenHistory={() => setShowSearch(true)}
      />
    </div>
  )
}
