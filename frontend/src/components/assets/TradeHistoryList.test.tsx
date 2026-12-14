import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { Provider } from 'react-redux'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useListFinancialAssetsQuery } from '@/lib/api/assetsApi'
import type { AssetTradeResponse } from '@/lib/api/assetTradesApi'
import { makeStore } from '@/store/store'
import { TradeHistoryList } from './TradeHistoryList'

const BASE = 'http://localhost:8000/api/v1'

function ok(data: unknown) {
  return HttpResponse.json({ success: true, data, detail: null, response_code: 200 })
}

function trade(uid: string, date: string, side: 'buy' | 'sell', deletable: boolean): AssetTradeResponse {
  return {
    asset_trade_uid: uid,
    financial_asset_uid: 'fa-1',
    account_uid: 'acc',
    asset_type: 'stock',
    asset_name: '鴻海',
    side,
    trade_date: date,
    input_quantity: '7.0000',
    input_unit: '股',
    amount: '15000.00',
    cost: side === 'sell' ? '18000.00' : null,
    realized_gain: side === 'sell' ? '-3000.00' : null,
    has_removed_holding: false,
    deletable,
  }
}

const server = setupServer()
let counts = { trades: 0, assets: 0, summary: 0 }
let deleted: string[] = []
let tradeItems = [trade('t2', '2026-12-01', 'sell', true), trade('t1', '2026-11-20', 'buy', false)]
let holdings: { financial_asset_uid: string; name: string }[] = []

function Holdings() {
  const { data } = useListFinancialAssetsQuery()
  return (
    <ul aria-label="持股">
      {(data?.items ?? []).map((a) => (
        <li key={a.financial_asset_uid}>{a.name}</li>
      ))}
    </ul>
  )
}

function renderList() {
  render(
    <Provider store={makeStore()}>
      <Holdings />
      <TradeHistoryList />
    </Provider>,
  )
}

describe('TradeHistoryList', () => {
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
    counts = { trades: 0, assets: 0, summary: 0 }
    deleted = []
    tradeItems = [trade('t2', '2026-12-01', 'sell', true), trade('t1', '2026-11-20', 'buy', false)]
    holdings = []
    server.use(
      http.get(`${BASE}/asset-trades`, () => {
        counts.trades += 1
        return ok({ items: tradeItems, total: tradeItems.length })
      }),
      http.get(`${BASE}/financial-assets`, () => {
        counts.assets += 1
        return ok({ items: holdings, total: holdings.length })
      }),
      http.get(`${BASE}/net-worth`, () =>
        ok({ total_assets: '0', total_liabilities: '0', net_worth: '0', assets: [], accounts: [] }),
      ),
      http.get(`${BASE}/accounts`, () => ok({ items: [], total: 0 })),
    )
  })
  afterEach(() => server.resetHandlers())
  afterAll(() => server.close())

  it('S130-15 刪最近一筆：送出 DELETE 並重新取得持股與成交紀錄', async () => {
    server.use(
      http.delete(`${BASE}/asset-trades/:uid`, ({ params }) => {
        deleted.push(String(params.uid))
        tradeItems = tradeItems.filter((t) => t.asset_trade_uid !== params.uid)
        return ok(null)
      }),
    )
    renderList()
    await waitFor(() => expect(counts.assets).toBe(1))
    fireEvent.click(await screen.findByRole('button', { name: '刪除 2026-12-01 鴻海 賣出' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '刪除' }))
    })
    await waitFor(() => expect(deleted).toEqual(['t2']))
    await waitFor(() => expect(counts.assets).toBe(2))
    await waitFor(() => expect(counts.trades).toBe(2))
    await waitFor(() => expect(screen.queryByText(/賣出/)).not.toBeInTheDocument())
  })

  it('S150-26 成交紀錄在 is_estimated 為 true 時顯示定期定額估算標籤', async () => {
    tradeItems = [{ ...trade('estimated', '2026-12-02', 'buy', false), is_estimated: true }]
    renderList()
    expect(await screen.findByText('定期定額（估算）')).toBeInTheDocument()
  })

  it.each([false, undefined])('S150-26 成交紀錄 is_estimated 為 %s 時不顯示標籤', async (isEstimated) => {
    const item = trade('plain', '2026-12-02', 'buy', false)
    tradeItems = [{ ...item, ...(isEstimated === undefined ? {} : { is_estimated: isEstimated }) }]
    renderList()
    await screen.findByText('鴻海')
    expect(screen.queryByText('定期定額（估算）')).not.toBeInTheDocument()
  })

  it('S130-15 刪除中確認鈕停用：連點只送一次 DELETE，不會誤顯示刪除失敗（R-FE-006）', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.delete(`${BASE}/asset-trades/:uid`, async ({ params }) => {
        deleted.push(String(params.uid))
        await gate
        tradeItems = tradeItems.filter((t) => t.asset_trade_uid !== params.uid)
        return ok(null)
      }),
    )
    renderList()
    fireEvent.click(await screen.findByRole('button', { name: '刪除 2026-12-01 鴻海 賣出' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '刪除' }))
    })
    const busy = await screen.findByRole('button', { name: '刪除中…' })
    expect(busy).toBeDisabled()
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    await act(async () => {
      fireEvent.click(busy)
    })
    release()
    await waitFor(() => expect(screen.queryByText(/賣出/)).not.toBeInTheDocument())
    expect(deleted).toEqual(['t2'])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('S130-16 非最近一筆沒有刪除按鈕；後端回 409 時顯示「請先刪除這檔較新的成交」', async () => {
    server.use(
      http.delete(`${BASE}/asset-trades/:uid`, () =>
        HttpResponse.json(
          { success: false, data: null, detail: '請先刪除較新的成交', response_code: 409 },
          { status: 409 },
        ),
      ),
    )
    renderList()
    const rows = await screen.findAllByRole('listitem', { name: /鴻海/ })
    expect(rows).toHaveLength(2)
    expect(within(rows[1]!).queryByRole('button', { name: /刪除/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '刪除 2026-12-01 鴻海 賣出' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '刪除' }))
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('請先刪除這檔較新的成交')
  })

  it.each([
    '已有同代號的持股，請先刪除之後的買入再刪這筆賣出',
    '這筆買賣的帳戶已刪除，無法還原',
  ])('後端回 409 但原因與先後順序無關時照原文顯示：%s', async (detail) => {
    server.use(
      http.delete(`${BASE}/asset-trades/:uid`, () =>
        HttpResponse.json({ success: false, data: null, detail, response_code: 409 }, { status: 409 }),
      ),
    )
    renderList()
    fireEvent.click(await screen.findByRole('button', { name: '刪除 2026-12-01 鴻海 賣出' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '刪除' }))
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
    expect(screen.getByRole('alert')).not.toHaveTextContent('較新的成交')
  })

  it('S130-17 刪除全部賣出那筆後持股清單重新出現該持股', async () => {
    server.use(
      http.delete(`${BASE}/asset-trades/:uid`, () => {
        holdings = [{ financial_asset_uid: 'fa-1', name: '鴻海' }]
        tradeItems = []
        return ok(null)
      }),
    )
    renderList()
    const holdingList = await screen.findByRole('list', { name: '持股' })
    expect(within(holdingList).queryByText('鴻海')).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: '刪除 2026-12-01 鴻海 賣出' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '刪除' }))
    })
    expect(await within(holdingList).findByText('鴻海')).toBeInTheDocument()
  })
})
