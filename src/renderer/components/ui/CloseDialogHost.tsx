// src/renderer/components/ui/CloseDialogHost.tsx
// 2.1.1 关闭选项弹窗：挂 App 根部，配合 closeDialogStore / ipc-bridge 的 close 拦截器。
// 三个选择：取消（Esc/点遮罩/按钮）、最小化到后台（隐藏窗口，托盘可唤回）、关闭应用程序（真退出）。

import { useEffect } from 'react'
import { useCloseDialogStore } from '../../stores/closeDialogStore'
import { hideWindow, setCloseGuard, closeWindowDirectly } from '../../ipc-bridge'
import './CloseDialogHost.css'

export function CloseDialogHost(): React.JSX.Element {
  const open = useCloseDialogStore((s) => s.open)
  const closeDialog = useCloseDialogStore((s) => s.closeDialog)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeDialog()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, closeDialog])

  if (!open) return <></>

  const handleMinimize = (): void => {
    closeDialog()
    hideWindow()
  }

  const handleQuit = (): void => {
    closeDialog()
    // 先解除拦截，再走真实关闭，避免又弹回来
    setCloseGuard(null)
    closeWindowDirectly()
  }

  return (
    <div
      className="close-host__overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeDialog()
      }}
    >
      <div className="close-host__dialog" role="alertdialog" aria-modal="true" aria-label="关闭选项">
        <div className="close-host__title">要关闭絮语吗？</div>
        <div className="close-host__message">关闭应用程序会退出聊天；最小化到后台会继续接收消息（托盘图标可唤回）。</div>
        <div className="close-host__actions">
          <button
            type="button"
            className="close-host__btn close-host__btn--cancel"
            onClick={closeDialog}
            autoFocus
          >
            取消
          </button>
          <button
            type="button"
            className="close-host__btn close-host__btn--minimize"
            onClick={handleMinimize}
          >
            最小化到后台
          </button>
          <button
            type="button"
            className="close-host__btn close-host__btn--quit"
            onClick={handleQuit}
          >
            关闭应用程序
          </button>
        </div>
      </div>
    </div>
  )
}
