import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DcaRuleList } from './DcaRuleList'

const useListDcaRulesQuery = vi.fn()
const updateDcaRule = vi.fn()
const deleteDcaRule = vi.fn()
const useUpdateDcaRuleMutation = vi.fn()
const useDeleteDcaRuleMutation = vi.fn()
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
    updateDcaRule.mockReset().mockReturnValue({ unwrap: () => Promise.resolve(RULE) })
    deleteDcaRule.mockReset().mockReturnValue({ unwrap: () => Promise.resolve(undefined) })
    useUpdateDcaRuleMutation.mockReturnValue([updateDcaRule, { isLoading: false }])
    useDeleteDcaRuleMutation.mockReturnValue([deleteDcaRule, { isLoading: false }])
  })

  it('S150-01 顯示定期定額摘要與下一個扣款日', () => {
    render(<DcaRuleList onEdit={vi.fn()} />)
    expect(screen.getByText('定期定額 0056｜每月 5、15、25 日｜每次 NT$3,000')).toBeInTheDocument()
    expect(screen.getByText('下一個扣款日 2027/1/15')).toBeInTheDocument()
  })

  it('S150-01 暫停與恢復使用帶代號的可及名稱並呼叫 API', async () => {
    const { rerender } = render(<DcaRuleList onEdit={vi.fn()} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '暫停定期定額 0056' })) })
    expect(updateDcaRule).toHaveBeenCalledWith({ recurring_rule_uid: 'r1', is_active: false })
    useListDcaRulesQuery.mockReturnValue({ data: { items: [{ ...RULE, is_active: false, next_due_date: null }], total: 1 }, isLoading: false, error: undefined })
    rerender(<DcaRuleList onEdit={vi.fn()} />)
    expect(screen.getByText('已暫停')).toBeInTheDocument()
    expect(screen.queryByText(/下一個扣款日/)).not.toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '恢復定期定額 0056' })) })
    expect(updateDcaRule).toHaveBeenLastCalledWith({ recurring_rule_uid: 'r1', is_active: true })
  })

  it('S150-01 刪除前確認，確認後呼叫刪除 API', async () => {
    render(<DcaRuleList onEdit={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '刪除定期定額 0056' }))
    expect(deleteDcaRule).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '刪除' })) })
    expect(deleteDcaRule).toHaveBeenCalledExactlyOnceWith('r1')
  })

  it('S150-01 編輯按鈕呼叫頁面編輯回呼', () => {
    const onEdit = vi.fn()
    render(<DcaRuleList onEdit={onEdit} />)
    fireEvent.click(screen.getByRole('button', { name: '編輯定期定額 0056' }))
    expect(onEdit).toHaveBeenCalledExactlyOnceWith(RULE)
  })

  it('沒有規則時顯示空狀態', () => {
    useListDcaRulesQuery.mockReturnValue({ data: { items: [], total: 0 }, isLoading: false, error: undefined })
    render(<DcaRuleList onEdit={vi.fn()} />)
    expect(screen.getByText('還沒有定期定額')).toBeInTheDocument()
  })
})
