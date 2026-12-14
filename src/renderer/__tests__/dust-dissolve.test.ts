// 2.1.3 删除动效「灰飞消散（右斜上飞）」粒子生成的纯逻辑单测。
// 参数口径对齐 interface-specimens p29 手法1：5px 取样、错开 0.4s、飞行 0.6–0.9s、右斜上。

import { describe, expect, it } from 'vitest'
import {
  buildDustParticles,
  mixTowardWhite,
  parseColor,
  seededRandom
} from '../lib/dustDissolve'

const RECT = { x: 100, y: 50, w: 100, h: 40 }

describe('seededRandom', () => {
  it('同种子同序列，不同种子不同序列', () => {
    const a = seededRandom(7)
    const b = seededRandom(7)
    const c = seededRandom(42)
    const seqA = [a(), a(), a()]
    const seqB = [b(), b(), b()]
    const seqC = [c(), c(), c()]
    expect(seqA).toEqual(seqB)
    expect(seqA).not.toEqual(seqC)
    for (const value of seqA) {
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
    }
  })
})

describe('parseColor / mixTowardWhite', () => {
  it('解析 rgb / rgba / hex', () => {
    expect(parseColor('rgb(255, 59, 48)')).toEqual([255, 59, 48])
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual([10, 20, 30])
    expect(parseColor('#ff3b30')).toEqual([255, 59, 48])
    expect(parseColor('怪值')).toEqual([128, 128, 128])
  })

  it('向白混合 0 保持原色、1 为纯白', () => {
    expect(mixTowardWhite([100, 100, 100], 0)).toBe('rgb(100,100,100)')
    expect(mixTowardWhite([100, 100, 100], 1)).toBe('rgb(255,255,255)')
    const mid = mixTowardWhite([0, 0, 0], 0.5)
    expect(mid).toBe('rgb(128,128,128)')
  })
})

describe('buildDustParticles', () => {
  const particles = buildDustParticles(RECT, 'rgb(95, 143, 232)', 7)

  it('按 5px 取样且跳过约 8%，粒子数量级正确', () => {
    const total = Math.floor(RECT.w / 5) * Math.floor(RECT.h / 5)
    expect(particles.length).toBeGreaterThan(total * 0.8)
    expect(particles.length).toBeLessThan(total)
  })

  it('全部向右上飞（dx>0、dy<0），飞行 0.6–0.9s', () => {
    for (const p of particles) {
      expect(p.dx).toBeGreaterThan(0)
      expect(p.dy).toBeLessThan(0)
      expect(p.dur).toBeGreaterThanOrEqual(600)
      expect(p.dur).toBeLessThanOrEqual(900)
    }
  })

  it('从左往右错开：最左粒子先出发，错开约 0.4s', () => {
    const left = particles.reduce((min, p) => Math.min(min, p.delay), Infinity)
    const right = particles.reduce((max, p) => Math.max(max, p.delay), -Infinity)
    expect(left).toBeLessThan(80)
    expect(right).toBeGreaterThan(350)
    expect(right).toBeLessThanOrEqual(430)
  })

  it('沿用气泡色并向右渐浅，含少量米白点缀', () => {
    const whites = particles.filter((p) => p.color === '#f7f2e8')
    expect(whites.length).toBeGreaterThan(0)
    const tinted = particles.filter((p) => p.color.startsWith('rgb('))
    expect(tinted.length).toBeGreaterThan(0)
  })

  it('同种子可复现（回归：动画轨迹稳定）', () => {
    const again = buildDustParticles(RECT, 'rgb(95, 143, 232)', 7)
    expect(again).toEqual(particles)
  })
})
