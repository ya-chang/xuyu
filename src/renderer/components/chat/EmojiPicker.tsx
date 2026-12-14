// 内置表情选择面板：60 个动图小表情，点一下插到输入框光标处（可加在文字后面）
// 2.1.3：长按（或悬停）显示表情名标签——此前长按没有任何反馈

import { useEffect, useRef, useState, useCallback } from 'react'
import { EMOJI_LIST, type EmojiItem } from '../../data/emojiCatalog'
import { emojiSrc } from '../../lib/inlineEmoji'
import './EmojiPicker.css'

interface EmojiPickerProps {
  onPick: (emoji: EmojiItem) => void
  onClose: () => void
}

interface LabelState {
  name: string
  x: number
  y: number
}

const LONG_PRESS_MS = 400
const HOVER_MS = 500

export function EmojiPicker({ onPick, onClose }: EmojiPickerProps): React.JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [label, setLabel] = useState<LabelState | null>(null)
  const pressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const handleDown = (event: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) onClose()
    }
    document.addEventListener('mousedown', handleDown)
    return () => document.removeEventListener('mousedown', handleDown)
  }, [onClose])

  useEffect(
    () => () => {
      if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    },
    []
  )

  const showLabel = useCallback((item: EmojiItem, target: HTMLElement): void => {
    const wrap = wrapRef.current
    if (!wrap) return
    const wrapRect = wrap.getBoundingClientRect()
    const rect = target.getBoundingClientRect()
    setLabel({
      name: item.name,
      x: rect.left - wrapRect.left + rect.width / 2,
      y: rect.top - wrapRect.top
    })
  }, [])

  const clearTimers = useCallback((): void => {
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current)
      pressTimerRef.current = null
    }
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
  }, [])

  return (
    <div className="emoji-picker" ref={wrapRef} role="listbox" aria-label="内置表情">
      {label && (
        <div
          className="emoji-picker__label"
          style={{ left: label.x, top: label.y }}
          role="tooltip"
        >
          {label.name}
        </div>
      )}
      <div className="emoji-picker__grid">
        {EMOJI_LIST.map((item) => (
          <button
            key={item.file}
            type="button"
            className="emoji-picker__item"
            title={item.name}
            aria-label={item.name}
            onClick={() => onPick(item)}
            onPointerDown={(event) => {
              clearTimers()
              const target = event.currentTarget
              pressTimerRef.current = setTimeout(() => {
                pressTimerRef.current = null
                showLabel(item, target)
              }, LONG_PRESS_MS)
            }}
            onPointerUp={() => {
              if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
              pressTimerRef.current = null
              setLabel(null)
            }}
            onPointerLeave={() => {
              if (pressTimerRef.current) clearTimeout(pressTimerRef.current)
              pressTimerRef.current = null
              setLabel(null)
            }}
            onPointerCancel={() => {
              clearTimers()
              setLabel(null)
            }}
            onMouseEnter={(event) => {
              const target = event.currentTarget
              hoverTimerRef.current = setTimeout(() => {
                hoverTimerRef.current = null
                showLabel(item, target)
              }, HOVER_MS)
            }}
            onMouseLeave={() => {
              if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
              hoverTimerRef.current = null
              setLabel(null)
            }}
          >
            <img src={emojiSrc(item.file)} alt={item.name} />
          </button>
        ))}
      </div>
    </div>
  )
}
