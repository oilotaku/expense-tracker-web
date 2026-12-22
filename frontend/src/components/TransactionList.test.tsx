import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TransactionList } from './TransactionList'
import type {
  TransactionListFilter,
  TransactionListResponse,
  TransactionResponse,
} from '@/lib/api/transactionsApi'

// 同 TransactionFormDialog.test.tsx 既有慣例：msw 尚未涵蓋這種「mock RTK hook 回傳值」的
// page/component 層測試（真實 HTTP mock 走各自的 lib/api/<feature>Api.test.ts），直接 mock 兩個
// 唯讀 query。updateTransaction/deleteTransaction 這兩個 mutation 是本檔用
// `baseApi.injectEndpoints` 就地掛出的（→ TransactionList.tsx 頂部註解），故改 mock
// `@/lib/api/baseApi` 的 `enhanceEndpoints().injectEndpoints()` 呼叫鏈，讓它回傳可控的假 hook。
const useListTransactionsQuery = vi.fn()
const useListCategoryOptionsQuery = vi.fn()
const useListAccountOptionsQuery = vi.fn()
const updateTransfer = vi.fn()
const deleteTransfer = vi.fn()
const useUpdateTransferMutation = vi.fn()
const useDeleteTransferMutation = vi.fn()

vi.mock('@/lib/api/transactionsApi', () => ({
  // 假資料未明列 currentData 時視為與 data 相同（查詢已完成）；要模擬「新參數尚未回來」就明列 currentData: undefined。
  useListTransactionsQuery: (...args: unknown[]) => {
    const result = useListTransactionsQuery(...args)
    return result && !('currentData' in result) ? { ...result, currentData: result.data } : result
  },
  useListCategoryOptionsQuery: () => useListCategoryOptionsQuery(),
  useListAccountOptionsQuery: () => useListAccountOptionsQuery(),
  useUpdateTransferMutation: () => useUpdateTransferMutation(),
  useDeleteTransferMutation: () => useDeleteTransferMutation(),
}))

const updateTransaction = vi.fn()
const deleteTransaction = vi.fn()
const useUpdateTransactionMutation = vi.fn()
const useDeleteTransactionMutation = vi.fn()

vi.mock('@/lib/api/baseApi', () => ({
  resolveApiBaseUrl: () => '/api/v1',
  baseApi: {
    enhanceEndpoints: () => ({
      injectEndpoints: () => ({
        useUpdateTransactionMutation: () => useUpdateTransactionMutation(),
        useDeleteTransactionMutation: () => useDeleteTransactionMutation(),
      }),
    }),
  },
}))

const SAMPLE_TRANSACTION = {
  transaction_uid: 't1',
  account_uid: 'a1',
  category_uid: 'c1',
  transaction_date: '2026-08-25T09:30:00+08:00',
  description: '午餐',
  amount: '120.50',
  transaction_type: 'expense',
  payment_method: '現金',
  tags: [{ tag_uid: 'g1', name: '聚餐' }],
}

// 轉帳雙分錄的其中一列（→ TransactionResponse transfer_group_uid/transfer_direction/
// transfer_counterpart_account_uid）：這是「轉出」那一列，account_uid 是來源帳戶（現金 a1），
// transfer_counterpart_account_uid 是目標帳戶（銀行 a2）。
const SAMPLE_TRANSFER_OUTBOUND = {
  transaction_uid: 't-transfer-out',
  account_uid: 'a1',
  category_uid: null,
  transaction_date: '2026-08-26T10:00:00+08:00',
  description: '轉帳到銀行',
  amount: '500.00',
  transaction_type: 'transfer',
  payment_method: '銀行轉帳',
  tags: [],
  transfer_group_uid: 'g1',
  transfer_direction: 'out',
  transfer_counterpart_account_uid: 'a2',
}

