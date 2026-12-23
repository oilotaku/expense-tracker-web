import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PriceFreshnessNote } from './PriceFreshnessNote'

describe('PriceFreshnessNote', () => {
  it('S180-12 等待重查時顯示「報價更新中」，容器是 aria-live="polite"', () => {
    render(<PriceFreshnessNote freshness={{ status: 'refreshing', pricesAsOf: '2026-12-23T06:05:00Z' }} />)
    const note = screen.getByText('報價更新中')
    expect(note).toHaveAttribute('aria-live', 'polite')
  })

  it('S180-13 重查用完仍是舊價時顯示「報價時間：月/日 時:分」（台北時間）', () => {
    render(<PriceFreshnessNote freshness={{ status: 'stale', pricesAsOf: '2026-12-23T06:05:00Z' }} />)
    expect(screen.getByText('報價時間：12/23 14:05')).toBeInTheDocument()
  })

  it('舊價但沒有報價時間時顯示破折號', () => {
    render(<PriceFreshnessNote freshness={{ status: 'stale', pricesAsOf: null }} />)
    expect(screen.getByText('報價時間：—')).toBeInTheDocument()
  })

  it('不含舊價時沒有文字，但 aria-live 容器仍在', () => {
    const { container } = render(<PriceFreshnessNote freshness={{ status: 'fresh', pricesAsOf: null }} />)
    const live = container.querySelector('[aria-live="polite"]')
    expect(live).not.toBeNull()
    expect(live).toBeEmptyDOMElement()
  })
})
