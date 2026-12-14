import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DcaRuleFormDialog } from './DcaRuleFormDialog'

const createDcaRule = vi.fn()
const updateDcaRule = vi.fn()
const useCreateDcaRuleMutation = vi.fn()
const useUpdateDcaRuleMutation = vi.fn()
const useListAccountOptionsQuery = vi.fn()

vi.mock('@/lib/api/dcaRulesApi', () => ({
  useCreateDcaRuleMutation: () => useCreateDcaRuleMutation(),
  useUpdateDcaRuleMutation: () => useUpdateDcaRuleMutation(),
}))
vi.mock('@/lib/api/transactionsApi', () => ({
  useListAccountOptionsQuery: () => useListAccountOptionsQuery(),
}))

describe('DcaRuleFormDialog', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((media: string) => ({ matches: false, media, addEventListener: () => {}, removeEventListener: () => {} })))
    createDcaRule.mockReset().mockReturnValue({ unwrap: () => Promise.resolve({}) })
    updateDcaRule.mockReset().mockReturnValue({ unwrap: () => Promise.resolve({}) })
    useCreateDcaRuleMutation.mockReturnValue([createDcaRule, { isLoading: false, error: undefined }])
    useUpdateDcaRuleMutation.mockReturnValue([updateDcaRule, { isLoading: false, error: undefined }])
    useListAccountOptionsQuery.mockReturnValue({ data: [
      { account_uid: 'a1', name: '主帳戶', currency: 'TWD', balance: '10000.00' },
      { account_uid: 'a2', name: '日幣帳戶', currency: 'JPY', balance: '10000.00' },
    ] })
  })

  function fillValidForm(): void {
    fireEvent.change(screen.getByLabelText('標的（台股代號）'), { target: { value: '0056' } })
    fireEvent.change(screen.getByLabelText('扣款帳戶'), { target: { value: 'a1' } })
    fireEvent.change(screen.getByLabelText('每次預算'), { target: { value: '3000' } })
    fireEvent.change(screen.getByLabelText('扣款日'), { target: { value: '5, 15, 25' } })
    fireEvent.change(screen.getByLabelText('起算日'), { target: { value: '2027-01-01' } })
  }

  it('S150-01 填完送出會以正確內容呼叫建立 API', async () => {
    render(<DcaRuleFormDialog open onClose={vi.fn()} />)
    fillValidForm()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '新增定期定額' })) })
    expect(createDcaRule).toHaveBeenCalledExactlyOnceWith({
      account_uid: 'a1', asset_name: '0056', amount: '3000', days_of_month: [5, 15, 25], fee: '1', anchor_date: '2027-01-01',
    })
  })

  it('S150-03 扣款日填 29 不送出並顯示欄位錯誤', async () => {
    render(<DcaRuleFormDialog open onClose={vi.fn()} />)
    fillValidForm()
    fireEvent.change(screen.getByLabelText('扣款日'), { target: { value: '29' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '新增定期定額' })) })
    expect(createDcaRule).not.toHaveBeenCalled()
    const input = screen.getByLabelText('扣款日')
    expect(input).toHaveAttribute('aria-describedby')
    const describedBy = (input.getAttribute('aria-describedby') ?? '').split(' ')
    const alertId = screen.getByRole('alert').id
    expect(alertId).not.toBe('')
    expect(describedBy).toContain(alertId)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('扣款日必須介於 1 到 28')
    expect(input).toHaveFocus()
  })

  it('必填欄位沒填時不送出並顯示錯誤', async () => {
    render(<DcaRuleFormDialog open onClose={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('扣款日'), { target: { value: '5, 15, 25' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '新增定期定額' })) })
    expect(createDcaRule).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('請填寫標的、扣款帳戶與每次預算')
    expect(screen.getByLabelText('標的（台股代號）')).toHaveFocus()
  })

  it('S150-02 後端回 422 時訊息顯示在表單', () => {
    useCreateDcaRuleMutation.mockReturnValue([createDcaRule, { isLoading: false, error: { status: 422, data: { detail: '定期定額只能使用新台幣帳戶' } } }])
    render(<DcaRuleFormDialog open onClose={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('定期定額只能使用新台幣帳戶')
  })

  it('扣款帳戶選單只列新台幣帳戶，說明關聯至扣款日欄位', () => {
    render(<DcaRuleFormDialog open onClose={vi.fn()} />)
    const account = screen.getByLabelText('扣款帳戶')
    expect(within(account).getByRole('option', { name: '主帳戶' })).toBeInTheDocument()
    expect(within(account).queryByRole('option', { name: '日幣帳戶' })).not.toBeInTheDocument()
    expect(screen.getByText(/每月幾日扣款/)).toHaveAttribute('id')
  })
})
