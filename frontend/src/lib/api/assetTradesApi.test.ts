import { createElement, type ReactNode } from 'react'
import { renderHook, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { Provider } from 'react-redux'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { makeStore } from '@/store/store'
import {
  useBuyAssetMutation,
  useDeleteAssetTradeMutation,
  useGetRealizedSummaryQuery,
  useListAssetTradesQuery,
  useSellAssetMutation,
} from './assetTradesApi'

const BASE_URL = 'http://localhost:8000/api/v1'
const TRADES_URL = `${BASE_URL}/asset-trades`

const ASSET = {
  financial_asset_uid: 'fa-1',
  asset_type: 'stock',
  name: '2330',
  input_quantity: '10.0000',
  input_unit: '股',
  base_quantity: '10.0000',
  principal_amount: '6000.00',
}
const TRADE = {
  asset_trade_uid: 'at-1',
  financial_asset_uid: 'fa-1',
  account_uid: 'acc-1',
  asset_type: 'stock',
  asset_name: '2330',
  side: 'buy',
  trade_date: '2026-12-01',
  input_quantity: '10.0000',
  input_unit: '股',
  amount: '6000.00',
  cost: null,
  realized_gain: null,
  has_removed_holding: false,
  deletable: true,
}

const server = setupServer()

function renderWithStore<T>(useHook: () => T) {
  const store = makeStore()
  // eslint-disable-next-line react/no-children-prop
  const wrapper = ({ children }: { children: ReactNode }) => createElement(Provider, { store, children })
  return renderHook(useHook, { wrapper })
}

function ok(data: unknown, status = 200) {
  return HttpResponse.json({ success: true, data, detail: null, response_code: status }, { status })
}

describe('assetTradesApi', () => {
  beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
  afterEach(() => server.resetHandlers())
  afterAll(() => server.close())

  it('S130-01 buy：POST /asset-trades/buy，body 原樣送出並回傳 unwrap 後的結果', async () => {
    let body: unknown
    server.use(
      http.post(`${TRADES_URL}/buy`, async ({ request }) => {
        body = await request.json()
        return ok({ trade: TRADE, asset: ASSET, removed: false }, 201)
      }),
    )
    const { result } = renderWithStore(() => useBuyAssetMutation())
    const req = {
      account_uid: 'acc-1',
      asset_type: 'stock' as const,
      name: '2330',
      input_quantity: '10',
      input_unit: '股',
      amount: '6000',
      trade_date: '2026-12-01',
    }
    const res = await result.current[0](req).unwrap()
    expect(body).toEqual(req)
    expect(res.trade.asset_trade_uid).toBe('at-1')
    expect(res.removed).toBe(false)
  })

  it('S130-04 sell：POST /asset-trades/sell，回傳 realized_gain', async () => {
    let body: unknown
    server.use(
      http.post(`${TRADES_URL}/sell`, async ({ request }) => {
        body = await request.json()
        return ok(
          { trade: { ...TRADE, side: 'sell', cost: '18000.00', realized_gain: '-3000.00' }, asset: ASSET, removed: false },
          201,
        )
      }),
    )
    const { result } = renderWithStore(() => useSellAssetMutation())
    const res = await result.current[0]({
      account_uid: 'acc-1',
      financial_asset_uid: 'fa-1',
      input_quantity: '7',
      input_unit: '股',
      amount: '15000',
    }).unwrap()
    expect(body).toEqual({
      account_uid: 'acc-1',
      financial_asset_uid: 'fa-1',
      input_quantity: '7',
      input_unit: '股',
      amount: '15000',
    })
    expect(res.trade.realized_gain).toBe('-3000.00')
  })

  it('listAssetTrades：帶 side 與 year 查詢參數', async () => {
    let search = ''
    server.use(
      http.get(TRADES_URL, ({ request }) => {
        search = new URL(request.url).search
        return ok({ items: [TRADE], total: 1 })
      }),
    )
    const { result } = renderWithStore(() => useListAssetTradesQuery({ side: 'sell', year: 2026 }))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(search).toContain('side=sell')
    expect(search).toContain('year=2026')
    expect(result.current.data?.total).toBe(1)
  })

  it('realizedSummary：GET /asset-trades/realized-summary?year=', async () => {
    let search = ''
    const data = { year: 2026, total: '-3000.00', months: [{ month: 1, total: '0.00' }] }
    server.use(
      http.get(`${TRADES_URL}/realized-summary`, ({ request }) => {
        search = new URL(request.url).search
        return ok(data)
      }),
    )
    const { result } = renderWithStore(() => useGetRealizedSummaryQuery(2026))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(search).toBe('?year=2026')
    expect(result.current.data?.total).toBe('-3000.00')
  })

  it('delete：DELETE /asset-trades/{uid}，data 為 null 不當成錯誤', async () => {
    server.use(
      http.delete(`${TRADES_URL}/:uid`, () =>
        HttpResponse.json({ success: true, data: null, detail: null, response_code: 200 }),
      ),
    )
    const { result } = renderWithStore(() => useDeleteAssetTradeMutation())
    await expect(result.current[0]('at-1').unwrap()).resolves.toBeUndefined()
  })
})
