// src/renderer/lib/location.ts
// 地区识别：把「用户当前位置」注入 {{location}} 提示词变量。
//
// 2.2.15：按用户拍板改为**纯本地、手动设置**——用户想设哪就是哪，不再做 IP 归属地兜底。
// 零网络、零隐私成本：位置只存在本机，AI 据此回答「我在哪里」。
// 未设置时返回空串，AI 据实说不知道，不编造位置。

export type LocationSource = 'manual' | 'none'

export interface ResolvedLocation {
  /** 注入 {{location}} 的文字；未设置时为空串 */
  text: string
  source: LocationSource
  ok: boolean
}

const MANUAL_KEY = 'xuyu.manualLocation'

/** 设置位置（完全本地）。传空串清除。用户想设哪就设哪。 */
export function setManualLocation(city: string): void {
  const trimmed = city.trim()
  if (trimmed) localStorage.setItem(MANUAL_KEY, trimmed)
  else localStorage.removeItem(MANUAL_KEY)
}

export function getManualLocation(): string {
  return localStorage.getItem(MANUAL_KEY) || ''
}

/** 解析用户位置：只认手动设置值；未设置返回空串（source=none）。 */
export async function resolveUserLocation(): Promise<ResolvedLocation> {
  const manual = getManualLocation()
  if (manual) return { text: manual, source: 'manual', ok: true }
  return { text: '', source: 'none', ok: false }
}

/** 仅测试用：清空手动值。 */
export function __resetLocationForTest(): void {
  localStorage.removeItem(MANUAL_KEY)
}
