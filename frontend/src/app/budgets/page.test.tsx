import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BudgetsPage from './page'

// 同 TransactionForm.test.tsx / AuthGuard.test.tsx：msw 尚未成為 devDependency，直接 mock
// RTK Query hook 的回傳值，而非起假 HTTP server。
const replace = vi.fn()
// 需要 next/navigation（→ AppShell.test.tsx 同一 mock）。
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  usePathname: () => '/budgets',
}))

// <AppShell> 內的 <BottomNav>「更多」<Dialog> 依賴 useReducedMotion()，jsdom 預設沒有
// matchMedia（→ dashboard/page.test.tsx / AppShell.test.tsx 同一 stub）。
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

const useGetMeQuery = vi.fn()
vi.mock('@/lib/api/authApi', () => ({
  useGetMeQuery: () => useGetMeQuery(),
}))

const useListCategoryOptionsQuery = vi.fn()
vi.mock('@/lib/api/transactionsApi', () => ({
  useListCategoryOptionsQuery: () => useListCategoryOptionsQuery(),
}))

const createBudget = vi.fn()
const useCreateBudgetMutation = vi.fn()
const useListBudgetsQuery = vi.fn()
const useGetBudgetSummaryQuery = vi.fn()
const updateBudget = vi.fn()
const useUpdateBudgetMutation = vi.fn()
const deleteBudget = vi.fn()
const useDeleteBudgetMutation = vi.fn()
vi.mock('@/lib/api/budgetsApi', () => ({
  useCreateBudgetMutation: () => useCreateBudgetMutation(),
  useListBudgetsQuery: () => useListBudgetsQuery(),
  useGetBudgetSummaryQuery: (budgetUid: string) => useGetBudgetSummaryQuery(budgetUid),
  useUpdateBudgetMutation: () => useUpdateBudgetMutation(),
  useDeleteBudgetMutation: () => useDeleteBudgetMutation(),
}))

const CATEGORY = { category_uid: 'c1', name: '餐飲' }

const BUDGET_MONTHLY = {
  budget_uid: 'b1',
  category_uid: 'c1',
  period_type: 'monthly',
  limit_amount: '3000.00',
}

