// src/renderer/components/chat/MessageBubble.tsx
// 消息气泡 — 支持文本/碰一碰/红包/引用/语音/表情包/图片等类型

import { memo, useEffect, useRef, useState } from 'react'
import { QuoteMessage } from './QuoteMessage'
import { PatMessage } from './PatMessage'
import { RedPacket } from './RedPacket'
import { MessageActionMenu } from './MessageActionMenu'
import { useUserStore } from '../../stores/userStore'
import { MessageText } from './MessageText'
import { useChatStore } from '../../stores/chatStore'
import { useStickerStore } from '../../stores/stickerStore'
import { useUIStore } from '../../stores/uiStore'
import { fileToCompressedDataUrl } from '../../lib/image'
import { speak, stopSpeak } from '../../lib/tts'
import type { QuoteMeta, PatMeta, RedPacketMeta } from '@shared/types'
import { WarningIcon, ChevronDownIcon, ChevronRightIcon, SpeakerIcon, StopIcon } from '../icons/Icons'
import { formatTokens, usageFromMetadata } from '../../lib/tokenUsage'
import { AvatarFallback, isPlaceholderAvatar } from '../ui/AvatarIcon'
import './MessageBubble.css'

interface MessageBubbleProps {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  type?: string
  time: string
  avatar?: string
  status?: 'sending' | 'sent' | 'error'
  metadata?: Record<string, unknown>
  /** 模型思考过程（豆包等思考模型的工作痕迹） */
  reasoning?: string
  onQuote?: (messageId: string) => void
  /** 2.1.3：长按菜单选「删除」→ 进入多选删除并预选这条 */
  onDeleteRequest?: (messageId: string) => void
  /** 双击头像碰一碰；self=true 表示双击的是己方头像（碰一碰自己） */
  onPat?: (targetName: string, suffix: string, self?: boolean) => void
  /** 点击对方头像打开角色详情页 */
  onAvatarClick?: () => void
  highlight?: boolean
  selectMode?: boolean
  selected?: boolean
  onSelect?: (id: string, selected: boolean) => void
}

