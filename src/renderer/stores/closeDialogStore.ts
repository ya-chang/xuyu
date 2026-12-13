// src/renderer/stores/closeDialogStore.ts
// 2.1.1 关闭确认（用户要求）：点关闭不再直接退出，先问「关闭应用程序 / 最小化到后台」。
// 与 confirmStore 同款应用内弹窗（WebView2 window.confirm 恒 true，不能用原生 confirm）。

import { create } from 'zustand'

interface CloseDialogState {
  open: boolean
  openDialog: () => void
  closeDialog: () => void
}

export const useCloseDialogStore = create<CloseDialogState>((set) => ({
  open: false,
  openDialog: () => set({ open: true }),
  closeDialog: () => set({ open: false })
}))
