import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Toaster } from '@/components/common/Toaster'
import { __resetToastStoreForTests } from '@/hooks/useToast'
import AssetsPage from './page'

// tsconfig `strict`（noUncheckedIndexedAccess）讓 `getAllByLabelText(...)[n]` 型別為
// `HTMLElement | undefined`；改用標題定位各表單範圍內查詢，避免陣列索引與非空斷言。
function getFormByHeading(headingText: string): HTMLElement {
  const heading = screen.getByRole('heading', { name: headingText })
  const form = heading.closest('form')
  if (form === null) throw new Error(`找不到標題「${headingText}」所屬的 form`)
  return form
}

// 負債刪除走 <ConfirmDialog>，內部經 <Dialog> 呼叫 useReducedMotion()，jsdom 預設沒有
// matchMedia，需手動 stub（同 accounts/page.test.tsx / categories/page.test.tsx 的作法）。
function stubMatchMedia(): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((media: string) => ({
      matches: false,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  )
}

// 同 BudgetsPage.test.tsx：msw 尚未成為 devDependency，直接 mock RTK Query hook 的回傳值，而非
// 起假 HTTP server。
const replace = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  usePathname: () => '/assets',
}))

const useGetMeQuery = vi.fn()
vi.mock('@/lib/api/authApi', () => ({
  useGetMeQuery: () => useGetMeQuery(),
}))

const createFinancialAsset = vi.fn()
const useCreateFinancialAssetMutation = vi.fn()
const updateFinancialAsset = vi.fn()
const useUpdateFinancialAssetMutation = vi.fn()
const useListFinancialAssetsQuery = vi.fn()
const createLiability = vi.fn()
const useCreateLiabilityMutation = vi.fn()
const repayLiability = vi.fn()
const useRepayLiabilityMutation = vi.fn()
const deleteLiability = vi.fn()
const useDeleteLiabilityMutation = vi.fn()
const useListLiabilitiesQuery = vi.fn()
const useGetNetWorthQuery = vi.fn()
const deleteFinancialAsset = vi.fn()
const useDeleteFinancialAssetMutation = vi.fn()
vi.mock('@/lib/api/assetsApi', () => ({
  useDeleteFinancialAssetMutation: () => useDeleteFinancialAssetMutation(),
  useCreateFinancialAssetMutation: () => useCreateFinancialAssetMutation(),
  useUpdateFinancialAssetMutation: () => useUpdateFinancialAssetMutation(),
  useListFinancialAssetsQuery: () => useListFinancialAssetsQuery(),
  useCreateLiabilityMutation: () => useCreateLiabilityMutation(),
  useRepayLiabilityMutation: () => useRepayLiabilityMutation(),
  useDeleteLiabilityMutation: () => useDeleteLiabilityMutation(),
  useListLiabilitiesQuery: () => useListLiabilitiesQuery(),
  useGetNetWorthQuery: () => useGetNetWorthQuery(),
}))

const buyAsset = vi.fn()
const sellAsset = vi.fn()
const useListAssetTradesQuery = vi.fn()
const useGetRealizedSummaryQuery = vi.fn()
const deleteAssetTrade = vi.fn()
vi.mock('@/lib/api/assetTradesApi', () => ({
  useListAssetTradesQuery: (arg?: unknown) => useListAssetTradesQuery(arg),
  useGetRealizedSummaryQuery: (year: number) => useGetRealizedSummaryQuery(year),
  useDeleteAssetTradeMutation: () => [deleteAssetTrade, { isLoading: false, error: undefined }],
  useBuyAssetMutation: () => [buyAsset, { isLoading: false, error: undefined }],
  useSellAssetMutation: () => [sellAsset, { isLoading: false, error: undefined }],
}))

// LiabilityRecurringSection（負債定期還款）用到的 hooks，同上一律直接 mock 回傳值
const useListAccountOptionsQuery = vi.fn()
const useListCategoryOptionsQuery = vi.fn()
vi.mock('@/lib/api/transactionsApi', () => ({
  useListAccountOptionsQuery: () => useListAccountOptionsQuery(),
  useListCategoryOptionsQuery: () => useListCategoryOptionsQuery(),
}))

