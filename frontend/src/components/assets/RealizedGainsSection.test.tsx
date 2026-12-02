import { render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { Provider } from 'react-redux'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeStore } from '@/store/store'
import { RealizedGainsSection } from './RealizedGainsSection'

const BASE = 'http://localhost:8000/api/v1'

function ok(data: unknown) {
  return HttpResponse.json({ success: true, data, detail: null, response_code: 200 })
}

function sell(uid: string, date: string, name: string, cost: string | null, gain: string | null, amount = '1000.00') {
  return {
    asset_trade_uid: uid,
    financial_asset_uid: 'fa-1',
    account_uid: 'acc',
    asset_type: 'stock',
    asset_name: name,
    side: 'sell',
    trade_date: date,
    input_quantity: '7.0000',
    input_unit: '股',
    amount,
    cost,
    realized_gain: gain,
    has_removed_holding: false,
    deletable: false,
  }
}

const SELLS_2026 = [
  sell('t3', '2026-12-05', '鴻海', '10000.00', '-5000.00'),
  sell('t2', '2026-12-01', '台積電', '9000.00', '-4605.00'),
  sell('t1', '2026-11-10', '黃金', '8000.00', '1000.00'),
]

function months(values: Record<number, string>) {
  return Array.from({ length: 12 }, (_, i) => ({ month: i + 1, total: values[i + 1] ?? '0.00' }))
}

const server = setupServer()

function renderSection() {
  render(
    <Provider store={makeStore()}>
      <RealizedGainsSection />
    </Provider>,
  )
}

describe('RealizedGainsSection', () => {
  beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-02T04:00:00Z'))
    window.localStorage.clear()
    server.use(
      http.get(`${BASE}/asset-trades`, ({ request }) => {
        const year = new URL(request.url).searchParams.get('year')
        if (year === '2025') return ok({ items: [], total: 0 })
        const items = year === null ? [...SELLS_2026, sell('t0', '2025-03-01', '舊', '1.00', '1.00')] : SELLS_2026
        return ok({ items, total: items.length })
      }),
      http.get(`${BASE}/asset-trades/realized-summary`, ({ request }) => {
        const year = Number(new URL(request.url).searchParams.get('year'))
        if (year === 2025) return ok({ year, total: '0.00', months: months({}) })
        return ok({ year, total: '-9000.00', months: months({ 11: '1000.00', 12: '-10000.00' }) })
      }),
    )
  })
  afterEach(() => {
    server.resetHandlers()
    vi.useRealTimers()
  })
  afterAll(() => server.close())

  it('S130-13 顯示全年 -9,000、兩個月份合計與三筆明細', async () => {
    renderSection()
    const total = await screen.findByTestId('realized-year-total')
    await waitFor(() => expect(total).toHaveTextContent('-NT$9,000'))
    const monthly = screen.getByRole('list', { name: '每月已實現損益' })
    const monthItems = within(monthly).getAllByRole('listitem')
    expect(monthItems).toHaveLength(2)
    expect(monthItems[0]).toHaveTextContent('11 月')
    expect(monthItems[0]).toHaveTextContent('+NT$1,000')
    expect(monthItems[1]).toHaveTextContent('12 月')
    expect(monthItems[1]).toHaveTextContent('-NT$10,000')
    const details = screen.getByRole('list', { name: '賣出明細' })
    const rows = await within(details).findAllByRole('listitem')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent('鴻海')
    expect(rows[0]).toHaveTextContent('2026-12-05')
    expect(rows[0]).toHaveTextContent('-NT$5,000')
    expect(rows[2]).toHaveTextContent('黃金')
    expect(rows[2]).toHaveTextContent('+NT$1,000')
  })

  it('S130-13 損益顏色跟隨漲跌配色偏好：預設紅漲綠跌（與資產頁未實現損益一致）', async () => {
    renderSection()
    const details = await screen.findByRole('list', { name: '賣出明細' })
    await within(details).findAllByRole('listitem')
    expect(within(details).getByText('-NT$5,000')).toHaveClass('text-income-700')
    expect(within(details).getByText('+NT$1,000')).toHaveClass('text-expense-700')
  })

  it('S130-13 損益顏色跟隨漲跌配色偏好：切成綠漲紅跌', async () => {
    window.localStorage.setItem('price-color-scheme-preference', 'green-up')
    renderSection()
    const details = await screen.findByRole('list', { name: '賣出明細' })
    await within(details).findAllByRole('listitem')
    expect(within(details).getByText('-NT$5,000')).toHaveClass('text-expense-700')
    expect(within(details).getByText('+NT$1,000')).toHaveClass('text-income-700')
  })

  it('S130-13 成本或損益為 null 的列顯示「—」', async () => {
    server.use(
      http.get(`${BASE}/asset-trades`, () => ok({ items: [sell('tn', '2026-12-01', '舊持股', null, null)], total: 1 })),
    )
    renderSection()
    const details = await screen.findByRole('list', { name: '賣出明細' })
    const row = await within(details).findByRole('listitem')
    expect(row).toHaveTextContent('舊持股')
    expect(within(row).getAllByText('—')).toHaveLength(2)
  })

  it('S130-14 切到 2025 顯示「這一年沒有賣出紀錄」、合計 0', async () => {
    renderSection()
    await screen.findByRole('list', { name: '賣出明細' })
    const select = screen.getByLabelText('年度')
    expect(select).toHaveValue('2026')
    await waitFor(() => expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['2026', '2025']))
    fireEvent.change(select, { target: { value: '2025' } })
    expect(await screen.findByText('這一年沒有賣出紀錄')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('realized-year-total')).toHaveTextContent('NT$0'))
    expect(screen.queryByRole('list', { name: '賣出明細' })).not.toBeInTheDocument()
  })
})
