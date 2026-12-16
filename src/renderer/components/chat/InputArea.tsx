// src/renderer/components/chat/InputArea.tsx
// 聊天输入区域 — 引用回复 + 文件占位 + 聊天记录搜索

import { useState, useRef, useEffect, useMemo } from 'react'
import { useChat, loadCharacterConfigList } from '../../hooks/useChat'
import { useChatStore } from '../../stores/chatStore'
import { contextWindowFor, estimateMessagesTokens, estimateTokens, formatTokens, formatTokensExact, readContextOverride, writeContextOverride, CONTEXT_PRESETS } from '../../lib/tokenUsage'
import {
  loadCompressed,
  saveCompressed,
  compressMessages,
  effectiveContextTokens,
  canCompress,
  compressedKvKey,
  type CompressedContext
} from '../../lib/contextCompress'
import { kvSetSync } from '../../ipc/storage'
import { FileIcon, HistoryIcon, StickerIcon, EmojiIcon, RedPacketIcon, CloseIcon, CompressIcon } from '../icons/Icons'
import { StickerPanel } from './StickerPanel'
import { EmojiPicker } from './EmojiPicker'
import { RedPacketPanel } from './RedPacketPanel'
import type { EmojiItem } from '../../data/emojiCatalog'
import './InputArea.css'

interface InputAreaProps {
  quoteMessage?: { id: string; content: string } | null
  onClearQuote?: () => void
  /** 发送被并发锁拒绝时还原引用条（与还原输入原文配套） */
  onRestoreQuote?: (quote: { id: string; content: string }) => void
  /** 没有选中角色：整个输入区不可用 */
  disabled?: boolean
  /** AI 正在回复：可以继续打字，但不能发送 */
  busy?: boolean
  characterId?: string
  onOpenHistory?: () => void
}

const MAX_TEXTAREA_HEIGHT = 160