const createRecurringRule = vi.fn()
const useCreateRecurringRuleMutation = vi.fn()
const deleteRecurringRule = vi.fn()
const useDeleteRecurringRuleMutation = vi.fn()
const useListRecurringRulesQuery = vi.fn()
vi.mock('@/lib/api/recurringApi', () => ({
  useCreateRecurringRuleMutation: () => useCreateRecurringRuleMutation(),
  useDeleteRecurringRuleMutation: () => useDeleteRecurringRuleMutation(),
  useListRecurringRulesQuery: () => useListRecurringRulesQuery(),
}))

const STOCK_ASSET = {
  financial_asset_uid: 'a1',
  asset_type: 'stock',
  name: '台積電',
  input_quantity: '2.0000',
  input_unit: '張',
  base_quantity: '2000.0000',
  principal_amount: '400000.00',
}

const METAL_ASSET = {
  financial_asset_uid: 'a2',
  asset_type: 'metal',
  name: '黃金',
  input_quantity: '5.0000',
  input_unit: '錢',
  base_quantity: '5.0000',
  principal_amount: null,
}

const SOLD_TRADE = {
  asset_trade_uid: 't1',
  financial_asset_uid: 'a1',
  account_uid: 'acc',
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
  deletable: false,
}

const LIABILITY = {
  liability_uid: 'l1',
  name: '房貸',
  amount: '2000000.00',
  interest_rate: '2.10',
}

