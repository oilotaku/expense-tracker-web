import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DcaRuleList } from './DcaRuleList'

const useListDcaRulesQuery = vi.fn()
const updateDcaRule = vi.fn()
const deleteDcaRule = vi.fn()
const useUpdateDcaRuleMutation = vi.fn()
const useDeleteDcaRuleMutation = vi.fn()
const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock('@/hooks/useToast', () => ({
  useToast: () => ({ toasts: [], success: toastSuccess, error: toastError, info: vi.fn(), dismiss: vi.fn() }),
}))
vi.mock('@/lib/api/dcaRulesApi', () => ({
  useListDcaRulesQuery: () => useListDcaRulesQuery(),
  useUpdateDcaRuleMutation: () => useUpdateDcaRuleMutation(),
  useDeleteDcaRuleMutation: () => useDeleteDcaRuleMutation(),
}))

const RULE = { recurring_rule_uid: 'r1', account_uid: 'a1', asset_name: '0056', amount: '3000.00', fee: '1.00', days_of_month: [5, 15, 25], anchor_date: '2027-01-01', is_active: true, last_generated_date: null, next_due_date: '2027-01-15' }

describe('DcaRuleList', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((media: string) => ({ matches: false, media, addEventListener: () => {}, removeEventListener: () => {} })))
    useListDcaRulesQuery.mockReturnValue({ data: { items: [RULE], total: 1 }, isLoading: false, error: undefined })
    toastSuccess.mockReset()
    toastError.mockReset()
    updateDcaRule.mockReset().mockReturnValue({ unwrap: () => Promise.resolve(RULE) })
    deleteDcaRule.mockReset().mockReturnValue({ unwrap: () => Promise.resolve(undefined) })
    useUpdateDcaRuleMutation.mockReturnValue([updateDcaRule, { isLoading: false }])
    useDeleteDcaRuleMutation.mockReturnValue([deleteDcaRule, { isLoading: false }])
  })

  it('S150-01 顯示定期定額摘要與下一個扣款日', () => {
    render(<DcaRuleList onCreate={vi.fn()} onEdit={vi.fn()} />)
    expect(screen.getByText('定期定額 0056｜每月 5、15、25 日｜每次 NT$3,000')).toBeInTheDocument()
    expect(screen.getByText('下一個扣款日 2027/01/15')).toBeInTheDocument()
  })

  it('S150-01 暫停與恢復使用帶代號的可及名稱並呼叫 API', async () => {
    const { rerender } = render(<DcaRuleList onCreate={vi.fn()} onEdit={vi.fn()} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '暫停定期定額 0056' })) })
    expect(updateDcaRule).toHaveBeenCalledWith({ recurring_rule_uid: 'r1', is_active: false })
    useListDcaRulesQuery.mockReturnValue({ data: { items: [{ ...RULE, is_active: false, next_due_date: null }], total: 1 }, isLoading: false, error: undefined })
    rerender(<DcaRuleList onCreate={vi.fn()} onEdit={vi.fn()} />)
    expect(screen.getByText('已暫停')).toBeInTheDocument()
    expect(screen.queryByText(/下一個扣款日/)).not.toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '恢復定期定額 0056' })) })
    expect(updateDcaRule).toHaveBeenLastCalledWith({ recurring_rule_uid: 'r1', is_active: true })
  })

  it('S150-01 刪除前確認，確認後呼叫刪除 API', async () => {
    render(<DcaRuleList onCreate={vi.fn()} onEdit={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '刪除定期定額 0056' }))
    expect(deleteDcaRule).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '刪除' })) })
    expect(deleteDcaRule).toHaveBeenCalledExactlyOnceWith('r1')
  })

  it('S150-01 編輯按鈕呼叫頁面編輯回呼', () => {
    const onEdit = vi.fn()
    render(<DcaRuleList onCreate={vi.fn()} onEdit={onEdit} />)
    fireEvent.click(screen.getByRole('button', { name: '編輯定期定額 0056' }))
    expect(onEdit).toHaveBeenCalledExactlyOnceWith(RULE)
  })

  it('S150-01 「新增定期定額」按鈕在定期定額區塊內，按下呼叫頁面新增回呼', () => {
    const onCreate = vi.fn()
    render(<DcaRuleList onCreate={onCreate} onEdit={vi.fn()} />)
    const section = screen.getByRole('heading', { name: '定期定額' }).closest('section')
    expect(section).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '新增定期定額' }))
    expect(section?.contains(screen.getByRole('button', { name: '新增定期定額' }))).toBe(true)
    expect(onCreate).toHaveBeenCalledOnce()
  })

  it('S150-19 暫停成功與失敗都有提示訊息（螢幕閱讀器會念出）', async () => {
    render(<DcaRuleList onCreate={vi.fn()} onEdit={vi.fn()} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '暫停定期定額 0056' })) })
    expect(toastSuccess).toHaveBeenCalledExactlyOnceWith('已暫停定期定額 0056')

    updateDcaRule.mockReturnValue({ unwrap: () => Promise.reject({ status: 422, data: { detail: '扣款帳戶已刪除或不是新台幣帳戶，請先改選扣款帳戶' } }) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '暫停定期定額 0056' })) })
    expect(toastError).toHaveBeenCalledExactlyOnceWith('扣款帳戶已刪除或不是新台幣帳戶，請先改選扣款帳戶')
  })

  it('S150-21 刪除成功有提示；失敗時提示錯誤且確認對話框不關閉', async () => {
    deleteDcaRule.mockReturnValue({ unwrap: () => Promise.reject({ status: 500, data: null }) })
    render(<DcaRuleList onCreate={vi.fn()} onEdit={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '刪除定期定額 0056' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '刪除' })) })
    expect(toastError).toHaveBeenCalledExactlyOnceWith('刪除定期定額 0056 失敗，請再試一次')
    expect(screen.getByRole('button', { name: '刪除' })).toBeInTheDocument()

    deleteDcaRule.mockReturnValue({ unwrap: () => Promise.resolve(undefined) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '刪除' })) })
    expect(toastSuccess).toHaveBeenCalledExactlyOnceWith('已刪除定期定額 0056')
  })

  it('沒有規則時顯示空狀態', () => {
    useListDcaRulesQuery.mockReturnValue({ data: { items: [], total: 0 }, isLoading: false, error: undefined })
    render(<DcaRuleList onCreate={vi.fn()} onEdit={vi.fn()} />)
    expect(screen.getByText('還沒有定期定額')).toBeInTheDocument()
  })
})
