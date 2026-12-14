// 2.1.3：消息长按菜单 —— 液态形变弹出（复用朋友圈加号 MorphMenu / p14 的 goo 弹簧形变质感）。
// 长按气泡弹出「引用 / 删除」：液滴从按住的点起飞、goo 融合成菜单面板，关闭时反向缩回。
// 形变算法与 MorphMenu 同源（spring k=190 c=15、A→M→B 三段 lerpR、blur 渐入），仅锚点不同。

import { useEffect, useRef, useState, type JSX } from 'react'
import './MessageActionMenu.css'

interface MessageActionMenuProps {
  /** 锚点（长按处，视口坐标） */
  x: number
  y: number
  onQuote: () => void
  onDelete: () => void
  onClose: () => void
}

interface Shape {
  x: number
  y: number
  w: number
  h: number
  r: number
}

const spring = (t: number, k = 190, c = 15): number => {
  if (t <= 0) return 0
  const w0 = Math.sqrt(k)
  const z = c / (2 * w0)
  const wd = w0 * Math.sqrt(1 - z * z)
  return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + ((z * w0) / wd) * Math.sin(wd * t))
}

const mix = (a: number, b: number, s: number): number => a + (b - a) * s

const lerpR = (a: Shape, b: Shape, s: number): Shape => ({
  x: mix(a.x, b.x, s),
  y: mix(a.y, b.y, s),
  w: mix(a.w, b.w, s),
  h: mix(a.h, b.h, s),
  r: mix(a.r, b.r, s)
})

const MENU_W = 168
const ITEM_H = 42

export function MessageActionMenu({ x, y, onQuote, onDelete, onClose }: MessageActionMenuProps): JSX.Element {
  // 内容挂载态：关闭动画结束后才卸载（与 MorphMenu 一致，收起时内容模糊退场）
  const [contentMounted, setContentMounted] = useState(true)
  const openRef = useRef(true)
  const t0Ref = useRef(performance.now())
  const dropRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const closingRef = useRef(false)

  const menuH = ITEM_H * 2 + 12
  // A=按住点的液滴，B=面板（以按住点为原点、贴下方居中），M=飞行中途的圆
  const A: Shape = { x: 0, y: 0, w: 26, h: 26, r: 13 }
  const B: Shape = { x: 0, y: 30 + menuH / 2, w: MENU_W, h: menuH, r: 20 }
  const M: Shape = { x: 0, y: (A.y + B.y) * 0.45, w: 100, h: 100, r: 50 }

  const close = (): void => {
    if (closingRef.current) return
    closingRef.current = true
    openRef.current = false
    t0Ref.current = performance.now()
    setTimeout(() => {
      setContentMounted(false)
      onClose()
    }, 620)
  }

  useEffect(() => {
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    let raf = 0
    const tick = (now: number): void => {
      const drop = dropRef.current
      const panel = panelRef.current
      const t = (now - t0Ref.current) / 1000
      let g: Shape
      let done: number
      if (openRef.current) {
        const e = Math.min(1, t / 0.35)
        if (t < 0.35) {
          g = lerpR(A, M, 1 - Math.pow(1 - e, 3))
          done = 0
        } else {
          g = lerpR(M, B, spring(t - 0.35))
          done = spring(t - 0.35)
        }
      } else {
        const e = Math.min(1, t / 0.6)
        if (e < 0.4) {
          g = lerpR(B, M, e / 0.4)
        } else {
          g = lerpR(M, A, (e - 0.4) / 0.6)
        }
        done = Math.max(0, 1 - e * 2.5)
        if (e >= 1) g = { ...A, w: 0, h: 0 }
      }
      const style = {
        left: `${g.x - g.w / 2}px`,
        top: `${g.y - g.h / 2}px`,
        width: `${g.w}px`,
        height: `${g.h}px`,
        borderRadius: `${g.r}px`
      }
      if (drop) Object.assign(drop.style, style)
      if (panel) {
        Object.assign(panel.style, style)
        const k = Math.min(1, Math.max(0, (done - 0.7) / 0.3))
        panel.style.filter = `blur(${(1 - k) * 10}px)`
        panel.style.opacity = String(Math.min(1, done * 2))
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="msg-action-menu" style={{ left: x, top: y }}>
      <svg className="msg-action-menu__goo-defs" aria-hidden="true" focusable="false">
        <defs>
          <filter id="msg-action-goo">
            <feGaussianBlur in="SourceGraphic" stdDeviation="9" result="b" />
            <feColorMatrix in="b" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -10" />
          </filter>
        </defs>
      </svg>

      <div className="msg-action-menu__backdrop" onPointerDown={close} />

      <div className="msg-action-menu__goo">
        <div className="msg-action-menu__drop" ref={dropRef} />
      </div>

      <div className="msg-action-menu__panel" ref={panelRef} role="menu" hidden={!contentMounted}>
        <div className="msg-action-menu__content">
          {contentMounted && (
            <>
              <button
                type="button"
                role="menuitem"
                className="msg-action-menu__item"
                onClick={() => {
                  close()
                  onQuote()
                }}
              >
                引用
              </button>
              <button
                type="button"
                role="menuitem"
                className="msg-action-menu__item msg-action-menu__item--danger"
                onClick={() => {
                  close()
                  onDelete()
                }}
              >
                删除
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