// 同 TransactionFormDialog.test.tsx：本頁 render 出的 <TransactionFormDialog> 需要 matchMedia
// （useBreakpoint / useReducedMotion），jsdom 預設沒有，手動 stub。桌機/行動兩種版面本身是
// CSS-only 切換（→ FE-063），測試環境不載入真實 Tailwind CSS，兩棵樹會同時出現在 DOM 裡，
// 故所有查詢一律用 `within(screen.getByRole('table'))` 或 `getAllByRole/getAllByText` 明確
// 消歧義，不能直接假設某段文字/角色只出現一次。
function stubMatchMedia(isDesktop: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((media: string) => ({
      matches: media.includes('768px') ? isDesktop : false,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  )
}

describe('TransactionList', () => {
  beforeEach(() => {
    stubMatchMedia(true)
    useListTransactionsQuery.mockReset().mockReturnValue({
      data: { items: [SAMPLE_TRANSACTION], total: 1 },
      isLoading: false,
      error: undefined,
    })
    useListCategoryOptionsQuery.mockReturnValue({
      data: [{ category_uid: 'c1', name: '餐飲', color: '#8B6ED6', icon: 'food' }],
    })
    useListAccountOptionsQuery.mockReturnValue({
      data: [
        { account_uid: 'a1', name: '現金', balance: '100.00', currency: 'TWD' },
        { account_uid: 'a2', name: '銀行', balance: '5000.00', currency: 'TWD' },
      ],
    })
    updateTransaction.mockReset().mockReturnValue({ unwrap: () => Promise.resolve(SAMPLE_TRANSACTION) })
    deleteTransaction.mockReset().mockReturnValue({ unwrap: () => Promise.resolve(undefined) })
    useUpdateTransactionMutation.mockReturnValue([updateTransaction, { isLoading: false }])
    useDeleteTransactionMutation.mockReturnValue([deleteTransaction, { isLoading: false }])

    updateTransfer.mockReset().mockReturnValue({ unwrap: () => Promise.resolve(SAMPLE_TRANSFER_OUTBOUND) })
    deleteTransfer.mockReset().mockReturnValue({ unwrap: () => Promise.resolve(undefined) })
    useUpdateTransferMutation.mockReturnValue([updateTransfer, { isLoading: false }])
    useDeleteTransferMutation.mockReturnValue([deleteTransfer, { isLoading: false }])
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('render 交易清單', () => {
    render(<TransactionList />)
    const table = within(screen.getByRole('table'))
    expect(table.getByText('午餐')).toBeInTheDocument()
    expect(table.getByText('餐飲')).toBeInTheDocument()
    expect(table.getByText('支出')).toBeInTheDocument()
  })

  it('S150-26 買賣列 is_estimated 為 true 時顯示定期定額估算標籤', () => {
    useListTransactionsQuery.mockReturnValue({
      data: { items: [{ ...SAMPLE_TRANSACTION, transaction_type: 'trade', description: '定期定額（估算）', trade: { asset_trade_uid: 'at1', side: 'buy', asset_name: '0056', asset_type: 'stock', input_quantity: '80.0000', input_unit: '股', is_estimated: true } }], total: 1 },
      isLoading: false,
      error: undefined,
    })
    render(<TransactionList />)
    expect(screen.getAllByText('定期定額（估算）').length).toBeGreaterThan(0)
  })

  it.each([false, undefined])('S150-26 買賣列 is_estimated 為 %s 時不顯示估算標籤', (isEstimated) => {
    useListTransactionsQuery.mockReturnValue({
      data: { items: [{ ...SAMPLE_TRANSACTION, transaction_type: 'trade', description: '一般買入', trade: { asset_trade_uid: 'at1', side: 'buy', asset_name: '0056', asset_type: 'stock', input_quantity: '80.0000', input_unit: '股', ...(isEstimated === undefined ? {} : { is_estimated: isEstimated }) } }], total: 1 },
      isLoading: false,
      error: undefined,
    })
    render(<TransactionList />)
    expect(screen.queryByText('定期定額（估算）')).not.toBeInTheDocument()
  })

  it('交易列（桌機表格與行動卡片）顯示分類圖示與分類色', () => {
    useListTransactionsQuery.mockReturnValue({
      data: { items: [SAMPLE_TRANSACTION], total: 1 },
      isLoading: false,
      error: undefined,
    })
    const { container } = render(<TransactionList />)

    const icons = container.querySelectorAll<HTMLElement>('span.h-8.w-8')
    expect(icons).toHaveLength(2)
    icons.forEach((icon) => expect(icon.style.backgroundColor).toBe('rgb(139, 110, 214)'))
  })

  it('自訂分類圖示以圖片顯示', () => {
    useListCategoryOptionsQuery.mockReturnValue({
      data: [{ category_uid: 'c1', name: '餐飲', color: '#8B6ED6', icon: 'custom:abc' }],
    })
    useListTransactionsQuery.mockReturnValue({
      data: { items: [SAMPLE_TRANSACTION], total: 1 },
      isLoading: false,
      error: undefined,
    })
    const { container } = render(<TransactionList />)

    expect(container.querySelectorAll('span.h-8.w-8 img')).toHaveLength(2)
  })

  it('找不到分類或轉帳列仍顯示中性色圖示', () => {
    useListTransactionsQuery.mockReturnValue({
      data: {
        items: [{ ...SAMPLE_TRANSACTION, category_uid: 'gone' }, SAMPLE_TRANSFER_OUTBOUND],
        total: 2,
      },
      isLoading: false,
      error: undefined,
    })
    const { container } = render(<TransactionList />)

    const icons = container.querySelectorAll<HTMLElement>('span.h-8.w-8')
    expect(icons).toHaveLength(4)
    icons.forEach((icon) =>
      expect(icon.style.backgroundColor).toBe('var(--color-chart-other)'),
    )
  })

  it('載入中顯示載入文字，不顯示清單', () => {
    useListTransactionsQuery.mockReturnValue({ data: undefined, isLoading: true, error: undefined })
    render(<TransactionList />)
    expect(screen.getByText('載入中…')).toBeInTheDocument()
    expect(screen.queryByText('午餐')).not.toBeInTheDocument()
  })

  it('清單為空時顯示提示文字', () => {
    useListTransactionsQuery.mockReturnValue({
      data: { items: [], total: 0 },
      isLoading: false,
      error: undefined,
    })
    render(<TransactionList />)
    expect(screen.getByText('沒有符合條件的交易')).toBeInTheDocument()
  })

  it('查詢錯誤時顯示錯誤訊息', () => {
    useListTransactionsQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: { status: 500, data: { detail: '伺服器錯誤' } },
    })
    render(<TransactionList />)
    expect(screen.getByRole('alert')).toHaveTextContent('伺服器錯誤')
  })

  it('篩選條件變更觸發重新查詢：期間/分類皆帶入新的 query 參數', () => {
    render(<TransactionList />)

    fireEvent.change(screen.getByLabelText('分類'), { target: { value: 'c1' } })
    fireEvent.change(screen.getByLabelText('起始日期'), { target: { value: '2026-08-01' } })
    fireEvent.change(screen.getByLabelText('結束日期'), { target: { value: '2026-08-31' } })

    const lastArgs = useListTransactionsQuery.mock.calls.at(-1)?.[0]
    expect(lastArgs).toEqual({
      category_uid: 'c1',
      date_from: '2026-08-01T00:00:00+08:00',
      date_to: '2026-08-31T23:59:59+08:00',
      limit: 50,
      offset: 0,
    })
  })

  describe('載入更多與後端篩選', () => {
    // 假後端：依 limit / offset / 篩選參數回對應切片（型別取自 transactionsApi 的回應型別）。
    let backend: TransactionResponse[]

    function makeTransaction(index: number, overrides: Partial<TransactionResponse> = {}): TransactionResponse {
      return {
        transaction_uid: `t${index}`,
        account_uid: 'a1',
        category_uid: 'c1',
        transaction_date: '2026-08-25T09:30:00+08:00',
        description: `項目${index}`,
        amount: '10.00',
        transaction_type: 'expense',
        payment_method: '現金',
        tags: [],
        transfer_group_uid: null,
        transfer_direction: null,
        transfer_counterpart_account_uid: null,
        ...overrides,
      }
    }

    function fakeList(args: TransactionListFilter | undefined): TransactionListResponse {
      const filtered = backend.filter(
        (t) =>
          (!args?.account_uid || t.account_uid === args.account_uid) &&
          (!args?.transaction_type || t.transaction_type === args.transaction_type),
      )
      const offset = args?.offset ?? 0
      const limit = args?.limit ?? 20
      return { items: filtered.slice(offset, offset + limit), total: filtered.length }
    }

    beforeEach(() => {
      backend = Array.from({ length: 120 }, (_, i) => makeTransaction(i + 1))
      useListTransactionsQuery.mockReset().mockImplementation((args: TransactionListFilter | undefined) => ({
        data: fakeList(args),
        isLoading: false,
        error: undefined,
      }))
    })

    // 不用 getAllByRole：上百列時角色查詢很慢，直接數 tbody 的列。
    function tableRows(): HTMLElement[] {
      return Array.from(document.querySelectorAll<HTMLElement>('table tbody tr'))
    }

    it('S120-07 後端有 120 筆：先顯示 50 筆與「載入更多」，按兩次後 120 筆且按鈕消失', () => {
      render(<TransactionList />)
      expect(tableRows()).toHaveLength(50)

      fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
      expect(tableRows()).toHaveLength(100)
      expect(useListTransactionsQuery).toHaveBeenCalledWith(expect.objectContaining({ limit: 50, offset: 50 }))

      fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
      expect(tableRows()).toHaveLength(120)
      expect(screen.queryByRole('button', { name: '載入更多' })).not.toBeInTheDocument()
    }, 30000) // 桌機表格 + 行動卡片兩棵樹共 240 列，Pi 上渲染較慢

    it('S120-07 載入更多按鈕符合 44px 觸控下限', () => {
      render(<TransactionList />)
      const button = screen.getByRole('button', { name: '載入更多' })
      expect(button).toHaveClass('min-h-11')
      expect(button).toHaveClass('min-w-11')
    })

    it('S120-08 選帳戶後請求帶 account_uid 且 offset=0，畫面不殘留前一個條件載入的列', () => {
      backend = [
        ...Array.from({ length: 55 }, (_, i) => makeTransaction(i + 1)),
        ...Array.from({ length: 5 }, (_, i) => makeTransaction(100 + i, { account_uid: 'a2', description: `銀行項目${i}` })),
      ]
      render(<TransactionList />)
      fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
      expect(tableRows()).toHaveLength(60)
      expect(screen.queryByRole('button', { name: '載入更多' })).not.toBeInTheDocument()

      fireEvent.change(screen.getByLabelText('帳戶'), { target: { value: 'a2' } })

      const lastArgs = useListTransactionsQuery.mock.calls.at(-1)?.[0]
      expect(lastArgs).toMatchObject({ account_uid: 'a2', offset: 0, limit: 50 })
      expect(tableRows()).toHaveLength(5)
      expect(within(screen.getByRole('table')).queryByText('項目1')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '載入更多' })).not.toBeInTheDocument()
    })

    it('AD-016 篩選條件改變、新查詢尚未回來：不顯示上一個條件的列，改顯示載入狀態', () => {
      useListTransactionsQuery.mockReset().mockReturnValue({
        data: { items: [SAMPLE_TRANSACTION], total: 120 },
        currentData: undefined,
        isLoading: false,
        isFetching: true,
        error: undefined,
      })
      render(<TransactionList />)

      expect(screen.getByText('載入中…')).toBeInTheDocument()
      expect(screen.queryByText('午餐')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '載入更多' })).not.toBeInTheDocument()
    })

    it('S120-09 選「收入」後請求帶 transaction_type=income', () => {
      render(<TransactionList />)

      fireEvent.change(screen.getByLabelText('類型'), { target: { value: 'income' } })

      const lastArgs = useListTransactionsQuery.mock.calls.at(-1)?.[0]
      expect(lastArgs).toMatchObject({ transaction_type: 'income', offset: 0 })
    })

    it('載入第二頁後刪除一筆：沒有重複列，筆數正確', async () => {
      backend = Array.from({ length: 60 }, (_, i) => makeTransaction(i + 1))
      deleteTransaction.mockImplementation((uid: string) => {
        backend = backend.filter((t) => t.transaction_uid !== uid)
        return { unwrap: () => Promise.resolve(undefined) }
      })
      const { rerender } = render(<TransactionList />)
      fireEvent.click(screen.getByRole('button', { name: '載入更多' }))
      expect(tableRows()).toHaveLength(60)

      fireEvent.click(within(tableRows()[0]!).getByLabelText('刪除'))
      await act(async () => {
        fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '確認' }))
      })
      rerender(<TransactionList />)

      const rows = tableRows()
      expect(rows).toHaveLength(59)
      const texts = rows.map((row) => row.textContent?.match(/項目\d+/)?.[0])
      expect(new Set(texts).size).toBe(59)
      expect(texts).not.toContain('項目1')
    })
  })

  it('點列開啟編輯表單並預帶既有值', () => {
    render(<TransactionList />)

    fireEvent.click(screen.getByRole('button', { name: '編輯' }))

    const dialog = within(screen.getByRole('dialog'))
    expect(screen.getByText('編輯交易')).toBeInTheDocument()
    expect(dialog.getByLabelText('明細')).toHaveValue('午餐')
    expect(dialog.getByLabelText('帳戶')).toHaveValue('a1')
    // 分類 2026-09-29 起改為常駐按鈕（radio），不再是下拉選單
    expect(dialog.getByRole('radio', { name: '餐飲' })).toHaveAttribute('aria-checked', 'true')
    // v1.7.0（S170-13）：預帶金額去掉小數尾端的 0（API 回傳 120.50），與金額欄算式結果同一套格式
    expect(dialog.getByLabelText('金額')).toHaveValue('120.5')
  })

  it('編輯送出後呼叫 updateTransaction mutation', async () => {
    render(<TransactionList />)

    fireEvent.click(screen.getByRole('button', { name: '編輯' }))
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.change(dialog.getByLabelText('明細'), { target: { value: '晚餐' } })

    await act(async () => {
      fireEvent.click(dialog.getByRole('button', { name: '儲存' }))
    })

    expect(updateTransaction).toHaveBeenCalledTimes(1)
    expect(updateTransaction.mock.calls[0]?.[0]).toMatchObject({
      transactionUid: 't1',
      description: '晚餐',
      account_uid: 'a1',
      category_uid: 'c1',
    })
  })

  it('刪除觸發 ConfirmDialog 且確認後呼叫刪除 API', async () => {
    render(<TransactionList />)

    fireEvent.click(screen.getAllByRole('button', { name: '刪除' })[0]!)
    expect(screen.getByText('刪除「午餐」？')).toBeInTheDocument()

    const dialog = within(screen.getByRole('dialog'))
    await act(async () => {
      fireEvent.click(dialog.getByRole('button', { name: '確認' }))
    })

    expect(deleteTransaction).toHaveBeenCalledWith('t1')
  })

  it('取消刪除確認不呼叫刪除 API', () => {
    render(<TransactionList />)

    fireEvent.click(screen.getAllByRole('button', { name: '刪除' })[0]!)
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.click(dialog.getByRole('button', { name: '取消' }))

    expect(deleteTransaction).not.toHaveBeenCalled()
  })

  describe('行動卡片的螢幕閱讀器語意', () => {
    function mobileList(container: HTMLElement): HTMLElement {
      const list = container.querySelector<HTMLElement>('div.lg\\:hidden')
      if (!list) throw new Error('找不到行動卡片清單')
      return list
    }

    it('S-A11Y-01 收支類型不只靠顏色：編輯按鈕的名稱讀得出「支出」與金額，畫面上金額帶負號', () => {
      const { container } = render(<TransactionList />)
      const list = within(mobileList(container))

      const editButton = list.getByRole('button', { name: /^(?!刪除).*午餐/ })
      expect(editButton).toHaveAccessibleName(expect.stringContaining('支出'))
      expect(editButton).toHaveAccessibleName(expect.stringContaining('121'))
      expect(list.getByText('-121')).toBeInTheDocument()
    })

    it('S-A11Y-01 收入顯示 + 號、轉帳不加號，讀屏名稱帶收支類型', () => {
      useListTransactionsQuery.mockReturnValue({
        data: {
          items: [
            { ...SAMPLE_TRANSACTION, transaction_uid: 't2', description: '薪水', amount: '30000.00', transaction_type: 'income' },
            { ...SAMPLE_TRANSFER_OUTBOUND, description: '轉帳到銀行' },
          ],
          total: 2,
        },
        isLoading: false,
        error: undefined,
      })
      const { container } = render(<TransactionList />)
      const list = within(mobileList(container))

      expect(list.getByText('+30,000')).toBeInTheDocument()
      expect(list.getByRole('button', { name: /^(?!刪除).*薪水/ })).toHaveAccessibleName(expect.stringContaining('收入 +30,000'))
      expect(list.getByText('500')).toBeInTheDocument()
      expect(list.queryByText(/^[+-]500$/)).not.toBeInTheDocument()
      expect(list.getByRole('button', { name: /^(?!刪除).*轉帳到銀行/ })).toHaveAccessibleName(expect.stringContaining('轉帳 500'))
    })

    it('S120-11 手機卡千分位：畫面與讀屏名稱都用同一個格式化入口（含外幣 2 位小數）', () => {
      useListTransactionsQuery.mockReturnValue({
        data: {
          items: [
            { ...SAMPLE_TRANSACTION, transaction_uid: 't-big', description: '買車', amount: '1234567.00' },
          ],
          total: 1,
        },
        isLoading: false,
        error: undefined,
      })
      const { container } = render(<TransactionList />)
      const list = within(mobileList(container))

      expect(list.getByText('-1,234,567')).toBeInTheDocument()
      expect(list.getByRole('button', { name: /^(?!刪除).*買車/ })).toHaveAccessibleName(
        expect.stringContaining('支出 -1,234,567'),
      )
    })

    it('S-A11Y-02 卡片內沒有巢狀互動元件：編輯與刪除是兩顆獨立按鈕，刪除鈕名稱指出是哪一筆', () => {
      const { container } = render(<TransactionList />)
      const list = mobileList(container)

      expect(list.querySelectorAll('[role="button"] button, button button, [role="button"] [role="button"]')).toHaveLength(0)
      const deleteButton = within(list).getByRole('button', { name: /^刪除.*午餐/ })
      fireEvent.click(deleteButton)
      expect(screen.getByText('刪除「午餐」？')).toBeInTheDocument()
    })

    it('S-A11Y-02 點卡片的編輯按鈕開啟編輯表單', () => {
      const { container } = render(<TransactionList />)
      fireEvent.click(within(mobileList(container)).getByRole('button', { name: /^(?!刪除).*午餐/ }))
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
  })

  describe('買賣列（task-007）', () => {
    function tradeRow(uid: string, side: 'buy' | 'sell', amount: string, quantity: string): TransactionResponse {
      return {
        transaction_uid: uid,
        account_uid: 'a1',
        category_uid: null,
        transaction_date: '2026-08-27T10:00:00+08:00',
        description: '',
        amount,
        transaction_type: 'trade',
        payment_method: '',
        tags: [],
        transfer_group_uid: null,
        transfer_direction: null,
        transfer_counterpart_account_uid: null,
        trade: {
          asset_trade_uid: `at-${uid}`,
          side,
          asset_name: '2330',
          asset_type: 'stock',
          input_quantity: quantity,
          input_unit: '股',
        },
      }
    }

    function mobileList(container: HTMLElement): HTMLElement {
      const list = container.querySelector<HTMLElement>('div.lg\\:hidden')
      if (!list) throw new Error('找不到行動卡片清單')
      return list
    }

    beforeEach(() => {
      useListTransactionsQuery.mockReturnValue({
        data: {
          items: [
            tradeRow('t-buy', 'buy', '102145.00', '100.0000'),
            tradeRow('t-sell', 'sell', '49000.00', '49.9500'),
          ],
          total: 2,
        },
        isLoading: false,
        error: undefined,
      })
    })

    it('S130-10 一買一賣：顯示「買入 2330 100 股」金額 -102,145、「賣出 2330 49.95 股」金額 +49,000（數量去尾 0）', () => {
      const { container } = render(<TransactionList />)
      const table = within(screen.getByRole('table'))
      expect(table.getByText('買入 2330 100 股')).toBeInTheDocument()
      expect(table.getByText('賣出 2330 49.95 股')).toBeInTheDocument()
      expect(table.getByText('-102,145 TWD')).toBeInTheDocument()
      expect(table.getByText('+49,000 TWD')).toBeInTheDocument()

      const list = within(mobileList(container))
      expect(list.getByText('-102,145')).toBeInTheDocument()
      expect(list.getByText('+49,000')).toBeInTheDocument()
      expect(list.getByText('買入 2330 100 股')).toBeInTheDocument()
      expect(list.getByRole('link', { name: /買入 2330 100 股 -102,145/ })).toHaveAttribute('href', '/assets')
      expect(list.getByRole('link', { name: /賣出 2330 49.95 股 \+49,000/ })).toHaveAttribute('href', '/assets')
    })

    it('S130-10 類型篩選有「買賣」，選了送出 transaction_type=trade', () => {
      render(<TransactionList />)
      const select = screen.getByLabelText('類型')
      expect(within(select).getByRole('option', { name: '買賣' })).toHaveValue('trade')
      fireEvent.change(select, { target: { value: 'trade' } })
      expect(useListTransactionsQuery.mock.calls.at(-1)?.[0]).toMatchObject({ transaction_type: 'trade' })
    })

    it('S130-11 trade 列沒有編輯與刪除按鈕，有「在資產頁管理」連結指向 /assets', () => {
      const { container } = render(<TransactionList />)
      const table = within(screen.getByRole('table'))
      expect(table.queryByRole('button', { name: '編輯' })).not.toBeInTheDocument()
      expect(table.queryByRole('button', { name: '刪除' })).not.toBeInTheDocument()
      const links = table.getAllByRole('link', { name: '在資產頁管理' })
      expect(links).toHaveLength(2)
      expect(links[0]).toHaveAttribute('href', '/assets')

      const list = within(mobileList(container))
      expect(list.queryAllByRole('button')).toHaveLength(0)
      expect(list.getAllByText('在資產頁管理')).toHaveLength(2)
    })
  })

  describe('轉帳列', () => {
    beforeEach(() => {
      useListTransactionsQuery.mockReturnValue({
        data: { items: [SAMPLE_TRANSFER_OUTBOUND], total: 1 },
        isLoading: false,
        error: undefined,
      })
    })

    it('render 轉帳列：中性色（非收入/支出色）、方向文字「來源 → 目標」、分類顯示「—」', () => {
      render(<TransactionList />)
      const table = within(screen.getByRole('table'))

      expect(table.getByText('轉帳')).toBeInTheDocument()
      expect(table.getByText('—')).toBeInTheDocument()
      expect(table.getByText('現金 → 銀行')).toBeInTheDocument()

      const amountCell = table.getByText('500 TWD')
      expect(amountCell).toHaveClass('text-text-primary')
      expect(amountCell).not.toHaveClass('text-income-700')
      expect(amountCell).not.toHaveClass('text-expense-700')
    })

    it('點轉帳列開啟編輯表單，還原轉出/轉入帳戶（不是分類欄位）', () => {
      render(<TransactionList />)

      fireEvent.click(screen.getByRole('button', { name: '編輯' }))

      const dialog = within(screen.getByRole('dialog'))
      expect(dialog.getByLabelText('轉出帳戶')).toHaveValue('a1')
      expect(dialog.getByLabelText('轉入帳戶')).toHaveValue('a2')
      expect(dialog.queryByLabelText('分類')).not.toBeInTheDocument()
    })

    it('編輯轉帳送出後呼叫 updateTransfer（用 transfer_group_uid，不是 transactionUid）', async () => {
      render(<TransactionList />)

      fireEvent.click(screen.getByRole('button', { name: '編輯' }))
      const dialog = within(screen.getByRole('dialog'))
      fireEvent.change(dialog.getByLabelText('明細'), { target: { value: '轉去儲蓄' } })

      await act(async () => {
        fireEvent.click(dialog.getByRole('button', { name: '儲存' }))
      })

      expect(updateTransfer).toHaveBeenCalledTimes(1)
      expect(updateTransfer.mock.calls[0]?.[0]).toMatchObject({
        transferGroupUid: 'g1',
        description: '轉去儲蓄',
        from_account_uid: 'a1',
        to_account_uid: 'a2',
      })
      expect(updateTransaction).not.toHaveBeenCalled()
    })

    it('刪除轉帳列呼叫 deleteTransfer（用 transfer_group_uid，不是 deleteTransaction）', async () => {
      render(<TransactionList />)

      fireEvent.click(screen.getAllByRole('button', { name: '刪除' })[0]!)
      const dialog = within(screen.getByRole('dialog'))
      await act(async () => {
        fireEvent.click(dialog.getByRole('button', { name: '確認' }))
      })

      expect(deleteTransfer).toHaveBeenCalledWith('g1')
      expect(deleteTransaction).not.toHaveBeenCalled()
    })
  })
})
