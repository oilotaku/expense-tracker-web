import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { Provider } from 'react-redux'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Toaster } from '@/components/common/Toaster'
import { __resetToastStoreForTests } from '@/hooks/useToast'
import { useGetNetWorthQuery, useListFinancialAssetsQuery } from '@/lib/api/assetsApi'
import { useListAccountOptionsQuery } from '@/lib/api/transactionsApi'
import { makeStore } from '@/store/store'
import { TradeFormDialog, estimateSell } from './TradeFormDialog'

const BASE = 'http://localhost:8000/api/v1'

const ACCOUNTS = [
  { account_uid: 'acc-twd', name: '郵局', balance: '100000.00', currency: 'TWD' },
  { account_uid: 'acc-jpy', name: '日幣戶', balance: '50000.00', currency: 'JPY' },
]
// 鴻海：持有 10 股、本金 25,714.29 → 賣 7 股，剩 3 股，剩餘本金 7,714.29，成本 18,000.00
const HELD = {
  financial_asset_uid: 'fa-1',
  asset_type: 'stock' as const,
  name: '鴻海',
  input_quantity: '10.0000',
  input_unit: '股',
  base_quantity: '10.0000',
  principal_amount: '25714.29',
}
const TRADE = {
  asset_trade_uid: 'at-1',
  financial_asset_uid: 'fa-1',
  account_uid: 'acc-twd',
  asset_type: 'stock',
  asset_name: '鴻海',
  side: 'sell',
  trade_date: '2026-12-01',
  input_quantity: '7.0000',
  input_unit: '股',
  amount: '15000.00',
  cost: '18000.00',
  realized_gain: '-3000.00',
  has_removed_holding: false,
  deletable: true,
}

function ok(data: unknown, status = 200) {
  return HttpResponse.json({ success: true, data, detail: null, response_code: status }, { status })
}

let counts = { assets: 0, accounts: 0, netWorth: 0 }
let lastBody: unknown
const server = setupServer()

function Watchers() {
  useListFinancialAssetsQuery()
  useListAccountOptionsQuery()
  useGetNetWorthQuery()
  return null
}

function renderDialog(props: { mode: 'buy' | 'sell'; onClose?: () => void }) {
  const onClose = props.onClose ?? vi.fn()
  render(
    <Provider store={makeStore()}>
      <Watchers />
      <TradeFormDialog open mode={props.mode} asset={props.mode === 'sell' ? HELD : undefined} onClose={onClose} />
      <Toaster />
    </Provider>,
  )
  return onClose
}