export function InputArea({ quoteMessage, onClearQuote, onRestoreQuote, disabled, busy, characterId, onOpenHistory }: InputAreaProps): React.JSX.Element {
  const [inputValue, setInputValue] = useState('')
  const [modelInfo, setModelInfo] = useState<{ provider: string; model: string } | null>(null)
  const [ctxMenuOpen, setCtxMenuOpen] = useState(false)
  const [ctxOverride, setCtxOverride] = useState<number | null>(null)
  const [compressed, setCompressed] = useState<CompressedContext | null>(null)
  const ctxWrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [stickerOpen, setStickerOpen] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [redPacketOpen, setRedPacketOpen] = useState(false)
  const { messages: chatMessages, sendMessage, sendEmojiMessage, sendRedPacketMessage } = useChat()
  const messages = Array.isArray(chatMessages) ? chatMessages : []
  // 2.2.13：上下文计数口径与发送请求一致——只算会真正发给模型的消息；仅隐藏的消息不算
  const allMessages = useChatStore((s) => (characterId ? s.messagesByCharacter[characterId] : s.messages)) ?? messages
  const hiddenIds = useChatStore((s) => (characterId ? s.hiddenIdsByCharacter[characterId] : undefined))
  const contextMessages = useMemo(() => {
    if (!hiddenIds || hiddenIds.length === 0) return allMessages
    const hiddenSet = new Set(hiddenIds)
    return allMessages.filter((m) => !hiddenSet.has(m.id))
  }, [allMessages, hiddenIds])

  // 读当前角色的模型，用来把上下文用量换算成百分比（走 useChat 的 5 秒缓存）
  useEffect(() => {
    if (!characterId) {
      setModelInfo(null)
      return
    }
    let alive = true
    void loadCharacterConfigList()
      .then((list) => {
        if (!alive) return
        const config = list.find((item) => item.id === characterId)
        if (config) {
          setModelInfo({
            provider: String(config.provider ?? ''),
            model: String(config.model ?? '')
          })
        }
      })
      .catch(() => {
        /* 读不到就按默认窗口显示，不影响输入 */
      })
    return () => {
      alive = false
    }
  }, [characterId])

  // 手动设定过窗口就用手动值，否则按模型名自动推断
  useEffect(() => {
    setCtxOverride(readContextOverride(modelInfo?.provider ?? '', modelInfo?.model ?? ''))
  }, [modelInfo?.provider, modelInfo?.model])

  // 上下文压缩状态（每角色一份，持久化在 kv：ctx-compressed-<角色id>）
  // 注意：用裸 invoke 读取而非 kvGet——kvGet 会把“读到的空值”写回同步缓存，
  // 若读取晚于用户手动压缩返回，会把刚保存的压缩状态覆盖成空（竞态）。
  const compressedTouchedRef = useRef(false)
  useEffect(() => {
    if (!characterId) {
      setCompressed(null)
      return
    }
    let alive = true
    setCompressed(loadCompressed(characterId))
    void window.electronAPI
      ?.invoke('kv:get', compressedKvKey(characterId))
      .then((saved: unknown) => {
        if (!alive || compressedTouchedRef.current) return
        if (saved && typeof saved === 'object' && typeof (saved as CompressedContext).summary === 'string') {
          // 回填同步缓存，供发送链路（useChat）按角色同步读取
          kvSetSync(compressedKvKey(characterId), saved)
          setCompressed(saved as CompressedContext)
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [characterId])

  // 点空白处收起「上下文窗口」菜单
  useEffect(() => {
    if (!ctxMenuOpen) return
    const handleDown = (event: MouseEvent): void => {
      if (ctxWrapRef.current && !ctxWrapRef.current.contains(event.target as Node)) {
        setCtxMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleDown)
    return () => document.removeEventListener('mousedown', handleDown)
  }, [ctxMenuOpen])

  // 历史 token 只随消息变化；输入框内的文字单独估算，避免每次敲键都重算整段历史。
  // 2026-12-12：口径改为「压缩后的有效占用」——未压缩时=全量（旧口径不变），
  // 压缩后=摘要 + 未归档的活消息。胶囊显示的就是这个未压缩/已压缩后的占用长度。
  const historyTokens = useMemo(
    () => effectiveContextTokens(contextMessages, compressed),
    [contextMessages, compressed]
  )
  const contextTokens = historyTokens + estimateTokens(inputValue)
  const autoLimit = contextWindowFor(modelInfo?.provider ?? '', modelInfo?.model ?? '')
  const contextLimit = ctxOverride ?? autoLimit
  const contextPercent = Math.min(100, Math.round((contextTokens / contextLimit) * 100))
  const contextLevel = contextPercent >= 90 ? 'danger' : contextPercent >= 70 ? 'warn' : 'ok'

  // ===== 上下文压缩（2026-12-12）：手动按钮 + 达到窗口上限自动压缩 =====
  const autoCompressGuard = useRef(false)
  const handleCompressContext = (): void => {
    const next = compressMessages(messages, compressed)
    if (!next || next.removedCount === (compressed?.removedCount ?? 0)) return
    compressedTouchedRef.current = true
    saveCompressed(characterId || 'default', next)
    setCompressed(next)
  }

  useEffect(() => {
    if (!characterId) return
    if (contextTokens < contextLimit) {
      autoCompressGuard.current = false
      return
    }
    if (autoCompressGuard.current) return
    if (!canCompress(messages, compressed)) return
    autoCompressGuard.current = true
    const next = compressMessages(messages, compressed)
    if (next && next.removedCount > (compressed?.removedCount ?? 0)) {
      compressedTouchedRef.current = true
      saveCompressed(characterId, next)
      setCompressed(next)
    }
  }, [characterId, contextTokens, contextLimit, messages, compressed])

  // 多行输入自动增高（1~5 行左右），不再固定挤在一条线上滚动
  useEffect(() => {
    const element = inputRef.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`
  }, [inputValue])

  const handleSend = (): void => {
    const text = inputValue.trim()
    if (!text || disabled || busy) return
    // 先清空，让输入框立刻有反馈；被并发锁拒绝时再把原文放回去
    setInputValue('')
    // 2.1.3：带上引用消息 id（此前漏传，引用只显示不进 AI 上下文，AI「看不见」引用句）
    const quoted = quoteMessage
    const quotedId = quoted?.id
    // 发送即清引用条：原来挂在 sendMessage 的 .then() 里，而 sendMessage 要等 AI
    // 整轮回复完才 resolve，导致引用条整轮都赖在输入框上。改成和 inputValue 一样
    // 乐观清除，被并发锁拒绝时连同原文一起还原。
    if (quotedId) onClearQuote?.()
    const pending = quotedId ? sendMessage(text, quotedId) : sendMessage(text)
    if (pending && typeof pending.then === 'function') {
      void pending.then((accepted) => {
        if (accepted === false) {
          setInputValue((current) => current || text)
          if (quoted) onRestoreQuote?.(quoted)
        }
      })
    }
    inputRef.current?.focus()
  }

  const handleKeyDown = (e: React.KeyboardEvent): void => {
    // 中文输入法选词时的 Enter 是「上屏」，不能当发送
    const native = e.nativeEvent as KeyboardEvent & { isComposing?: boolean; keyCode?: number }
    if (native?.isComposing || native?.keyCode === 229) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  // 内置表情插到光标处（加在文字后面就是把光标放句尾点）
  const insertEmoji = (item: EmojiItem): void => {
    const element = inputRef.current
    const start = element?.selectionStart ?? inputValue.length
    const end = element?.selectionEnd ?? inputValue.length
    setInputValue(inputValue.slice(0, start) + item.char + inputValue.slice(end))
    requestAnimationFrame(() => {
      element?.focus()
      const caret = start + item.char.length
      element?.setSelectionRange(caret, caret)
    })
  }

  return (
    <div className="input-area">
      {quoteMessage && (
        <div className="input-area__quote">
          <span className="input-area__quote-content">{quoteMessage.content}</span>
          <button className="input-area__quote-close" onClick={onClearQuote} aria-label="取消引用">
            <CloseIcon size={12} />
          </button>
        </div>
      )}

      {/* 工具栏（输入框上方） */}
      <div className="input-area__toolbar">
        <div className="input-area__toolbar-left">
          <div className="input-area__emoji-wrapper" data-slot="emoji">
            <button
              className={`input-area__tool-btn ${emojiOpen ? 'input-area__tool-btn--active' : ''}`}
              title="表情"
              aria-label="表情"
              disabled={disabled}
              onClick={() => setEmojiOpen((open) => !open)}
            >
              <EmojiIcon size={19} />
            </button>
            {emojiOpen && !disabled && (
              <EmojiPicker onPick={insertEmoji} onClose={() => setEmojiOpen(false)} />
            )}
          </div>
          <div className="input-area__emoji-wrapper" data-slot="sticker">
            <button
              className={`input-area__tool-btn ${stickerOpen ? 'input-area__tool-btn--active' : ''}`}
              title="表情包"
              aria-label="表情包"
              disabled={disabled}
              onClick={() => setStickerOpen((open) => !open)}
            >
              <StickerIcon size={19} />
            </button>
            {stickerOpen && !disabled && (
              <StickerPanel
                onPick={(sticker) => sendEmojiMessage(sticker.id, sticker.dataUrl)}
                onClose={() => setStickerOpen(false)}
              />
            )}
          </div>
          <div className="input-area__emoji-wrapper" data-slot="red-packet">
            <button
              className={`input-area__tool-btn ${redPacketOpen ? 'input-area__tool-btn--active' : ''}`}
              title="红包/转账"
              aria-label="红包/转账"
              disabled={disabled}
              onClick={() => setRedPacketOpen((open) => !open)}
            >
              <RedPacketIcon size={19} />
            </button>
            {redPacketOpen && !disabled && (
              <RedPacketPanel
                onSend={(meta) => sendRedPacketMessage(meta)}
                onClose={() => setRedPacketOpen(false)}
              />
            )}
          </div>
          <button
            className="input-area__tool-btn input-area__tool-btn--disabled"
            title="文件发送暂未开放"
            aria-label="文件发送暂未开放"
            data-slot="file"
            disabled
          >
            <FileIcon size={19} />
          </button>
          <button
            className="input-area__tool-btn"
            title="搜索聊天记录 (Ctrl+F)"
            aria-label="搜索聊天记录"
            data-slot="history"
            onClick={onOpenHistory}
            disabled={!onOpenHistory}
          >
            <HistoryIcon size={19} />
          </button>
          <div className="input-area__context-wrap" ref={ctxWrapRef}>
            <button
              type="button"
              className={`input-area__context input-area__context--${contextLevel}`}
              onClick={() => setCtxMenuOpen((open) => !open)}
              aria-haspopup="true"
              aria-expanded={ctxMenuOpen}
              title={`当前对话约 ${contextTokens.toLocaleString()} tokens，窗口 ${contextLimit.toLocaleString()} tokens（按字符估算）。点一下可手动调整窗口大小${compressed ? `；已压缩 ${compressed.removedCount} 条较早消息为摘要` : ''}`}
            >
              <span className="input-area__context-bar" aria-hidden="true">
                <span style={{ width: `${contextPercent}%` }} />
              </span>
              <span className="input-area__context-text">
                上下文 ≈{formatTokensExact(contextTokens)} / {formatTokens(contextLimit)} · {contextPercent}%
              </span>
              {ctxOverride ? <span className="input-area__context-tag">手动</span> : null}
              {compressed ? <span className="input-area__context-tag">已压缩</span> : null}
            </button>
            {ctxMenuOpen && (
              <div className="input-area__ctx-menu" role="menu">
                <div className="input-area__ctx-menu-title">上下文窗口大小</div>
                <button
                  type="button"
                  role="menuitem"
                  className={`input-area__ctx-item ${ctxOverride ? '' : 'input-area__ctx-item--active'}`}
                  onClick={() => {
                    setCtxOverride(null)
                    writeContextOverride(modelInfo?.provider ?? '', modelInfo?.model ?? '', null)
                    setCtxMenuOpen(false)
                  }}
                >
                  自动（{formatTokens(autoLimit)}）
                </button>
                {CONTEXT_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    role="menuitem"
                    className={`input-area__ctx-item ${ctxOverride === preset.value ? 'input-area__ctx-item--active' : ''}`}
                    onClick={() => {
                      setCtxOverride(preset.value)
                      writeContextOverride(modelInfo?.provider ?? '', modelInfo?.model ?? '', preset.value)
                      setCtxMenuOpen(false)
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
                <div className="input-area__ctx-menu-hint">只影响上面的百分比提醒，不改实际请求</div>
              </div>
            )}
          </div>
          <button
            type="button"
            className="input-area__tool-btn input-area__compress-btn"
            title="压缩上下文：把较早的消息合成摘要以减少占用（时间线原文保留）"
            aria-label="压缩上下文"
            data-slot="compress-context"
            disabled={!canCompress(messages, compressed)}
            onClick={handleCompressContext}
          >
            <CompressIcon size={15} />
          </button>
        </div>
      </div>

      {/* 输入框 */}
      <textarea
        ref={inputRef}
        className="input-area__textarea"
        value={inputValue}
        onChange={(e) => setInputValue(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={
          disabled
            ? '请先选择一个角色'
            : busy
              ? 'TA 正在回复，可以先打字…'
              : '输入消息...'
        }
        disabled={disabled}
        rows={1}
      />

      {/* 底部：发送按钮 */}
      <div className="input-area__footer">
        <span className="input-area__footer-hint">Enter 发送，Shift+Enter 换行</span>
        <button
          className={`input-area__send-btn ${inputValue.trim() && !disabled && !busy ? 'input-area__send-btn--active' : ''}`}
          onClick={handleSend}
          data-slot="send"
          disabled={!inputValue.trim() || disabled || busy}
        >
          发送
        </button>
      </div>
    </div>
  )
}