/** 思考过程块：可折叠，流式输出时默认展开，结束后收起 */
function ReasoningBlock({ text, streaming }: { text: string; streaming?: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(streaming ?? false)
  return (
    <div className="reasoning-block">
      <button type="button" className="reasoning-block__toggle" onClick={() => setOpen(!open)}>
        <span className="reasoning-block__caret">
          {open ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
        </span>
        思考过程
        {streaming ? <span className="reasoning-block__live">思考中…</span> : null}
      </button>
      {open ? <div className="reasoning-block__text">{text}</div> : null}
    </div>
  )
}

/** 贴纸消息：按「显示大小」滑杆缩放（默认 100% ≈ 120px），不进正文气泡 */
function StickerView({ metadata }: { metadata: Record<string, unknown> }): React.JSX.Element {
  const sizePercent = useStickerStore((s) => s.settings.sizePercent)
  const dataUrl = (metadata.filePath as string) || ''
  const base = 120
  const px = Math.round((base * sizePercent) / 100)
  return (
    <img
      className="message-sticker"
      src={dataUrl}
      alt={(metadata.emojiName as string) || '表情'}
      style={{ width: px, height: px }}
      loading="lazy"
      decoding="async"
    />
  )
}

// 流式输出时每条分片都会让整列重渲染；memo 后未变动的气泡直接跳过，长对话打字更顺。
export const MessageBubble = memo(MessageBubbleImpl)

function MessageBubbleImpl({
  id,
  role,
  content,
  type = 'text',
  time,
  avatar,
  status,
  metadata,
  reasoning,
  onQuote,
  onDeleteRequest,
  onPat,
  onAvatarClick,
  highlight,
  selectMode = false,
  selected = false,
  onSelect,
}: MessageBubbleProps): React.JSX.Element {
  const userAvatar = useUserStore((s) => s.avatar)
  const setUserAvatar = useUserStore((s) => s.setAvatar)
  const showThinking = useUIStore((s) => s.showThinking)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // 2.0 TTS：点按朗读这条消息；再按一次停止
  const [speaking, setSpeaking] = useState(false)

  if (role === 'system') {
    return (
      <div className="message-system">
        <span className="message-system__text">{content}</span>
        <span className="message-system__time">{time}</span>
      </div>
    )
  }

  if (type === 'pat' && metadata) {
    const pat = metadata as unknown as PatMeta
    return <PatMessage from={pat.from} to={pat.to} suffix={pat.suffix} time={time} />
  }

  const isUser = role === 'user'
  const displayAvatar = isUser ? userAvatar : (avatar || '🤖')
  // 占位 emoji（👤/🤖/💬/🌸 或空）在 Windows 下是单色黑块，换图标包默认头像

  // 检查是否有语音数据
  const voiceAudio = metadata?.voiceAudio as string | undefined
  // 每条模型回复的 token 用量；服务商没回传时是估算值
  const usage = isUser ? null : usageFromMetadata(metadata)

  // 单击/双击手势：双击会先触发两次单击，
  // 用 220ms 延迟单击动作，双击到来时取消，两个手势才能共存。
  // 2.1.1：己方头像也走同一套延迟（单击=上传头像，双击=碰一碰自己）。
  const avatarClickTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (avatarClickTimer.current) clearTimeout(avatarClickTimer.current)
  }, [])

  const handleAvatarClick = (): void => {
    if (!isUser) return
    if (avatarClickTimer.current) clearTimeout(avatarClickTimer.current)
    avatarClickTimer.current = setTimeout(() => {
      avatarClickTimer.current = null
      fileInputRef.current?.click()
    }, 220)
  }

  const handleAssistantAvatarClick = (): void => {
    if (!onAvatarClick) return
    if (avatarClickTimer.current) clearTimeout(avatarClickTimer.current)
    avatarClickTimer.current = setTimeout(() => {
      avatarClickTimer.current = null
      onAvatarClick()
    }, 220)
  }

  const handleAvatarDoubleClick = (): void => {
    if (avatarClickTimer.current) {
      clearTimeout(avatarClickTimer.current)
      avatarClickTimer.current = null
    }
    onPat?.(displayAvatar, '', isUser)
  }

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      // 压到 256px 再进 kv：原图 base64 会把 kv.json 撑到 MB 级，之后每次读 kv 都变慢
      const dataUrl = await fileToCompressedDataUrl(file, { size: 256, square: true })
      setUserAvatar(dataUrl)
    } catch (error) {
      console.warn('[MessageBubble] avatar compress failed:', error)
    }
  }

  // 2.1.3：长按气泡约 0.5s 弹「引用 / 删除」液态菜单（拖动 8px 以上视为滚动取消）。
  // 与右键「直接引用」并存：右键快、长按出完整菜单。
  const pressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pressOriginRef = useRef<{ x: number; y: number } | null>(null)
  const [actionMenuPos, setActionMenuPos] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => () => {
    if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
  }, [])

  const handleBubblePointerDown = (e: React.PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    pressOriginRef.current = { x: e.clientX, y: e.clientY }
    if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
    const { clientX, clientY } = e
    pressTimerRef.current = setTimeout(() => {
      pressTimerRef.current = null
      setActionMenuPos({ x: clientX, y: clientY })
    }, 480)
  }

  const handleBubblePointerMove = (e: React.PointerEvent): void => {
    const origin = pressOriginRef.current
    if (!origin || !pressTimerRef.current) return
    if (Math.abs(e.clientX - origin.x) > 8 || Math.abs(e.clientY - origin.y) > 8) {
      clearTimeout(pressTimerRef.current)
      pressTimerRef.current = null
    }
  }

  const cancelBubblePress = (): void => {
    if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
    pressTimerRef.current = null
    pressOriginRef.current = null
  }

  const handleToggleSpeak = (): void => {
    if (speaking) {
      stopSpeak()
      setSpeaking(false)
      return
    }
    const characterId = useChatStore.getState().findMessageCharacter(id)
    speak(content, characterId)
      .then(() => setSpeaking(true))
      .catch(() => setSpeaking(false))
  }

  return (
    <div id={`msg-${id}`} className={`message-row ${isUser ? 'message-row--self' : 'message-row--other'} ${highlight ? 'message-row--highlight' : ''} ${selectMode ? 'message-row--select-mode' : ''} ${selected ? 'message-row--selected' : ''}`}>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleAvatarUpload}
        style={{ display: 'none' }}
      />

      {selectMode && (
        <label className="message-checkbox" onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            checked={selected}
            onChange={(e) => onSelect?.(id, e.target.checked)}
          />
        </label>
      )}

      <div
        className="message-avatar"
        onClick={isUser ? handleAvatarClick : handleAssistantAvatarClick}
        onDoubleClick={onPat ? handleAvatarDoubleClick : undefined}
        title={isUser ? '点击上传头像（双击碰一碰自己）' : onAvatarClick ? '查看角色详情（双击碰一碰）' : '双击碰一碰'}
      >
        {displayAvatar.startsWith('data:image') ? (
          <img src={displayAvatar} alt="avatar" loading="lazy" decoding="async" />
        ) : isPlaceholderAvatar(displayAvatar) ? (
          <AvatarFallback kind={isUser ? 'user' : 'bot'} size={26} />
        ) : (
          <span className="message-avatar__emoji">{displayAvatar}</span>
        )}
      </div>

      <div className="message-content">
        {metadata && (metadata as unknown as QuoteMeta).quotedMessageId && (
          <QuoteMessage
            quotedContent={(metadata as unknown as QuoteMeta).quotedContent}
            quotedRole={(metadata as unknown as QuoteMeta).quotedRole}
          />
        )}

        {!isUser && reasoning && showThinking ? (
          <ReasoningBlock text={reasoning} streaming={status === 'sending'} />
        ) : null}

        {type === 'red_packet' && metadata ? (
          <RedPacket
            meta={metadata as unknown as RedPacketMeta}
            isUser={isUser}
            onMetaChange={(patch) =>
              useChatStore
                .getState()
                .updateMessage(id, { metadata: { ...(metadata ?? {}), ...patch } })
            }
          />
        ) : type === 'emoji' && metadata ? (
          <StickerView metadata={metadata} />
        ) : (
          <div
            className={`message-bubble ${isUser ? 'message-bubble--self' : 'message-bubble--other'} ${status === 'error' ? 'message-bubble--error' : ''}`}
            onPointerDown={handleBubblePointerDown}
            onPointerMove={handleBubblePointerMove}
            onPointerUp={cancelBubblePress}
            onPointerCancel={cancelBubblePress}
            onPointerLeave={cancelBubblePress}
            onContextMenu={(e) => {
              // 审计修复：原先无条件 preventDefault 把右键菜单吃掉，用户连「复制」都用不了。
              // 已经选中文字时放开系统菜单；空白处右键才当作「引用这条消息」。
              const selection = window.getSelection()
              if (selection && selection.toString().trim().length > 0) return
              e.preventDefault()
              onQuote?.(id)
            }}
          >
            {status === 'sending' && !content ? (
              <span className="message-text message-text--typing">
                <span className="typing-dot" />
                <span className="typing-dot" />
                <span className="typing-dot" />
              </span>
            ) : status === 'error' ? (
              <span className="message-text message-text--error">
                <span className="message-error-icon"><WarningIcon size={13} /></span>
                {content || '消息发送失败'}
              </span>
            ) : (
              <span className="message-text"><MessageText text={content} /></span>
            )}
          </div>
        )}

        <div className="message-meta">
          {!isUser && type === 'text' && content && status !== 'error' && (
            <button
              type="button"
              className={`message-tts ${speaking ? 'message-tts--active' : ''}`}
              onClick={handleToggleSpeak}
              title={speaking ? '停止朗读' : '朗读这条消息'}
              aria-label={speaking ? '停止朗读' : '朗读这条消息'}
            >
              {speaking ? <StopIcon size={11} /> : <SpeakerIcon size={13} />}
            </button>
          )}
          <span className="message-time">{time}</span>
          {usage && usage.totalTokens > 0 && (
            <span
              className="message-usage"
              title={
                usage.estimated
                  ? `按字符估算：输入约 ${usage.promptTokens} · 输出约 ${usage.completionTokens} tokens`
                  : `输入 ${usage.promptTokens} · 输出 ${usage.completionTokens} tokens`
              }
            >
              {usage.estimated ? '≈ ' : ''}{formatTokens(usage.totalTokens)} tokens
            </span>
          )}
        </div>
      </div>

      {actionMenuPos && (
        <MessageActionMenu
          x={actionMenuPos.x}
          y={actionMenuPos.y}
          onQuote={() => onQuote?.(id)}
          onDelete={() => onDeleteRequest?.(id)}
          onClose={() => setActionMenuPos(null)}
        />
      )}
    </div>
  )
}
