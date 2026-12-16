// src/renderer/stores/uiStore.ts
// UI 状态管理 — 管理当前视图、侧边栏状态与聊天显示偏好

import { create } from 'zustand'

export type ViewType = 'chat' | 'contacts' | 'characters' | 'moments' | 'music' | 'plugins' | 'mine'

/** AI 回复打字速度三档：standard=拟人节奏，fast=快速逐段，instant=整段直出 */
export type TypingPace = 'standard' | 'fast' | 'instant'

interface UIState {
  currentView: ViewType
  setView: (view: ViewType) => void
  /** 气泡上方是否显示模型思考过程（设置里可关） */
  showThinking: boolean
  setShowThinking: (show: boolean) => void
  /** 新消息通知提示音（设置里可关，持久化在 settings.json） */
  soundEnabled: boolean
  setSoundEnabled: (enabled: boolean) => void
  /** AI 回复打字速度（设置里可调，持久化在 settings.json） */
  typingPace: TypingPace
  setTypingPace: (pace: TypingPace) => void
  /** 从哪个视图打开的对象详情，详情「返回」时回到该视图 */
  detailReturnView: ViewType
  setDetailReturnView: (view: ViewType) => void
}

export const useUIStore = create<UIState>((set) => ({
  currentView: 'chat',
  setView: (view) => set({ currentView: view }),
  showThinking: true,
  setShowThinking: (show) => set({ showThinking: show }),
  soundEnabled: true,
  setSoundEnabled: (enabled) => set({ soundEnabled: enabled }),
  // 默认「快」：保留逐段打字手感但不再拖慢对话；可回「标准」或切「即时」
  typingPace: 'fast',
  setTypingPace: (pace) => set({ typingPace: pace }),
  detailReturnView: 'contacts',
  setDetailReturnView: (view) => set({ detailReturnView: view })
}))
