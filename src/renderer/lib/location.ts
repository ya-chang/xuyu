// src/renderer/lib/location.ts
// 地区识别：把「用户当前所在位置」解析成一段文字，供 {{location}} 提示词变量注入。
//
// 设计取舍（本地优先 + 0 预算）：
//   1) 优先用「手动设置的城市」——完全本地、零网络、零隐私成本。
//   2) 未设置时按 IP 归属地自动判断（请求一个公网 IP 定位接口，无需 API Key）。
//      注意：这一步会把你的公网 IP 发给该定位接口以判断城市；只用于生成回复，
//      不写入聊天记录上传。若不希望联网，手动设一个城市即可。
//   3) 兜底返回空串，AI 会据实说不知道，不编造位置。
//
// 结果带 TTL 缓存，避免每条消息都发一次网络请求。

export type LocationSource = 'manual' | 'ip' | 'none'

export interface ResolvedLocation {
  /** 注入 {{location}} 的文字；未知时为空串 */
  text: string
  source: LocationSource
  ok: boolean
}

const MANUAL_KEY = 'xuyu.manualLocation'
const CACHE_KEY = 'xuyu.locationCache'
const CACHE_TTL_MS = 30 * 60 * 1000 // 30 分钟
const FETCH_TIMEOUT_MS = 4000

/** 手动设置城市（完全本地）。传空串清除。 */
export function setManualLocation(city: string): void {
  const trimmed = city.trim()
  if (trimmed) localStorage.setItem(MANUAL_KEY, trimmed)
  else localStorage.removeItem(MANUAL_KEY)
}

export function getManualLocation(): string {
  return localStorage.getItem(MANUAL_KEY) || ''
}

/** IP 归属地返回结构（ipapi.co / ip-api.com 兼容字段）。 */
interface IpGeo {
  city?: string
  region?: string | { name?: string }
  country_name?: string
  country?: string
  latitude?: number
  longitude?: number
  loc?: string
}

function formatGeo(geo: IpGeo): string {
  const city = (geo.city || '').trim()
  const regionRaw = typeof geo.region === 'string' ? geo.region : (geo.region?.name ?? '')
  const region = regionRaw.trim()
  const country = (geo.country_name || geo.country || '').trim()
  return [country, region, city]
    .filter((part) => part && part.toLowerCase() !== 'unknown')
    .filter((part, index, arr) => arr.indexOf(part) === index)
    .join(' · ')
}

async function fetchWithTimeout(url: string): Promise<IpGeo | null> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    const response = await fetch(url, { signal: controller.signal })
    clearTimeout(timer)
    if (!response.ok) return null
    return (await response.json()) as IpGeo
  } catch {
    return null
  }
}

/** IP 归属地自动判断。依次试多个免费接口，取第一个能返回城市名的。 */
async function resolveByIp(): Promise<string> {
  const endpoints: Array<(geo: IpGeo) => string> = [
    (geo) => formatGeo(geo), // https://ipapi.co/json/
    (geo) => formatGeo(geo) // http://ip-api.com/json/?lang=zh-CN（字段兼容）
  ]
  const urls = ['https://ipapi.co/json/', 'http://ip-api.com/json/?lang=zh-CN']
  for (let i = 0; i < urls.length; i += 1) {
    const geo = await fetchWithTimeout(urls[i])
    const text = geo ? endpoints[i](geo) : ''
    if (text) return text
  }
  return ''
}

interface LocationCache {
  text: string
  source: LocationSource
  at: number
}

function readCache(): LocationCache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    return raw ? (JSON.parse(raw) as LocationCache) : null
  } catch {
    return null
  }
}

function writeCache(cache: LocationCache): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache))
  } catch {
    /* 缓存写失败不影响主流程 */
  }
}

/**
 * 解析用户位置。优先手动城市，其次 IP 归属地（带 TTL 缓存），未知返回空串。
 * 网络失败不抛异常——本地优先产品不能因定位失败打断发消息。
 */
export async function resolveUserLocation(force = false): Promise<ResolvedLocation> {
  const manual = getManualLocation()
  if (manual) return { text: manual, source: 'manual', ok: true }

  const cached = readCache()
  if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS && cached.text) {
    return { text: cached.text, source: cached.source, ok: true }
  }

  const text = await resolveByIp()
  if (text) {
    writeCache({ text, source: 'ip', at: Date.now() })
    return { text, source: 'ip', ok: true }
  }
  // 失败也短暂缓存，避免频繁请求失败接口
  writeCache({ text: '', source: 'none', at: Date.now() })
  return { text: '', source: 'none', ok: false }
}

/** 仅测试用：清空缓存与手动值。 */
export function __resetLocationForTest(): void {
  localStorage.removeItem(MANUAL_KEY)
  localStorage.removeItem(CACHE_KEY)
}
