// 可搜索的模型下拉：中转站/商家模型一多就用搜索框快速定位，点选即填。
// 自定义中转站还允许手填列表里没有的模型 ID（「使用「xxx」」）。

import { useEffect, useRef, useState } from 'react'
import { ChevronDownIcon } from '../icons/Icons'
import './ModelPicker.css'

interface ModelPickerProps {
  /** 候选模型（如从 /models 拉到的、或商家内置的） */
  options: string[]
  value: string
  onChange: (value: string) => void
  placeholder?: string
  /** 允许填列表之外的自定义模型 ID（自定义中转站） */
  allowCustom?: boolean
  id?: string
  'aria-label'?: string
}

export function ModelPicker({
  options,
  value,
  onChange,
  placeholder = '选择或搜索模型',
  allowCustom = false,
  id,
  'aria-label': ariaLabel
}: ModelPickerProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const openPicker = (): void => {
    setQuery('')
    setOpen(true)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const q = query.trim().toLowerCase()
  const filtered = q ? options.filter((item) => item.toLowerCase().includes(q)) : options
  const hasExact = options.some((item) => item.toLowerCase() === q)

  const commit = (next: string): void => {
    onChange(next)
    setOpen(false)
    setQuery('')
  }

  return (
    <div className="model-picker" ref={rootRef}>
      <button
        type="button"
        id={id}
        className="model-picker__trigger"
        onClick={openPicker}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
      >
        <span className={value ? 'model-picker__value' : 'model-picker__placeholder'}>
          {value || placeholder}
        </span>
        <span className="model-picker__chevron"><ChevronDownIcon size={14} /></span>
      </button>

      {open && (
        <div className="model-picker__panel">
          <input
            ref={inputRef}
            className="model-picker__search"
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索模型…"
            spellCheck={false}
            aria-label="搜索模型"
          />
          <div className="model-picker__list" role="listbox">
            {filtered.length === 0 && !(allowCustom && query.trim()) && (
              <div className="model-picker__empty">
                {options.length === 0 ? '还没有候选模型，点上方「更新可用模型」拉取' : '没有匹配的模型'}
              </div>
            )}
            {filtered.map((item) => (
              <button
                key={item}
                type="button"
                role="option"
                aria-selected={item === value}
                className={`model-picker__item${item === value ? ' model-picker__item--active' : ''}`}
                onClick={() => commit(item)}
              >
                {item}
              </button>
            ))}
            {allowCustom && query.trim() && !hasExact && (
              <button
                type="button"
                role="option"
                className="model-picker__item model-picker__item--custom"
                onClick={() => commit(query.trim())}
              >
                使用「{query.trim()}」
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
