import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DashboardPage from './page'
import { defaultPeriodSelection, toPeriodRange } from '@/components/dashboard/PeriodSelector'
import type { DashboardSummaryResponse } from '@/lib/api/dashboardApi'

// 同 accounts/page.test.tsx / settings/page.test.tsx：page 層測試直接 mock RTK Query hook 的回傳
// 值來驗證頁面組裝邏輯（真實 HTTP mock 走各自 lib/api/*.test.ts，→ FE-012）。
const push = vi.fn()
const replace = vi.fn()
let searchParams = new URLSearchParams()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => '/dashboard',
  useSearchParams: () => searchParams,
}))

const dispatch = vi.fn()
vi.mock('react-redux', () => ({
  useDispatch: () => dispatch,
}))

// <Dialog> / <NumericKeypad> / <ChartTypeSwitcher> 依賴 useReducedMotion()、
// <TransactionFormDialog> 依賴 useBreakpoint()，jsdom 預設沒有 matchMedia，需手動 stub。
function stubMatchMedia(reducedMotion = false): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((media: string) => ({
      matches: media.includes('prefers-reduced-motion') ? reducedMotion : false,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  )
}

const useGetMeQuery = vi.fn()
vi.mock('@/lib/api/authApi', () => ({
  useGetMeQuery: () => useGetMeQuery(),
}))

const useGetDashboardSummaryQuery = vi.fn()
const useGetCategoryBreakdownQuery = vi.fn()
const useGetDashboardTrendQuery = vi.fn()
vi.mock('@/lib/api/dashboardApi', () => ({
  useGetDashboardSummaryQuery: (args: unknown) => useGetDashboardSummaryQuery(args),
  useGetCategoryBreakdownQuery: (args: unknown) => useGetCategoryBreakdownQuery(args),
  useGetDashboardTrendQuery: (args: unknown) => useGetDashboardTrendQuery(args),
}))

const refetchNetWorth = vi.fn()
const useGetNetWorthQuery = vi.fn()
vi.mock('@/lib/api/assetsApi', () => ({
  useGetNetWorthQuery: () => useGetNetWorthQuery(),
}))

const useListAccountsQuery = vi.fn()
vi.mock('@/lib/api/accountsApi', () => ({
  useListAccountsQuery: () => useListAccountsQuery(),
}))

const useListTransactionsQuery = vi.fn()
const useListCategoryOptionsQuery = vi.fn()
const useListAccountOptionsQuery = vi.fn()
const createTransaction = vi.fn()
const useCreateTransactionMutation = vi.fn()
const createTransfer = vi.fn()
const useCreateTransferMutation = vi.fn()
vi.mock('@/lib/api/transactionsApi', () => ({
  useListTransactionsQuery: (args: unknown) => useListTransactionsQuery(args),
  useListCategoryOptionsQuery: () => useListCategoryOptionsQuery(),
  useListAccountOptionsQuery: () => useListAccountOptionsQuery(),
  useCreateTransactionMutation: () => useCreateTransactionMutation(),
  useCreateTransferMutation: () => useCreateTransferMutation(),
}))

const createRecurringRule = vi.fn()
const useCreateRecurringRuleMutation = vi.fn()
vi.mock('@/lib/api/recurringApi', () => ({
  useCreateRecurringRuleMutation: () => useCreateRecurringRuleMutation(),
}))

const SUMMARY: DashboardSummaryResponse = {
  period: 'month',
  date_from: '2026-09-01T00:00:00+08:00',
  date_to: '2026-09-30T23:59:59+08:00',
  income: '45000.00',
  expense: '28000.00',
  balance: '17000.00',
  budget_remaining: '3200.00',
}

const NET_WORTH = {
  total_assets: '150000.00',
  total_liabilities: '50000.00',
  net_worth: '100000.00',
  assets: [],
  // NetWorthCard 自 629dbdc（外幣帳戶換算 NT$）起會讀 accounts；夾具當時沒補，整組測試一直紅著
  accounts: [],
}

const ACCOUNTS = {
  items: [
    { account_uid: 'a-cash', name: '現金', balance: '12000.00', currency: 'TWD', color: '#8B6ED6', icon: 'wallet' },
  ],
  total: 1,
}

const TRANSACTIONS = {
  items: [
    {
      transaction_uid: 't-1',
      account_uid: 'a-cash',
      category_uid: 'c-food',
      transaction_date: '2026-09-03T00:00:00+08:00',
      description: '午餐',
      amount: '120.00',
      transaction_type: 'expense' as const,
      payment_method: '現金',
      tags: [],
    },
  ],
  total: 1,
}

const CATEGORIES = [{ category_uid: 'c-food', name: '餐飲' }]

function mockSummary(overrides: Partial<DashboardSummaryResponse> = {}): void {
  useGetDashboardSummaryQuery.mockReturnValue({
    data: { ...SUMMARY, ...overrides },
    isLoading: false,
    error: undefined,
  })
}

describe('DashboardPage', () => {
  beforeEach(() => {
    stubMatchMedia()
    push.mockClear()
    replace.mockClear()
    refetchNetWorth.mockClear()
    searchParams = new URLSearchParams()
    window.localStorage.clear()

    useGetMeQuery.mockReset().mockReturnValue({
      data: { user_uid: 'u1', email: 'a@b.com', has_pin: false },
      isLoading: false,
      isError: false,
    })
    useGetDashboardSummaryQuery.mockReset()
    mockSummary()
    useGetCategoryBreakdownQuery.mockReset().mockReturnValue({
      data: { items: [{ category_uid: 'c-food', amount: '120.00' }] },
      isLoading: false,
      error: undefined,
    })
    useGetDashboardTrendQuery.mockReset().mockReturnValue({
      data: { items: [{ date: '2026-09-03', income: '0.00', expense: '120.00' }] },
      isLoading: false,
      error: undefined,
    })
    useGetNetWorthQuery.mockReset().mockReturnValue({
      data: NET_WORTH,
      isLoading: false,
      error: undefined,
      refetch: refetchNetWorth,
    })
    useListAccountsQuery.mockReset().mockReturnValue({ data: ACCOUNTS, isLoading: false, error: undefined })
    useListTransactionsQuery.mockReset().mockReturnValue({ data: TRANSACTIONS })
    useListCategoryOptionsQuery.mockReset().mockReturnValue({ data: CATEGORIES })
    useListAccountOptionsQuery.mockReset().mockReturnValue({ data: ACCOUNTS.items })
    createTransaction.mockReset().mockReturnValue({ unwrap: () => Promise.resolve(TRANSACTIONS.items[0]) })
    useCreateTransactionMutation.mockReset().mockReturnValue([createTransaction, { isLoading: false }])
    createTransfer.mockReset().mockReturnValue({ unwrap: () => Promise.resolve({}) })
    useCreateTransferMutation.mockReset().mockReturnValue([createTransfer, { isLoading: false }])
    createRecurringRule.mockReset().mockReturnValue({ unwrap: () => Promise.resolve({}) })
    useCreateRecurringRuleMutation.mockReset().mockReturnValue([createRecurringRule, { isLoading: false }])
  })

  it('預設以當月期間查詢彙總 API（→ A14 邊界轉換）', () => {
    render(<DashboardPage />)

    const expected = toPeriodRange(defaultPeriodSelection())
    expect(useGetDashboardSummaryQuery).toHaveBeenLastCalledWith({
      period: 'month',
      dateFrom: expected.dateFrom,
      dateTo: expected.dateTo,
    })
  })

  it('彙總載入中顯示載入提示，不顯示卡片數字', () => {
    useGetDashboardSummaryQuery.mockReturnValue({ data: undefined, isLoading: true, error: undefined })
    render(<DashboardPage />)

    expect(screen.getByText('載入中…')).toBeInTheDocument()
    expect(screen.queryByText('收入')).not.toBeInTheDocument()
  })

  it('渲染收入／支出／結餘／預算結餘四張卡片', () => {
    render(<DashboardPage />)

    expect(screen.getByText('收入')).toBeInTheDocument()
    expect(screen.getByText('NT$45,000')).toBeInTheDocument()
    expect(screen.getByText('支出')).toBeInTheDocument()
    expect(screen.getByText('NT$28,000')).toBeInTheDocument()
    expect(screen.getByText('結餘')).toBeInTheDocument()
    expect(screen.getByText('+NT$17,000')).toBeInTheDocument()
    expect(screen.getByText('預算結餘')).toBeInTheDocument()
    expect(screen.getByText('NT$3,200')).toBeInTheDocument()
  })

  it('卡片區桌機 grid-cols-4、平板/行動端結餘跨欄置頂成 Hero；窄於 360px 單欄（→ §9.2 RWD 對應、fixed.md §21）', () => {
    render(<DashboardPage />)

    const section = screen.getByLabelText('期間彙總')
    expect(section).toHaveClass('grid-cols-1')
    expect(section).toHaveClass('min-[360px]:grid-cols-2')
    expect(section).toHaveClass('lg:grid-cols-4')

    const heroTile = screen.getByText('+NT$17,000').closest('div')
    expect(heroTile).toHaveClass('order-first')
    // 單欄時不能有 col-span-2（會長出隱含的第二欄），兩欄起才跨欄
    expect(heroTile).not.toHaveClass('col-span-2')
    expect(heroTile).toHaveClass('min-[360px]:col-span-2')
    expect(heroTile).toHaveClass('lg:col-span-1')
  })

  it('切換期間為「年」時以整年範圍重新查詢，且預算結餘卡顯示後端估算後的數字（→ A7 2026-09-11 修訂）', () => {
    render(<DashboardPage />)

    mockSummary({ period: 'year', budget_remaining: '38400.00' })
    fireEvent.change(screen.getByLabelText('期間'), { target: { value: 'year' } })

    const expected = toPeriodRange({ ...defaultPeriodSelection(), period: 'year' })
    expect(useGetDashboardSummaryQuery).toHaveBeenLastCalledWith({
      period: 'year',
      dateFrom: expected.dateFrom,
      dateTo: expected.dateTo,
    })
    expect(screen.queryByText('預算僅支援月／年度檢視')).not.toBeInTheDocument()
    expect(screen.getByText('NT$38,400')).toBeInTheDocument()
  })

  it('切換期間為「自訂範圍」時顯示預算簡化狀態（→ A7，區間不對齊月份邊界會失真）', () => {
    render(<DashboardPage />)

    mockSummary({ period: 'custom', budget_remaining: null })
    fireEvent.change(screen.getByLabelText('期間'), { target: { value: 'custom' } })

    expect(useGetDashboardSummaryQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ period: 'custom' }),
    )
    expect(screen.getByText('預算僅支援月／年度檢視')).toBeInTheDocument()
  })

  it('行動端 FAB 開啟新增交易表單（→ A12，非路由）', () => {
    render(<DashboardPage />)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '新增交易' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('新增交易')
  })

  it('桌機 Header 的「＋ 新增交易」按鈕同樣開啟表單', () => {
    render(<DashboardPage />)

    fireEvent.click(screen.getByRole('button', { name: '＋ 新增交易' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('報價服務回 424 時帳戶總覽卡顯示可重試提示', () => {
    useGetNetWorthQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: { status: 424, data: { detail: '報價服務暫時無法使用，請稍後再試' } },
      refetch: refetchNetWorth,
    })
    render(<DashboardPage />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      '報價服務暫時無法使用，總資產 / 淨資產暫時無法計算，請稍後再試。',
    )
    fireEvent.click(screen.getByRole('button', { name: '重試' }))
    expect(refetchNetWorth).toHaveBeenCalledTimes(1)
  })

  describe('淨資產含舊價時自動重查（v1.8.0）', () => {
    const STALE_NET_WORTH = {
      ...NET_WORTH,
      prices_stale: true,
      prices_as_of: '2026-12-23T06:05:00Z',
    }
    const FRESH_NET_WORTH = {
      ...NET_WORTH,
      net_worth: '123456.00',
      prices_stale: false,
      prices_as_of: null,
    }

    function mockNetWorth(result: { data?: object; isFetching?: boolean; error?: object }): void {
      useGetNetWorthQuery.mockReturnValue({
        data: result.data,
        isLoading: false,
        isFetching: result.isFetching ?? false,
        error: result.error,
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
      refetchNetWorth.mockReset()
    })

    it('S180-12 先顯示舊價與「報價更新中」，2 秒後重查一次；拿到新價後數字更新、提示消失，全程沒有載入畫面', async () => {
      let finishRefetch: () => void = () => {}
      refetchNetWorth.mockImplementation(() => {
        // 重查進行中：RTK Query 保留上一次的 data，isFetching 為 true、isLoading 仍是 false
        mockNetWorth({ data: STALE_NET_WORTH, isFetching: true })
        return new Promise<void>((resolve) => {
          finishRefetch = () => {
            mockNetWorth({ data: FRESH_NET_WORTH })
            resolve()
          }
        })
      })
      mockNetWorth({ data: STALE_NET_WORTH })
      const { rerender } = render(<DashboardPage />)

      expect(screen.getByText('報價更新中')).toBeInTheDocument()
      expect(screen.getByText('NT$100,000')).toBeInTheDocument()
      expect(screen.queryByText('載入中…')).not.toBeInTheDocument()

      await advance(1999)
      expect(refetchNetWorth).toHaveBeenCalledTimes(0)
      await advance(1)
      expect(refetchNetWorth).toHaveBeenCalledTimes(1)

      rerender(<DashboardPage />)
      expect(screen.getByText('NT$100,000')).toBeInTheDocument()
      expect(screen.getByText('報價更新中')).toBeInTheDocument()
      expect(screen.queryByText('載入中…')).not.toBeInTheDocument()

      await act(async () => {
        finishRefetch()
      })

      expect(screen.getByText('NT$123,456')).toBeInTheDocument()
      expect(screen.queryByText('NT$100,000')).not.toBeInTheDocument()
      expect(screen.queryByText('報價更新中')).not.toBeInTheDocument()
      expect(screen.queryByText(/報價時間/)).not.toBeInTheDocument()
      expect(screen.queryByText('載入中…')).not.toBeInTheDocument()

      await advance(10_000)
      expect(refetchNetWorth).toHaveBeenCalledTimes(1)
    })

    it('S180-13 每次都回舊價時停留 10 秒總共只重查 3 次，之後顯示「報價時間：」與 prices_as_of 的日期時間', async () => {
      refetchNetWorth.mockImplementation(() => Promise.resolve())
      mockNetWorth({ data: STALE_NET_WORTH })
      render(<DashboardPage />)

      await advance(10_000)

      expect(refetchNetWorth).toHaveBeenCalledTimes(3)
      // 06:05 UTC = 台北 14:05
      expect(screen.getByText('報價時間：2026/12/23 14:05:00')).toBeInTheDocument()
      expect(screen.queryByText('報價更新中')).not.toBeInTheDocument()
      expect(screen.getByText('NT$100,000')).toBeInTheDocument()
    })

    it('邊界：回應沒有 prices_stale 欄位時不重查、不顯示提示', async () => {
      mockNetWorth({ data: NET_WORTH })
      render(<DashboardPage />)

      await advance(10_000)

      expect(refetchNetWorth).not.toHaveBeenCalled()
      expect(screen.queryByText('報價更新中')).not.toBeInTheDocument()
      expect(screen.queryByText(/報價時間/)).not.toBeInTheDocument()
    })

    it('邊界：查詢回 424 時不自動重查，仍顯示既有的可重試提示', async () => {
      mockNetWorth({
        data: STALE_NET_WORTH,
        error: { status: 424, data: { detail: '報價服務暫時無法使用，請稍後再試' } },
      })
      render(<DashboardPage />)

      await advance(10_000)

      expect(refetchNetWorth).not.toHaveBeenCalled()
      expect(screen.getByRole('alert')).toHaveTextContent('報價服務暫時無法使用')
      expect(screen.queryByText('報價更新中')).not.toBeInTheDocument()
    })

    it('邊界：離開頁面（卸載）後計時器不再觸發重查', async () => {
      mockNetWorth({ data: STALE_NET_WORTH })
      const { unmount } = render(<DashboardPage />)

      await advance(1000)
      unmount()
      await advance(10_000)

      expect(refetchNetWorth).not.toHaveBeenCalled()
    })
  })

  it('渲染帳戶總覽與最近交易摘要', () => {
    render(<DashboardPage />)

    expect(screen.getByText('帳戶總覽')).toBeInTheDocument()
    expect(screen.getByText('現金')).toBeInTheDocument()
    expect(screen.getByText('最近交易')).toBeInTheDocument()
    expect(screen.getByText('09/03 餐飲')).toBeInTheDocument()
    expect(screen.getByText('-120 TWD')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '查看全部 →' })).toHaveAttribute('href', '/transactions')
  })

  describe('最近交易的轉帳方向（S120-10）', () => {
    const ACCOUNTS_WITH_BANK = {
      items: [
        ...ACCOUNTS.items,
        { account_uid: 'a-bank', name: '銀行', balance: '50000.00', currency: 'TWD', color: '#3366CC', icon: 'bank' },
      ],
      total: 2,
    }

    function transferRow(
      uid: string,
      accountUid: string,
      direction: 'out' | 'in',
      counterpartUid: string,
    ) {
      return {
        transaction_uid: uid,
        account_uid: accountUid,
        category_uid: null,
        transaction_date: '2026-09-04T00:00:00+08:00',
        description: '',
        amount: '500.00',
        transaction_type: 'transfer' as const,
        payment_method: '',
        tags: [],
        transfer_group_uid: 'g-1',
        transfer_direction: direction,
        transfer_counterpart_account_uid: counterpartUid,
      }
    }

    it('S120-10 轉出列顯示「轉出 → 對方帳戶」、轉入列顯示「轉入 ← 對方帳戶」', () => {
      useListAccountsQuery.mockReturnValue({ data: ACCOUNTS_WITH_BANK, isLoading: false, error: undefined })
      useListTransactionsQuery.mockReturnValue({
        data: {
          items: [
            transferRow('t-out', 'a-cash', 'out', 'a-bank'),
            transferRow('t-in', 'a-bank', 'in', 'a-cash'),
          ],
          total: 2,
        },
      })
      render(<DashboardPage />)

      expect(screen.getByText('09/04 轉出 → 銀行')).toBeInTheDocument()
      expect(screen.getByText('09/04 轉入 ← 現金')).toBeInTheDocument()
    })

    it('S120-10 對方帳戶查不到名稱時顯示「未知帳戶」後備文字', () => {
      useListTransactionsQuery.mockReturnValue({
        data: { items: [transferRow('t-out', 'a-cash', 'out', 'a-missing')], total: 1 },
      })
      render(<DashboardPage />)

      expect(screen.getByText('09/04 轉出 → 未知帳戶')).toBeInTheDocument()
    })
  })

  describe('最近交易的買賣列（S130-10）', () => {
    function tradeRow(uid: string, side: 'buy' | 'sell', amount: string) {
      return {
        transaction_uid: uid,
        account_uid: 'a-cash',
        category_uid: null,
        transaction_date: '2026-09-04T00:00:00+08:00',
        description: '',
        amount,
        transaction_type: 'trade' as const,
        payment_method: '',
        tags: [],
        transfer_group_uid: null,
        transfer_direction: null,
        transfer_counterpart_account_uid: null,
        trade: {
          asset_trade_uid: `at-${uid}`,
          side,
          asset_name: '2330',
          asset_type: 'stock' as const,
          input_quantity: '100.0000',
          input_unit: '股',
        },
      }
    }

    it('S130-10 trade 列顯示「買入／賣出 名稱 數量」與帶號金額', () => {
      useListTransactionsQuery.mockReturnValue({
        data: {
          items: [tradeRow('t-buy', 'buy', '102145.00'), tradeRow('t-sell', 'sell', '49000.00')],
          total: 2,
        },
      })
      render(<DashboardPage />)

      expect(screen.getByText('09/04 買入 2330 100 股')).toBeInTheDocument()
      expect(screen.getByText('09/04 賣出 2330 100 股')).toBeInTheDocument()
      expect(screen.getByText(/^-102,145 /)).toBeInTheDocument()
      expect(screen.getByText(/^\+49,000 /)).toBeInTheDocument()
    })
  })

  describe('PIN 快速登入提醒', () => {
    const REMINDER_TITLE = '要設定 PIN 快速登入嗎？'
    const REMINDER_STORAGE_KEY = 'pin-reminder-shown:u1'

    it('註冊後首次登入（?justRegistered=1）顯示提醒、記下旗標並清掉 query param', () => {
      searchParams = new URLSearchParams('justRegistered=1')
      render(<DashboardPage />)

      expect(screen.getByText(REMINDER_TITLE)).toBeInTheDocument()
      // 顯示的當下就記錄，使用者直接離開也不會再跳
      expect(window.localStorage.getItem(REMINDER_STORAGE_KEY)).toBe('shown')
      expect(replace).toHaveBeenCalledWith('/dashboard')
    })

    it('沒有 justRegistered 時不顯示提醒（不騷擾刻意不設 PIN 的既有使用者）', () => {
      render(<DashboardPage />)

      expect(screen.queryByText(REMINDER_TITLE)).not.toBeInTheDocument()
      expect(window.localStorage.getItem(REMINDER_STORAGE_KEY)).toBeNull()
    })

    it('同一裝置已提醒過就不再顯示，即使又帶 justRegistered', () => {
      window.localStorage.setItem(REMINDER_STORAGE_KEY, 'shown')
      searchParams = new URLSearchParams('justRegistered=1')
      render(<DashboardPage />)

      expect(screen.queryByText(REMINDER_TITLE)).not.toBeInTheDocument()
    })

    it('「立即設定」導向設定頁（§9.7 既有 PIN 設定流程）', () => {
      searchParams = new URLSearchParams('justRegistered=1')
      render(<DashboardPage />)

      fireEvent.click(screen.getByRole('button', { name: '立即設定' }))

      expect(push).toHaveBeenCalledWith('/settings')
    })

    it('「稍後再說」不導頁，且重新進入頁面也不再出現', () => {
      searchParams = new URLSearchParams('justRegistered=1')
      const { unmount } = render(<DashboardPage />)

      fireEvent.click(screen.getByRole('button', { name: '稍後再說' }))
      expect(push).not.toHaveBeenCalled()

      unmount()
      render(<DashboardPage />)
      expect(screen.queryByText(REMINDER_TITLE)).not.toBeInTheDocument()
    })
  })

  it('prefers-reduced-motion 時圖表切換仍可用（動畫降級不停用功能，→ §6）', () => {
    stubMatchMedia(true)
    render(<DashboardPage />)

    expect(screen.getByRole('tablist', { name: '圖表類型' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: '折線' }))
    expect(screen.getByRole('tab', { name: '折線' })).toHaveAttribute('aria-selected', 'true')
  })

  it('分類圖表直接使用後端彙總 API 回傳、已換算成 TWD 的金額（外幣換算邏輯已搬到後端）', () => {
    // 後端 GET /dashboard/category-breakdown 已把跨幣別交易換算成 TWD 加總完畢
    // （→ backend/app/services/dashboard_service.py get_category_breakdown，對應後端測試
    // test_category_breakdown_converts_foreign_currency_to_twd），前端只需把字串轉數字餵給圖表。
    useGetCategoryBreakdownQuery.mockReturnValue({
      data: { items: [{ category_uid: 'c-food', amount: '435.00' }] },
      isLoading: false,
      error: undefined,
    })

    render(<DashboardPage />)

    expect(screen.getByText('NT$435')).toBeInTheDocument()
    expect(screen.queryByText('NT$130')).not.toBeInTheDocument()
  })
})