describe('TradeFormDialog', () => {
  beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((media: string) => ({
        matches: false,
        media,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    )
    __resetToastStoreForTests()
    counts = { assets: 0, accounts: 0, netWorth: 0 }
    lastBody = undefined
    server.use(
      http.get(`${BASE}/financial-assets`, () => {
        counts.assets += 1
        return ok({ items: [HELD], total: 1 })
      }),
      http.get(`${BASE}/accounts`, () => {
        counts.accounts += 1
        return ok({ items: ACCOUNTS, total: 2 })
      }),
      http.get(`${BASE}/net-worth`, () => {
        counts.netWorth += 1
        return ok({ total_assets: '0', total_liabilities: '0', net_worth: '0', assets: [], accounts: [] })
      }),
    )
  })
  afterEach(() => server.resetHandlers())
  afterAll(() => server.close())

  it('S130-01 買入：送出 body 正確、成功後關閉並重新取得持股與帳戶', async () => {
    server.use(
      http.post(`${BASE}/asset-trades/buy`, async ({ request }) => {
        lastBody = await request.json()
        return ok({ trade: { ...TRADE, side: 'buy', cost: null, realized_gain: null }, asset: HELD, removed: false }, 201)
      }),
    )
    const onClose = renderDialog({ mode: 'buy' })
    await waitFor(() => expect(counts.accounts).toBe(1))
    await waitFor(() => expect(counts.assets).toBe(1))
    const options = within(screen.getByLabelText('帳戶')).getAllByRole('option')
    expect(options.length).toBeGreaterThan(0)

    fireEvent.change(screen.getByLabelText('資產類型'), { target: { value: 'stock' } })
    fireEvent.change(screen.getByLabelText('代號 / 名稱'), { target: { value: '2330' } })
    fireEvent.change(screen.getByLabelText('數量'), { target: { value: '10' } })
    fireEvent.change(screen.getByLabelText('單位'), { target: { value: '股' } })
    fireEvent.change(screen.getByLabelText('實付金額'), { target: { value: '6000' } })
    fireEvent.change(screen.getByLabelText('成交日期'), { target: { value: '2026-12-01' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '確認買入' }))
    })

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(lastBody).toEqual({
      account_uid: 'acc-twd',
      asset_type: 'stock',
      name: '2330',
      input_quantity: '10',
      input_unit: '股',
      amount: '6000',
      trade_date: '2026-12-01',
    })
    await waitFor(() => expect(counts.assets).toBe(2))
    await waitFor(() => expect(counts.accounts).toBe(2))
    await waitFor(() => expect(counts.netWorth).toBe(2))
  })

  it('S130-03 帳戶下拉沒有日幣帳戶', async () => {
    renderDialog({ mode: 'buy' })
    const select = await screen.findByLabelText('帳戶')
    await waitFor(() => expect(within(select).getByRole('option', { name: /郵局/ })).toBeTruthy())
    expect(within(select).queryByRole('option', { name: /日幣戶/ })).toBeNull()
  })

  it('S130-04 賣 7 股：預估成本 18,000、損益 -3,000；送出後顯示後端回傳的損益', async () => {
    server.use(
      http.post(`${BASE}/asset-trades/sell`, async ({ request }) => {
        lastBody = await request.json()
        return ok({ trade: TRADE, asset: { ...HELD, input_quantity: '3.0000' }, removed: false }, 201)
      }),
    )
    const onClose = renderDialog({ mode: 'sell' })
    await screen.findByRole('option', { name: /郵局/ })
    expect(screen.getByText(/目前持有 10 股/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('賣出數量'), { target: { value: '7' } })
    fireEvent.change(screen.getByLabelText('實收金額'), { target: { value: '15000' } })
    expect(screen.getByTestId('estimate-cost').textContent).toContain('18,000')
    expect(screen.getByTestId('estimate-gain').textContent).toContain('-3,000')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '確認賣出' }))
    })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(lastBody).toMatchObject({ financial_asset_uid: 'fa-1', input_quantity: '7', amount: '15000' })
    expect(await screen.findByText('已賣出鴻海 7 股，損益 -3,000')).toBeTruthy()
  })

  it('S130-05 全部賣出後顯示持股已移除提示', async () => {
    server.use(
      http.post(`${BASE}/asset-trades/sell`, () =>
        ok(
          { trade: { ...TRADE, input_quantity: '10.0000', cost: '25714.29', realized_gain: '516.00' }, asset: HELD, removed: true },
          201,
        ),
      ),
    )
    renderDialog({ mode: 'sell' })
    await screen.findByRole('option', { name: /郵局/ })
    fireEvent.change(screen.getByLabelText('賣出數量'), { target: { value: '10' } })
    fireEvent.change(screen.getByLabelText('實收金額'), { target: { value: '25000' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '確認賣出' }))
    })
    expect(await screen.findByText(/持股已移除/)).toBeTruthy()
  })

  it('S130-07 後端 422：錯誤訊息顯示在表單內、對話框不關閉', async () => {
    const detail = '這檔最近一筆成交是 2026-12-01,請先刪除較新的成交再依序補記'
    server.use(
      http.post(`${BASE}/asset-trades/sell`, () =>
        HttpResponse.json({ success: false, data: null, detail, response_code: 422 }, { status: 422 }),
      ),
    )
    const onClose = renderDialog({ mode: 'sell' })
    await screen.findByRole('option', { name: /郵局/ })
    fireEvent.change(screen.getByLabelText('賣出數量'), { target: { value: '1' } })
    fireEvent.change(screen.getByLabelText('實收金額'), { target: { value: '100' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '確認賣出' }))
    })
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(detail)
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
})

describe('estimateSell', () => {
  const base = { baseQuantity: '10.0000', principal: '25714.29' }
  it('賣 7 股：成本 18000.00、損益 -3000.00', () => {
    expect(estimateSell({ ...base, quantity: '7', unit: '股', assetType: 'stock', amount: '15000' })).toEqual({
      cost: '18000.00',
      gain: '-3000.00',
      soldAll: false,
    })
  })
  it('賣光：成本 = 全部本金', () => {
    expect(estimateSell({ ...base, quantity: '10', unit: '股', assetType: 'stock', amount: '26230' })).toEqual({
      cost: '25714.29',
      gain: '515.71',
      soldAll: true,
    })
  })
  it('張換算 1000 股；剩餘本金至少 0.01', () => {
    const r = estimateSell({
      baseQuantity: '1000.0000',
      principal: '0.05',
      quantity: '0.9999',
      unit: '張',
      assetType: 'stock',
      amount: '1',
    })
    expect(r?.cost).toBe('0.04')
  })
  it('貴金屬 1 兩 = 10 錢；本金為 null 或輸入不合法回 null', () => {
    expect(
      estimateSell({ baseQuantity: '20.0000', principal: '1000.00', quantity: '1', unit: '兩', assetType: 'metal', amount: '600' }),
    ).toEqual({ cost: '500.00', gain: '100.00', soldAll: false })
    expect(estimateSell({ ...base, principal: null, quantity: '1', unit: '股', assetType: 'stock', amount: '1' })).toBeNull()
    expect(estimateSell({ ...base, quantity: 'abc', unit: '股', assetType: 'stock', amount: '1' })).toBeNull()
  })
})