describe('AssetsPage', () => {
  beforeEach(() => {
    stubMatchMedia()
    window.localStorage.clear()
    __resetToastStoreForTests()
    replace.mockClear()
    useGetMeQuery.mockReset().mockReturnValue({ isLoading: false, isError: false })

    createFinancialAsset.mockReset().mockReturnValue({
      unwrap: () => Promise.resolve({ ...STOCK_ASSET }),
    })
    useCreateFinancialAssetMutation.mockReset().mockReturnValue([
      createFinancialAsset,
      { isLoading: false, error: undefined },
    ])
    updateFinancialAsset.mockReset().mockReturnValue({
      unwrap: () => Promise.resolve({ ...STOCK_ASSET }),
    })
    useUpdateFinancialAssetMutation.mockReset().mockReturnValue([
      updateFinancialAsset,
      { isLoading: false, error: undefined },
    ])
    useListFinancialAssetsQuery.mockReset().mockReturnValue({
      data: { items: [STOCK_ASSET, METAL_ASSET], total: 2 },
      isLoading: false,
      error: undefined,
    })

    createLiability.mockReset().mockReturnValue({
      unwrap: () => Promise.resolve({ ...LIABILITY }),
    })
    useCreateLiabilityMutation.mockReset().mockReturnValue([
      createLiability,
      { isLoading: false, error: undefined },
    ])
    repayLiability.mockReset().mockReturnValue({
      unwrap: () => Promise.resolve({ ...LIABILITY, amount: '1900000.00' }),
    })
    useRepayLiabilityMutation.mockReset().mockReturnValue([
      repayLiability,
      { isLoading: false, error: undefined },
    ])
    deleteLiability.mockReset().mockReturnValue({
      unwrap: () => Promise.resolve(undefined),
    })
    useDeleteLiabilityMutation.mockReset().mockReturnValue([
      deleteLiability,
      { isLoading: false, error: undefined },
    ])
    useListLiabilitiesQuery.mockReset().mockReturnValue({
      data: { items: [LIABILITY], total: 1 },
      isLoading: false,
      error: undefined,
    })
    useGetNetWorthQuery.mockReset().mockReturnValue({ data: undefined, isLoading: false, error: undefined })
    deleteFinancialAsset.mockReset().mockReturnValue({ unwrap: () => Promise.resolve(undefined) })
    useDeleteFinancialAssetMutation.mockReset().mockReturnValue([
      deleteFinancialAsset,
      { isLoading: false, error: undefined },
    ])
    deleteAssetTrade.mockReset()
    useListAssetTradesQuery.mockReset().mockReturnValue({
      data: { items: [SOLD_TRADE], total: 1 },
      isLoading: false,
      error: undefined,
    })
    useGetRealizedSummaryQuery.mockReset().mockReturnValue({
      data: {
        year: 2026,
        total: '-3000.00',
        months: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, total: i === 11 ? '-3000.00' : '0.00' })),
      },
      isLoading: false,
      error: undefined,
    })

    useListAccountOptionsQuery.mockReset().mockReturnValue({ data: [] })
    useListCategoryOptionsQuery.mockReset().mockReturnValue({ data: [] })
    createRecurringRule.mockReset().mockReturnValue({ unwrap: () => Promise.resolve({}) })
    useCreateRecurringRuleMutation.mockReset().mockReturnValue([
      createRecurringRule,
      { isLoading: false, error: undefined },
    ])
    deleteRecurringRule.mockReset().mockReturnValue({ unwrap: () => Promise.resolve(undefined) })
    useDeleteRecurringRuleMutation.mockReset().mockReturnValue([
      deleteRecurringRule,
      { isLoading: false, error: undefined },
    ])
    useListRecurringRulesQuery.mockReset().mockReturnValue({
      data: { items: [], total: 0 },
      isLoading: false,
      error: undefined,
    })
  })

  it('送出股票表單觸發 createFinancialAsset mutation（asset_type: stock）', async () => {
    render(<AssetsPage />)

    fireEvent.change(screen.getByLabelText('股票代號 / 名稱'), {
      target: { value: '台積電' },
    })
    const stockForm = getFormByHeading('新增股票持股')
    fireEvent.change(within(stockForm).getByLabelText('數量'), { target: { value: '2' } })
    fireEvent.change(within(stockForm).getByLabelText('本金'), { target: { value: '400000' } })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '新增股票' }))
    })

    expect(createFinancialAsset).toHaveBeenCalledWith({
      asset_type: 'stock',
      name: '台積電',
      input_quantity: '2',
      input_unit: '張',
      principal_amount: '400000',
    })
  })

  // 後端 2026-09-29 起同類型同名稱自動合併（→ backend/app/api/v1/financial_assets.py）：
  // 送出前提示會合併、送出後以 toast 顯示合併後總量，使用者才不會以為多了一筆或舊資料被蓋掉。
  it('輸入已持有的標的（忽略前後空白）時顯示合併提示，送出後 toast 顯示合併後總量', async () => {
    render(
      <>
        <Toaster />
        <AssetsPage />
      </>,
    )

    fireEvent.change(screen.getByLabelText('股票代號 / 名稱'), { target: { value: ' 台積電 ' } })
    expect(screen.getByRole('note')).toHaveTextContent('已有「台積電」2.0000 張，送出後會合併數量與本金')

    const stockForm = getFormByHeading('新增股票持股')
    fireEvent.change(within(stockForm).getByLabelText('數量'), { target: { value: '1' } })
    fireEvent.change(within(stockForm).getByLabelText('本金'), { target: { value: '200000' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '新增股票' }))
    })

    expect(screen.getByText('已合併到「台積電」，合計 2.0000 張')).toBeInTheDocument()
  })

  it('輸入尚未持有的標的時不顯示合併提示，送出後 toast 顯示已新增', async () => {
    createFinancialAsset.mockReturnValue({
      unwrap: () => Promise.resolve({ ...STOCK_ASSET, name: '2454', input_quantity: '1.0000' }),
    })
    render(
      <>
        <Toaster />
        <AssetsPage />
      </>,
    )

    fireEvent.change(screen.getByLabelText('股票代號 / 名稱'), { target: { value: '2454' } })
    expect(screen.queryByRole('note')).not.toBeInTheDocument()

    const stockForm = getFormByHeading('新增股票持股')
    fireEvent.change(within(stockForm).getByLabelText('數量'), { target: { value: '1' } })
    fireEvent.change(within(stockForm).getByLabelText('本金'), { target: { value: '5000' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '新增股票' }))
    })

    expect(screen.getByText('已新增「2454」1.0000 張')).toBeInTheDocument()
  })

  it('送出美股表單觸發 createFinancialAsset mutation（asset_type: us_stock，代號轉大寫）', async () => {
    render(<AssetsPage />)

    fireEvent.change(screen.getByLabelText('美股代號'), { target: { value: 'aapl' } })
    const usStockForm = getFormByHeading('新增美股持股')
    fireEvent.change(within(usStockForm).getByLabelText('數量（股）'), {
      target: { value: '10' },
    })
    fireEvent.change(within(usStockForm).getByLabelText('本金（新台幣）'), {
      target: { value: '40000' },
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '新增美股' }))
    })

    expect(createFinancialAsset).toHaveBeenCalledWith({
      asset_type: 'us_stock',
      name: 'AAPL',
      input_quantity: '10',
      input_unit: '股',
      principal_amount: '40000',
    })
  })

  it('送出基金表單觸發 createFinancialAsset mutation（asset_type: fund，代號原樣）', async () => {
    render(<AssetsPage />)

    fireEvent.change(screen.getByLabelText('基金代號'), { target: { value: 'B16,009' } })
    const fundForm = getFormByHeading('新增基金持有')
    fireEvent.change(within(fundForm).getByLabelText('數量（單位）'), {
      target: { value: '10' },
    })
    fireEvent.change(within(fundForm).getByLabelText('本金（新台幣）'), {
      target: { value: '10000' },
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '新增基金' }))
    })

    expect(createFinancialAsset).toHaveBeenCalledWith({
      asset_type: 'fund',
      name: 'B16,009',
      input_quantity: '10',
      input_unit: '單位',
      principal_amount: '10000',
    })
  })

  it('送出貴金屬表單觸發 createFinancialAsset mutation（asset_type: metal）', async () => {
    render(<AssetsPage />)

    fireEvent.change(screen.getByLabelText('品項（例：黃金）'), {
      target: { value: '黃金' },
    })
    const metalForm = getFormByHeading('新增貴金屬持有')
    fireEvent.change(within(metalForm).getByLabelText('數量'), { target: { value: '5' } })
    fireEvent.change(within(metalForm).getByLabelText('本金'), { target: { value: '30000' } })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '新增貴金屬' }))
    })

    expect(createFinancialAsset).toHaveBeenCalledWith({
      asset_type: 'metal',
      name: '黃金',
      input_quantity: '5',
      input_unit: '錢',
      principal_amount: '30000',
    })
  })

  it('送出負債表單觸發 createLiability mutation，利率留空時送出 null', async () => {
    render(<AssetsPage />)

    fireEvent.change(screen.getByLabelText('名稱'), { target: { value: '房貸' } })
    fireEvent.change(screen.getByLabelText('金額'), { target: { value: '2000000' } })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '新增負債' }))
    })

    expect(createLiability).toHaveBeenCalledWith({
      name: '房貸',
      amount: '2000000',
      interest_rate: null,
    })
  })

  it('金融資產清單顯示台股與貴金屬', () => {
    render(<AssetsPage />)
    expect(screen.getByText('台積電')).toBeInTheDocument()
    expect(screen.getByText('台股')).toBeInTheDocument()
    expect(screen.getByText('黃金')).toBeInTheDocument()
    expect(screen.getByText('貴金屬')).toBeInTheDocument()
  })

  it('金融資產清單顯示本金，null 時顯示 em dash', () => {
    render(<AssetsPage />)
    expect(screen.getByText('400,000')).toBeInTheDocument()
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('金融資產清單顯示對比本金的漲跌幅（預設紅漲綠跌），報價暫不可用時不顯示漲跌幅但資產仍正常顯示', () => {
    useGetNetWorthQuery.mockReturnValue({
      data: {
        total_assets: '0.00',
        total_liabilities: '0.00',
        net_worth: '0.00',
        assets: [
          {
            financial_asset_uid: 'a1',
            asset_type: 'stock',
            name: '台積電',
            market_value: '800000.00',
            principal_amount: '400000.00',
            gain_percent: '100.00',
          },
          // a2（黃金）故意不在彙總結果內，模擬報價暫不可用時該筆沒有漲跌幅資料
        ],
      },
      isLoading: false,
      error: undefined,
    })
    render(<AssetsPage />)

    expect(screen.getByText('+100.00%')).toHaveClass('text-expense-700')
    // 黃金（a2）沒有對應的漲跌幅資料，但本身仍正常顯示，不因報價暫不可用而整頁壞掉
    expect(screen.getByText('黃金')).toBeInTheDocument()
  })

  describe('淨資產含舊價時自動重查（v1.8.0）', () => {
    const refetchNetWorth = vi.fn()
    const STALE_NET_WORTH = {
      total_assets: '800000.00',
      total_liabilities: '0.00',
      net_worth: '800000.00',
      assets: [
        {
          financial_asset_uid: 'a1',
          asset_type: 'stock',
          name: '台積電',
          market_value: '800000.00',
          principal_amount: '400000.00',
          gain_percent: '100.00',
        },
      ],
      accounts: [],
      prices_stale: true,
      prices_as_of: '2026-12-23T06:05:00Z',
    }
    const FRESH_NET_WORTH = {
      ...STALE_NET_WORTH,
      total_assets: '1000000.00',
      net_worth: '1000000.00',
      assets: [{ ...STALE_NET_WORTH.assets[0], market_value: '1000000.00', gain_percent: '150.00' }],
      prices_stale: false,
      prices_as_of: null,
    }

    function mockNetWorth(data: object): void {
      useGetNetWorthQuery.mockReturnValue({
        data,
        isLoading: false,
        isFetching: false,
        error: undefined,
        refetch: refetchNetWorth,
      })
    }

    // 分段前進：act 結束時 React 才套用 state 更新並重跑 effect，一次跳 10 秒的話下一輪計時器排不進去
    async function advance(ms: number): Promise<void> {
      for (let remaining = ms; remaining > 0; remaining -= 500) {
        const step = Math.min(remaining, 500)
        await act(async () => {
          await vi.advanceTimersByTimeAsync(step)
        })
      }
    }

    beforeEach(() => {
      vi.useFakeTimers()
      refetchNetWorth.mockReset()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('S180-14 資產頁拿到舊價時在標題區顯示「報價更新中」，2 秒後重查；回新價後漲跌幅徽章更新、提示消失', async () => {
      refetchNetWorth.mockImplementation(() => {
        mockNetWorth(FRESH_NET_WORTH)
        return Promise.resolve()
      })
      mockNetWorth(STALE_NET_WORTH)
      const { rerender } = render(<AssetsPage />)

      const header = screen.getByRole('heading', { level: 1, name: '資產 / 負債' }).parentElement
      if (header === null) throw new Error('找不到頁面標題區')
      const note = within(header).getByText('報價更新中')
      expect(note.closest('[aria-live="polite"]')).not.toBeNull()
      expect(screen.getByText('+100.00%')).toBeInTheDocument()

      await advance(1999)
      expect(refetchNetWorth).toHaveBeenCalledTimes(0)
      await advance(1)
      expect(refetchNetWorth).toHaveBeenCalledTimes(1)

      // 真實環境由 RTK Query 快取更新觸發重繪；這裡 hook 是 mock，手動重繪讓清單讀到新結果
      rerender(<AssetsPage />)
      expect(screen.getByText('+150.00%')).toBeInTheDocument()
      expect(screen.queryByText('+100.00%')).not.toBeInTheDocument()
      expect(screen.queryByText('報價更新中')).not.toBeInTheDocument()

      await advance(10_000)
      expect(refetchNetWorth).toHaveBeenCalledTimes(1)
    })

    it('S180-13 資產頁每次都回舊價時只重查 3 次，之後在標題區顯示報價時間', async () => {
      refetchNetWorth.mockImplementation(() => Promise.resolve())
      mockNetWorth(STALE_NET_WORTH)
      render(<AssetsPage />)

      await advance(10_000)

      expect(refetchNetWorth).toHaveBeenCalledTimes(3)
      // 06:05 UTC = 台北 14:05
      expect(screen.getByText('報價時間：2026/12/23 14:05:00')).toBeInTheDocument()
    })

    it('邊界：資產頁的回應沒有 prices_stale 欄位時不重查、不顯示提示', async () => {
      mockNetWorth({
        total_assets: '800000.00',
        total_liabilities: '0.00',
        net_worth: '800000.00',
        assets: STALE_NET_WORTH.assets,
        accounts: [],
      })
      render(<AssetsPage />)

      await advance(10_000)

      expect(refetchNetWorth).not.toHaveBeenCalled()
      expect(screen.queryByText('報價更新中')).not.toBeInTheDocument()
      expect(screen.queryByText(/報價時間/)).not.toBeInTheDocument()
    })
  })

  it('負債清單顯示名稱、金額與利率', () => {
    render(<AssetsPage />)
    expect(screen.getByText('房貸')).toBeInTheDocument()
    expect(screen.getByText('2,000,000')).toBeInTheDocument()
    expect(screen.getByText('2.10%')).toBeInTheDocument()
  })

  it('尚未新增資產／負債時顯示提示文字', () => {
    useListFinancialAssetsQuery.mockReturnValue({
      data: { items: [], total: 0 },
      isLoading: false,
      error: undefined,
    })
    useListLiabilitiesQuery.mockReturnValue({
      data: { items: [], total: 0 },
      isLoading: false,
      error: undefined,
    })
    render(<AssetsPage />)
    expect(screen.getByText('尚未新增任何金融資產')).toBeInTheDocument()
    expect(screen.getByText('尚未新增任何負債')).toBeInTheDocument()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('編輯金融資產：修改數量與本金後儲存，呼叫 updateFinancialAsset 帶正確 payload', async () => {
    render(<AssetsPage />)

    fireEvent.click(screen.getByLabelText('編輯 台積電'))
    fireEvent.change(screen.getByLabelText('台積電 數量'), { target: { value: '3' } })
    fireEvent.change(screen.getByLabelText('台積電 本金'), { target: { value: '600000' } })

    await act(async () => {
      fireEvent.click(screen.getByLabelText('儲存 台積電'))
    })

    expect(updateFinancialAsset).toHaveBeenCalledExactlyOnceWith({
      financial_asset_uid: 'a1',
      name: '台積電',
      input_quantity: '3',
      input_unit: '張',
      principal_amount: '600000',
    })
  })

  it('取消編輯金融資產不呼叫 updateFinancialAsset', () => {
    render(<AssetsPage />)

    fireEvent.click(screen.getByLabelText('編輯 台積電'))
    fireEvent.change(screen.getByLabelText('台積電 數量'), { target: { value: '3' } })
    fireEvent.click(screen.getByLabelText('取消編輯 台積電'))

    expect(updateFinancialAsset).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('台積電 數量')).not.toBeInTheDocument()
  })

  it('負債還款：輸入小於目前金額的還款金額並選帳戶/分類，呼叫 repayLiability', async () => {
    useListAccountOptionsQuery.mockReturnValue({ data: [{ account_uid: 'acc1', name: '銀行帳戶' }] })
    useListCategoryOptionsQuery.mockReturnValue({ data: [{ category_uid: 'cat1', name: '還款' }] })
    render(<AssetsPage />)

    fireEvent.click(screen.getByLabelText('還款 房貸'))
    fireEvent.change(screen.getByLabelText('房貸 還款金額'), { target: { value: '100000' } })
    fireEvent.change(screen.getByLabelText('房貸 扣款帳戶'), { target: { value: 'acc1' } })
    fireEvent.change(screen.getByLabelText('房貸 分類'), { target: { value: 'cat1' } })
    fireEvent.change(screen.getByLabelText('房貸 支付方式'), { target: { value: '轉帳' } })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '確認還款' }))
    })

    expect(repayLiability).toHaveBeenCalledExactlyOnceWith({
      liability_uid: 'l1',
      amount: '100000',
      account_uid: 'acc1',
      category_uid: 'cat1',
      payment_method: '轉帳',
    })
  })

  it('S-REPAY-03 負債還款金額超過剩餘金額時，前端擋下不送出並顯示提示', () => {
    render(<AssetsPage />)

    fireEvent.click(screen.getByLabelText('還款 房貸'))
    fireEvent.change(screen.getByLabelText('房貸 還款金額'), { target: { value: '2000001' } })

    expect(screen.getByRole('button', { name: '確認還款' })).toBeDisabled()
    expect(screen.getByText('還款金額須大於 0 且不能超過剩餘金額')).toBeInTheDocument()
    expect(repayLiability).not.toHaveBeenCalled()
  })

  it('S-REPAY-01 負債還款金額等於剩餘金額（全額還清）可以送出', async () => {
    useListAccountOptionsQuery.mockReturnValue({ data: [{ account_uid: 'acc1', name: '銀行帳戶' }] })
    render(<AssetsPage />)

    fireEvent.click(screen.getByLabelText('還款 房貸'))
    fireEvent.change(screen.getByLabelText('房貸 還款金額'), { target: { value: '2000000' } })
    fireEvent.change(screen.getByLabelText('房貸 扣款帳戶'), { target: { value: 'acc1' } })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '確認還款' }))
    })

    expect(repayLiability).toHaveBeenCalledExactlyOnceWith({
      liability_uid: 'l1',
      amount: '2000000',
      account_uid: 'acc1',
    })
  })

  it('S-REPAY-06 還款不選分類、不填支付方式也能送出，不帶這兩個欄位', async () => {
    useListAccountOptionsQuery.mockReturnValue({ data: [{ account_uid: 'acc1', name: '銀行帳戶' }] })
    useListCategoryOptionsQuery.mockReturnValue({ data: [{ category_uid: 'cat1', name: '還款' }] })
    render(<AssetsPage />)

    fireEvent.click(screen.getByLabelText('還款 房貸'))
    fireEvent.change(screen.getByLabelText('房貸 還款金額'), { target: { value: '1000' } })
    fireEvent.change(screen.getByLabelText('房貸 扣款帳戶'), { target: { value: 'acc1' } })
    expect(screen.getByRole('option', { name: '不選（記到其他）' })).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '確認還款' }))
    })

    const payload = repayLiability.mock.calls[0]?.[0] as Record<string, unknown>
    expect(payload).toEqual({ liability_uid: 'l1', amount: '1000', account_uid: 'acc1' })
    expect('category_uid' in payload).toBe(false)
    expect('payment_method' in payload).toBe(false)
  })

  it('S-REPAY-01 金額 0 的負債顯示「已還清」，隱藏還款與定期還款，保留刪除', () => {
    useListLiabilitiesQuery.mockReturnValue({
      data: { items: [{ ...LIABILITY, amount: '0.00' }], total: 1 },
      isLoading: false,
      error: undefined,
    })
    render(<AssetsPage />)

    expect(screen.getByText('已還清')).toBeInTheDocument()
    expect(screen.queryByLabelText('還款 房貸')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '設定定期還款' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('刪除 房貸')).toBeInTheDocument()
  })

  it('S-REPAY-06 設定定期還款不選分類、不填支付方式也能送出', async () => {
    useListAccountOptionsQuery.mockReturnValue({ data: [{ account_uid: 'acc1', name: '銀行帳戶' }] })
    render(<AssetsPage />)

    fireEvent.click(screen.getByRole('button', { name: '設定定期還款' }))
    fireEvent.change(screen.getByLabelText('扣款帳戶'), { target: { value: 'acc1' } })
    fireEvent.change(screen.getByLabelText('每期還款金額'), { target: { value: '30000' } })
    fireEvent.change(screen.getByLabelText('起算日'), { target: { value: '2026-09-15' } })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '確認設定' }))
    })

    expect(createRecurringRule).toHaveBeenCalledOnce()
    const payload = createRecurringRule.mock.calls[0]?.[0] as Record<string, unknown>
    expect('category_uid' in payload).toBe(false)
    expect('payment_method' in payload).toBe(false)
    expect(payload['liability_uid']).toBe('l1')
  })

  it('刪除負債走 ConfirmDialog：點刪除按鈕開對話框，確認後才呼叫 deleteLiability', async () => {
    render(<AssetsPage />)

    fireEvent.click(screen.getByLabelText('刪除 房貸'))

    await waitFor(() =>
      expect(screen.getByText('刪除後將無法復原，如尚未還清請改用「還款」逐步扣減金額')).toBeInTheDocument(),
    )
    expect(deleteLiability).not.toHaveBeenCalled()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '刪除' }))
    })

    expect(deleteLiability).toHaveBeenCalledExactlyOnceWith('l1')
  })

  it('取消刪除負債對話框不呼叫 deleteLiability', async () => {
    render(<AssetsPage />)

    fireEvent.click(screen.getByLabelText('刪除 房貸'))
    await waitFor(() => expect(screen.getByRole('button', { name: '取消' })).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(deleteLiability).not.toHaveBeenCalled()
  })

  it('設定定期還款：填寫表單送出後呼叫 createRecurringRule 帶 liability_uid', async () => {
    useListAccountOptionsQuery.mockReturnValue({ data: [{ account_uid: 'acc1', name: '銀行帳戶' }] })
    useListCategoryOptionsQuery.mockReturnValue({ data: [{ category_uid: 'cat1', name: '居住' }] })
    render(<AssetsPage />)

    fireEvent.click(screen.getByRole('button', { name: '設定定期還款' }))
    fireEvent.change(screen.getByLabelText('扣款帳戶'), { target: { value: 'acc1' } })
    fireEvent.change(screen.getByLabelText('分類（選填）'), { target: { value: 'cat1' } })
    fireEvent.change(screen.getByLabelText('每期還款金額'), { target: { value: '30000' } })
    fireEvent.change(screen.getByLabelText('支付方式（選填）'), { target: { value: '轉帳' } })
    fireEvent.change(screen.getByLabelText('起算日'), { target: { value: '2026-09-15' } })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '確認設定' }))
    })

    expect(createRecurringRule).toHaveBeenCalledExactlyOnceWith({
      account_uid: 'acc1',
      category_uid: 'cat1',
      description: '房貸 定期還款',
      amount: '30000',
      transaction_type: 'expense',
      payment_method: '轉帳',
      interval_unit: 'month',
      interval_count: 1,
      anchor_date: '2026-09-15',
      liability_uid: 'l1',
    })
  })

  it('已有定期還款規則時顯示摘要並可取消，呼叫 deleteRecurringRule', async () => {
    useListAccountOptionsQuery.mockReturnValue({ data: [{ account_uid: 'acc1', name: '銀行帳戶' }] })
    useListRecurringRulesQuery.mockReturnValue({
      data: {
        items: [
          {
            recurring_rule_uid: 'r1',
            account_uid: 'acc1',
            category_uid: 'cat1',
            description: '房貸 定期還款',
            amount: '30000.00',
            transaction_type: 'expense',
            payment_method: '轉帳',
            interval_unit: 'month',
            interval_count: 1,
            anchor_date: '2026-09-15',
            last_generated_year_month: null,
            liability_uid: 'l1',
            is_active: true,
          },
        ],
        total: 1,
      },
      isLoading: false,
      error: undefined,
    })
    render(<AssetsPage />)

    expect(screen.getByText(/定期還款中：/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '設定定期還款' })).not.toBeInTheDocument()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '取消定期還款' }))
    })

    expect(deleteRecurringRule).toHaveBeenCalledExactlyOnceWith('r1')
  })

  it('S130-18 「登錄已持有的部位」按鈕存在且說明文字含「不會動到帳戶餘額」', () => {
    render(<AssetsPage />)

    expect(screen.getByRole('button', { name: '登錄已持有的部位' })).toBeInTheDocument()
    expect(screen.getByText(/不會動到帳戶餘額/)).toBeInTheDocument()
  })

  it('S130-18 登錄已持有的部位可收合與展開既有的新增持股表單', () => {
    render(<AssetsPage />)
    const toggle = screen.getByRole('button', { name: '登錄已持有的部位' })

    fireEvent.click(toggle)
    expect(screen.queryByRole('heading', { name: '新增股票持股' })).not.toBeInTheDocument()
    fireEvent.click(toggle)
    expect(screen.getByRole('heading', { name: '新增股票持股' })).toBeInTheDocument()
  })

  it('S130-01 金融資產區有「買入」按鈕，點擊開啟買入對話框且帳戶只列 TWD', () => {
    useListAccountOptionsQuery.mockReturnValue({
      data: [
        { account_uid: 'a-twd', name: '郵局', balance: '1.00', currency: 'TWD' },
        { account_uid: 'a-jpy', name: '日幣戶', balance: '1.00', currency: 'JPY' },
      ],
    })
    render(<AssetsPage />)

    fireEvent.click(screen.getByRole('button', { name: '買入' }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('option', { name: /郵局/ })).toBeInTheDocument()
    expect(within(dialog).queryByRole('option', { name: /日幣戶/ })).not.toBeInTheDocument()
  })

  it('S130-04 每筆持股有「賣出 {名稱}」按鈕，開啟後帶入持股與目前持有數量', () => {
    render(<AssetsPage />)

    expect(screen.getByRole('button', { name: '賣出 黃金' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '賣出 台積電' }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/目前持有 2 張/)).toBeInTheDocument()
  })

  it('S130-19 刪除持股：確認對話框說明成交紀錄會保留，確認後送出刪除，損益區資料不變', async () => {
    render(<AssetsPage />)
    const totalBefore = screen.getByTestId('realized-year-total').textContent
    expect(totalBefore).toContain('3,000')

    fireEvent.click(screen.getByRole('button', { name: '刪除 台積電' }))
    await waitFor(() =>
      expect(screen.getByText('成交紀錄與已實現損益會保留')).toBeInTheDocument(),
    )
    expect(deleteFinancialAsset).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '刪除' }))
    })

    expect(deleteFinancialAsset).toHaveBeenCalledWith('a1')
    expect(screen.getByTestId('realized-year-total').textContent).toBe(totalBefore)
    expect(await screen.findByRole('list', { name: '賣出明細' })).toBeInTheDocument()
  })
})