describe('BudgetsPage', () => {
  beforeEach(() => {
    stubMatchMedia()
    replace.mockClear()
    useGetMeQuery.mockReset().mockReturnValue({ isLoading: false, isError: false })
    useListCategoryOptionsQuery.mockReset().mockReturnValue({ data: [CATEGORY] })
    createBudget.mockReset().mockReturnValue({
      unwrap: () => Promise.resolve({ ...BUDGET_MONTHLY }),
    })
    useCreateBudgetMutation.mockReset().mockReturnValue([
      createBudget,
      { isLoading: false, error: undefined },
    ])
    useListBudgetsQuery.mockReset().mockReturnValue({
      data: { items: [BUDGET_MONTHLY], total: 1 },
      isLoading: false,
      error: undefined,
    })
    useGetBudgetSummaryQuery.mockReset()

    updateBudget.mockReset().mockReturnValue({ unwrap: () => Promise.resolve({ ...BUDGET_MONTHLY }) })
    useUpdateBudgetMutation.mockReset().mockReturnValue([updateBudget, { isLoading: false }])
    deleteBudget.mockReset().mockReturnValue({ unwrap: () => Promise.resolve(undefined) })
    useDeleteBudgetMutation.mockReset().mockReturnValue([deleteBudget, { isLoading: false }])
  })

  it('送出表單觸發 createBudget mutation', async () => {
    useGetBudgetSummaryQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: undefined,
    })
    render(<BudgetsPage />)

    fireEvent.change(screen.getByLabelText('分類'), { target: { value: 'c1' } })
    fireEvent.change(screen.getByLabelText('期間'), { target: { value: 'daily' } })
    fireEvent.change(screen.getByLabelText('上限金額'), { target: { value: '500' } })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '新增預算' }))
    })

    expect(createBudget).toHaveBeenCalledTimes(1)
    expect(createBudget).toHaveBeenCalledWith({
      category_uid: 'c1',
      period_type: 'daily',
      limit_amount: '500',
    })
  })

  it('新增預算失敗時顯示錯誤訊息', () => {
    useCreateBudgetMutation.mockReturnValue([
      createBudget,
      { isLoading: false, error: { status: 409, data: { detail: '此分類已存在同期間類型的預算' } } },
    ])
    useGetBudgetSummaryQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: undefined,
    })
    render(<BudgetsPage />)
    expect(screen.getByRole('alert')).toHaveTextContent('此分類已存在同期間類型的預算')
  })

  it('正常狀態（<80%）：進度條套用 primary 色系並同時渲染 icon 與「已使用 N%」文字', () => {
    useGetBudgetSummaryQuery.mockReturnValue({
      data: {
        budget_uid: 'b1',
        category_uid: 'c1',
        period_type: 'monthly',
        limit_amount: '3000.00',
        spent_amount: '1200.00',
        remaining_amount: '1800.00',
        is_over_budget: false,
      },
      isLoading: false,
      error: undefined,
    })
    render(<BudgetsPage />)

    // '餐飲' 同時出現在分類下拉選項與進度卡片，故用 getAllByText 確認至少有卡片顯示
    expect(screen.getAllByText('餐飲').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('1,200')).toBeInTheDocument()

    const bar = screen.getByTestId('budget-progress-bar')
    expect(bar).toHaveClass('bg-primary-600')
    expect(bar).not.toHaveClass('bg-warning-600')
    expect(bar).not.toHaveClass('bg-danger-700')

    const meterText = screen.getByText(/已使用 40%/)
    expect(meterText).toBeInTheDocument()
    expect(meterText).toHaveTextContent('✓')
    expect(meterText).not.toHaveAttribute('role', 'alert')
    expect(screen.queryByText(/已超支/)).not.toBeInTheDocument()
  })

  it('接近上限狀態（80–99%）：進度條套用 warning 色系並同時渲染 ⚠ icon 與「已使用 85%」文字', () => {
    useGetBudgetSummaryQuery.mockReturnValue({
      data: {
        budget_uid: 'b1',
        category_uid: 'c1',
        period_type: 'monthly',
        limit_amount: '3000.00',
        spent_amount: '2550.00',
        remaining_amount: '450.00',
        is_over_budget: false,
      },
      isLoading: false,
      error: undefined,
    })
    render(<BudgetsPage />)

    const bar = screen.getByTestId('budget-progress-bar')
    expect(bar).toHaveClass('bg-warning-600')
    expect(bar).not.toHaveClass('bg-primary-600')
    expect(bar).not.toHaveClass('bg-danger-700')

    const meterText = screen.getByText(/已使用 85%/)
    expect(meterText).toBeInTheDocument()
    expect(meterText).toHaveTextContent('⚠')
    expect(meterText).not.toHaveAttribute('role', 'alert')
    expect(screen.queryByText(/已超支/)).not.toBeInTheDocument()
  })

  it('超支狀態（≥100%）：進度條套用 danger 色系並同時渲染 🔴 icon 與「已超支 NT$」文字', () => {
    useGetBudgetSummaryQuery.mockReturnValue({
      data: {
        budget_uid: 'b1',
        category_uid: 'c1',
        period_type: 'monthly',
        limit_amount: '3000.00',
        spent_amount: '3500.00',
        remaining_amount: '-500.00',
        is_over_budget: true,
      },
      isLoading: false,
      error: undefined,
    })
    render(<BudgetsPage />)

    const bar = screen.getByTestId('budget-progress-bar')
    expect(bar).toHaveClass('bg-danger-700')
    expect(bar).not.toHaveClass('bg-primary-600')
    expect(bar).not.toHaveClass('bg-warning-600')

    const meterText = screen.getByText(/已超支 NT\$500/)
    expect(meterText).toBeInTheDocument()
    expect(meterText).toHaveTextContent('🔴')
    expect(meterText).toHaveAttribute('role', 'alert')
  })

  it.each([
    ['AD-017 超支 0.40（四捨五入為 0）：顯示「已超支（不到 NT$1）」', '3000.40', '-0.40', '已超支（不到 NT$1）'],
    ['AD-017 超支 500：仍顯示「已超支 NT$500」', '3500.00', '-500.00', '已超支 NT$500'],
  ])('%s', (_name, spent, remaining, expected) => {
    useGetBudgetSummaryQuery.mockReturnValue({
      data: {
        budget_uid: 'b1',
        category_uid: 'c1',
        period_type: 'monthly',
        limit_amount: '3000.00',
        spent_amount: spent,
        remaining_amount: remaining,
        is_over_budget: true,
      },
      isLoading: false,
      error: undefined,
    })
    render(<BudgetsPage />)

    const text = screen.getByRole('alert')
    expect(text).toHaveTextContent(expected)
    if (remaining === '-0.40') expect(text).not.toHaveTextContent('已超支 NT$0')
  })

  it('點編輯展開上限金額輸入框，修改後 blur 呼叫 updateBudget（task-039）', async () => {
    useGetBudgetSummaryQuery.mockReturnValue({
      data: {
        budget_uid: 'b1',
        category_uid: 'c1',
        period_type: 'monthly',
        limit_amount: '3000.00',
        spent_amount: '1200.00',
        remaining_amount: '1800.00',
        is_over_budget: false,
      },
      isLoading: false,
      error: undefined,
    })
    render(<BudgetsPage />)

    fireEvent.click(screen.getByLabelText('編輯 餐飲 預算'))
    // 「上限金額」這個 label 同時出現在頁面上方的新增表單與這張卡片的編輯區塊，
    // 後者是 DOM 順序中的第二個。
    const limitInput = screen.getAllByLabelText('上限金額')[1]!
    fireEvent.change(limitInput, { target: { value: '5000' } })
    await act(async () => {
      fireEvent.blur(limitInput)
    })

    expect(updateBudget).toHaveBeenCalledExactlyOnceWith({ budgetUid: 'b1', limit_amount: '5000' })
  })

  it('點刪除走 ConfirmDialog，確認後呼叫 deleteBudget（task-039）', async () => {
    useGetBudgetSummaryQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: undefined,
    })
    render(<BudgetsPage />)

    fireEvent.click(screen.getByLabelText('刪除 餐飲 預算'))
    expect(screen.getByText('刪除「餐飲」預算？')).toBeInTheDocument()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '刪除' }))
    })
    expect(deleteBudget).toHaveBeenCalledExactlyOnceWith('b1')
  })

  it('尚未設定預算時顯示提示文字', () => {
    useListBudgetsQuery.mockReturnValue({
      data: { items: [], total: 0 },
      isLoading: false,
      error: undefined,
    })
    render(<BudgetsPage />)
    expect(screen.getByText('尚未設定預算')).toBeInTheDocument()
  })
})
