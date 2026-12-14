// 2.1.3：删除动效 —— interface-specimens p29「删除的四种手法」第 1 种「灰飞消散」。
// 气泡按 5px 取样成沙粒（扁椭圆、沿用气泡色），从左往右依次脱离（错开约 0.4s），
// 每粒往右上飞 0.6–0.9s、过半后淡出，缓动 1-(1-t)^2.1。纯前端 canvas 粒子，无依赖。
// 原作者画心人（interface-specimens 仓库），其许可允许学习/修改/商用、转载注明出处。

export interface DustRect {
  x: number
  y: number
  w: number
  h: number
}

export interface DustParticle {
  x: number
  y: number
  /** 位移：向右 40–90px、向上 8–42px（右斜上飞） */
  dx: number
  dy: number
  /** 出发延迟（左→右错开） */
  delay: number
  /** 飞行时长 600–900ms */
  dur: number
  alpha: number
  color: string
  rx: number
  ry: number
  rot: number
}

/** p29 原版同构的种子随机数（mulberry32），保证同种子同轨迹 */
export function seededRandom(seed: number): () => number {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 'rgb(r,g,b)' / 'rgba(...)' / '#rrggbb' → [r,g,b]；解析不了回中性灰 */
export function parseColor(input: string): [number, number, number] {
  const value = (input || '').trim()
  const hex = /^#([0-9a-fA-F]{6})$/.exec(value)
  if (hex) {
    const n = parseInt(hex[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const rgb = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(value)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  return [128, 128, 128]
}

/** 颜色朝白混合 t（0=原色，1=白） */
export function mixTowardWhite(color: [number, number, number], t: number): string {
  const k = Math.max(0, Math.min(1, t))
  const [r, g, b] = color
  const mix = (channel: number): number => Math.round(channel + (255 - channel) * k)
  return `rgb(${mix(r)},${mix(g)},${mix(b)})`
}

/**
 * 按 p29 参数生成沙粒：5px 取样、8% 随机跳过、扁椭圆、沿用气泡色（越往右越浅 + 少量米白），
 * 从左往右错开约 0.4s，每粒 0.6–0.9s 向右上飞。
 */
export function buildDustParticles(rect: DustRect, bubbleColor: string, seed = 7): DustParticle[] {
  const rand = seededRandom(seed)
  const step = 5
  const cols = Math.max(1, Math.floor(rect.w / step))
  const rows = Math.max(1, Math.floor(rect.h / step))
  const base = parseColor(bubbleColor)
  const particles: DustParticle[] = []
  for (let iy = 0; iy < rows; iy++) {
    for (let ix = 0; ix < cols; ix++) {
      if (rand() < 0.08) continue
      const x = ix * step + rand() * step
      const y = iy * step + rand() * step
      const isWhite = rand() < 0.18
      particles.push({
        x: rect.x + x,
        y: rect.y + y,
        dx: 40 + rand() * 50,
        dy: -(8 + rand() * 34),
        delay: (x / rect.w) * 400 + rand() * 30,
        dur: 600 + rand() * 300,
        alpha: 0.75 + rand() * 0.25,
        color: isWhite ? '#f7f2e8' : mixTowardWhite(base, 0.1 + 0.85 * (x / rect.w)),
        rx: 2.5 + rand() * 1.7,
        ry: 1.3 + rand() * 1.1,
        rot: rand() * Math.PI
      })
    }
  }
  return particles
}

interface LiveParticle extends DustParticle {
  t0: number
}

const running = new Set<HTMLCanvasElement>()

/**
 * 对一个元素播「灰飞消散、右斜上飞」：粒子从元素矩形起飞，元素本身交由调用方移除/隐藏。
 * fire-and-forget；同页可并行多个元素，画布播完自动销毁。
 */
export function dustDissolve(element: HTMLElement, seed = 7): void {
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const style = window.getComputedStyle(element)
  const bubbleColor = style.backgroundColor && style.backgroundColor !== 'rgba(0, 0, 0, 0)'
    ? style.backgroundColor
    : 'rgb(255, 255, 255)'

  const canvas = document.createElement('canvas')
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.round(window.innerWidth * dpr)
  canvas.height = Math.round(window.innerHeight * dpr)
  canvas.style.cssText =
    'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:9999'
  document.body.appendChild(canvas)
  running.add(canvas)
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    canvas.remove()
    running.delete(canvas)
    return
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

  const now = performance.now()
  const parts: LiveParticle[] = buildDustParticles(
    { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
    bubbleColor,
    seed
  ).map((p) => ({ ...p, t0: now + p.delay }))

  const frame = (time: number): void => {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]
      if (time < p.t0) continue
      const t = (time - p.t0) / p.dur
      if (t >= 1) {
        parts.splice(i, 1)
        continue
      }
      const e = 1 - Math.pow(1 - t, 2.1)
      const x = p.x + p.dx * e
      const y = p.y + p.dy * e
      const a = t < 0.5 ? 1 : Math.max(0, 1 - (t - 0.5) / 0.5)
      ctx.save()
      ctx.globalAlpha = a * p.alpha
      ctx.fillStyle = p.color
      ctx.translate(x, y)
      ctx.rotate(p.rot)
      ctx.beginPath()
      ctx.ellipse(0, 0, p.rx, p.ry, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
    if (parts.length) {
      requestAnimationFrame(frame)
    } else {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)
      canvas.remove()
      running.delete(canvas)
    }
  }
  requestAnimationFrame(frame)
}
