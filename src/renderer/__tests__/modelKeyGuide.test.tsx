// 2.2.14：API Key 获取指引——按服务商显示官方入口，Ollama 显示无需 Key。
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ModelConfigFields, type ModelFieldValue } from '../components/characters/ModelConfigFields'

function baseValue(provider: string): ModelFieldValue {
  return {
    provider,
    model: '',
    customModel: '',
    apiKey: '',
    baseUrl: '',
    availableModels: []
  }
}

describe('ModelConfigFields API Key 获取指引', () => {
  it('已知服务商显示「不知道 Key 从哪来？」折叠指引', () => {
    render(<ModelConfigFields value={baseValue('deepseek')} onChange={() => {}} />)
    expect(screen.getByText('不知道 Key 从哪来？')).toBeTruthy()
  })

  it('点开后展示服务商官方入口链接', () => {
    render(<ModelConfigFields value={baseValue('siliconflow')} onChange={() => {}} />)
    const link = screen.getByText(/打开 硅基流动/)
    expect(link.getAttribute('href')).toContain('siliconflow.cn')
  })

  it('Ollama 指引提示无需 Key', () => {
    render(<ModelConfigFields value={baseValue('ollama')} onChange={() => {}} />)
    expect(screen.getAllByText(/无需 Key/).length).toBeGreaterThan(0)
  })

  it('自定义中转站不显示 Key 指引（地址手填）', () => {
    render(<ModelConfigFields value={baseValue('custom')} onChange={() => {}} />)
    expect(screen.queryByText('不知道 Key 从哪来？')).toBeNull()
  })
})
