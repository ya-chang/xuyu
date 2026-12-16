// 移动端外壳（QQ 式导航）冒烟测试：4 Tab、消息列表→聊天详情推入、我的页入口。

import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MobileShell } from '../components/layout/MobileShell'
import { useUIStore } from '../stores/uiStore'

beforeEach(() => {
  // 回到默认视图，避免用例间状态串扰
  useUIStore.getState().setView('chat')
  // 平台桥在测试环境不存在；组件里全部走可选链，这里显式补空实现更稳
  if (!window.electronAPI) {
    Object.defineProperty(window, 'electronAPI', {
      value: { invoke: vi.fn().mockResolvedValue(null) },
      configurable: true
    })
  }
})

describe('MobileShell', () => {
  it('渲染 4 个底部 Tab（消息/通讯录/动态/我的）', () => {
    render(<MobileShell />)
    expect(screen.getByLabelText('消息')).toBeTruthy()
    expect(screen.getByLabelText('通讯录')).toBeTruthy()
    expect(screen.getByLabelText('动态')).toBeTruthy()
    expect(screen.getByLabelText('我的')).toBeTruthy()
  })

  it('点「我的」展示角色管理/插件中心/设置入口', () => {
    render(<MobileShell />)
    fireEvent.click(screen.getByLabelText('我的'))
    expect(screen.getByText('角色管理')).toBeTruthy()
    expect(screen.getByText('插件中心')).toBeTruthy()
    expect(screen.getByText('设置')).toBeTruthy()
  })

  it('消息 Tab 默认展示会话列表（有新建对象入口）', () => {
    render(<MobileShell />)
    expect(screen.getByLabelText('新建对象')).toBeTruthy()
  })

  it('我的 → 设置 后可返回，返回键存在', () => {
    render(<MobileShell />)
    fireEvent.click(screen.getByLabelText('我的'))
    fireEvent.click(screen.getByText('设置'))
    expect(screen.getByLabelText('返回')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('返回'))
    expect(screen.getByText('角色管理')).toBeTruthy()
  })
})
