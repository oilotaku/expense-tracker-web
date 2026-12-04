import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Toaster } from '@/components/common/Toaster'
import { __resetToastStoreForTests } from '@/hooks/useToast'
import { TransactionFormDialog } from './TransactionFormDialog'

// 同 TransactionForm.test.tsx 既有慣例：mock RTK Query hook 的回傳值來驗證表單邏輯。本元件
// 刻意不呼叫任何 mutation（→ 元件內註解），故這裡只需 mock 兩個唯讀 query。
const useListAccountOptionsQuery = vi.fn()
const useListCategoryOptionsQuery = vi.fn()

vi.mock('@/lib/api/transactionsApi', () => ({
  useListAccountOptionsQuery: () => useListAccountOptionsQuery(),
  useListCategoryOptionsQuery: () => useListCategoryOptionsQuery(),
}))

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

async function typeAmount(digits: string): Promise<void> {
  for (const digit of digits) {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: `數字 ${digit}` }))
    })
  }
}

describe('TransactionFormDialog', () => {
  beforeEach(() => {
    stubMatchMedia(true)
    useListAccountOptionsQuery.mockReturnValue({
      data: [{ account_uid: 'a1', name: '現金', balance: '100.00', currency: 'TWD' }],
    })
    useListCategoryOptionsQuery.mockReturnValue({
      data: [
        { category_uid: 'c1', name: '餐飲' },
        { category_uid: 'c-other', name: '其他' },
      ],
    })
    try {
      window.localStorage.clear()
    } catch {
      // jsdom 環境下 localStorage 一般可用，clear 失敗不影響測試本身
    }
    __resetToastStoreForTests()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('收支類型預設「支出」；金額為空時擋下送出並顯示錯誤', async () => {
    const onSubmit = vi.fn()
    render(<TransactionFormDialog open onOpenChange={() => {}} onSubmit={onSubmit} />)

    expect(screen.getByRole('radio', { name: '支出' })).toHaveAttribute('aria-checked', 'true')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    })

    expect(screen.queryByText('請選擇收支類型')).not.toBeInTheDocument()
    expect(screen.getByText('請輸入金額')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('留白分類/明細/支付方式送出時，分類補「其他」、明細與支付方式為空字串', async () => {
    const onSubmit = vi.fn()
    render(<TransactionFormDialog open onOpenChange={() => {}} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByRole('radio', { name: '支出' }))
    await typeAmount('120')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    })

    expect(onSubmit).toHaveBeenCalledTimes(1)
    const payload = onSubmit.mock.calls[0]?.[0]
    expect(payload).toMatchObject({
      transaction_type: 'expense',
      amount: '120',
      category_uid: 'c-other',
      description: '',
      account_uid: 'a1',
      payment_method: '',
      recurring: null,
    })
    expect(payload.transaction_date).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\+08:00$/)
  })

  it('金額 > 0 驗證：輸入 0 時擋下送出', async () => {
    const onSubmit = vi.fn()
    render(<TransactionFormDialog open onOpenChange={() => {}} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByRole('radio', { name: '收入' }))
    await typeAmount('0')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    })

    expect(screen.getByText('金額需大於 0')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  // 外幣帳戶功能：轉出/轉入帳戶幣別不同時顯示提示文字，不擋送出（實際換算由後端算，
  // → backend/app/api/v1/transactions.py _convert_amount）。
  it('轉帳模式下，轉出/轉入帳戶幣別不同時顯示換算提示；改回同幣別時提示消失', async () => {
    useListAccountOptionsQuery.mockReturnValue({
      data: [
        { account_uid: 'a1', name: '現金', balance: '100.00', currency: 'TWD' },
        { account_uid: 'a2', name: '美金帳戶', balance: '50.00', currency: 'USD' },
        { account_uid: 'a3', name: '銀行', balance: '200.00', currency: 'TWD' },
      ],
    })
    render(<TransactionFormDialog open onOpenChange={() => {}} onSubmit={vi.fn()} />)

    fireEvent.click(screen.getByRole('radio', { name: '轉帳' }))
    fireEvent.change(screen.getByLabelText('轉出帳戶'), { target: { value: 'a1' } })
    fireEvent.change(screen.getByLabelText('轉入帳戶'), { target: { value: 'a2' } })

    expect(screen.getByText('TWD → USD：將以即時匯率換算成 USD')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('轉入帳戶'), { target: { value: 'a3' } })

    expect(screen.queryByText(/將以即時匯率換算成/)).not.toBeInTheDocument()
  })

  it('RecurringFieldset 週/月/年三種單位可選，勾選固定收支後送出對應 recurring 設定', async () => {
    const onSubmit = vi.fn()
    render(<TransactionFormDialog open onOpenChange={() => {}} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByRole('radio', { name: '支出' }))
    await typeAmount('50')
    fireEvent.click(screen.getByLabelText('固定收支'))
    fireEvent.click(screen.getByRole('button', { name: '週' }))

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    })

    expect(onSubmit).toHaveBeenCalledTimes(1)
    const payload = onSubmit.mock.calls[0]?.[0]
    expect(payload.recurring).toMatchObject({ interval_unit: 'week', interval_count: 1 })
  })

  it('interval_count 超出 1–99 範圍時前端擋下不送出', async () => {
    const onSubmit = vi.fn()
    render(<TransactionFormDialog open onOpenChange={() => {}} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByRole('radio', { name: '支出' }))
    await typeAmount('50')
    fireEvent.click(screen.getByLabelText('固定收支'))
    fireEvent.change(screen.getByLabelText('每幾個月執行一次（1–99）'), {
      target: { value: '150' },
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    })

    expect(screen.getByText('間隔需為 1–99')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('S130-11 收支類型選項只有收入、支出、轉帳，不出現買賣', () => {
    render(<TransactionFormDialog open onOpenChange={() => {}} onSubmit={vi.fn()} />)
    const names = screen.getAllByRole('radio').map((radio) => radio.getAttribute('aria-label') ?? radio.textContent)
    expect(screen.getByRole('radio', { name: '收入' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '支出' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '轉帳' })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /買賣|買入|賣出/ })).not.toBeInTheDocument()
    expect(names.join('')).not.toContain('買賣')
  })

  it('S130-11 以 trade 列開啟（防禦）不渲染表單', () => {
    render(
      <TransactionFormDialog
        open
        onOpenChange={() => {}}
        mode="edit"
        initialValues={{ transaction_type: 'trade' }}
        onSubmit={vi.fn()}
      />,
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: '支出' })).not.toBeInTheDocument()
  })

  it('編輯模式（mode="edit"）預帶既有值', () => {
    render(
      <TransactionFormDialog
        open
        onOpenChange={() => {}}
        mode="edit"
        initialValues={{
          transaction_type: 'income',
          transaction_date: '2026-09-04T14:00:00+08:00',
          amount: '3000',
          category_uid: 'c1',
          description: '獎金',
          account_uid: 'a1',
          payment_method: '銀行轉帳',
          recurring: { interval_unit: 'year', interval_count: 2, anchor_date: '2026-01-01' },
        }}
        onSubmit={vi.fn()}
      />,
    )

    expect(screen.getByRole('radio', { name: '收入' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByLabelText('日期')).toHaveValue('2026-09-04')
    expect(screen.getByDisplayValue('3000')).toBeInTheDocument()
    expect(screen.getByLabelText('明細')).toHaveValue('獎金')
    expect(screen.getByLabelText('固定收支')).toBeChecked()
    expect(screen.getByRole('button', { name: '年' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('起算日')).toHaveValue('2026-01-01')
  })

  // 2026-09-29 記帳流程優化：分類常駐按鈕、成功 toast、儲存並再記一筆、金額計算機。
  it('分類以常駐按鈕顯示：點「餐飲」送出帶該分類，並記入最近使用', async () => {
    const onSubmit = vi.fn()
    render(<TransactionFormDialog open onOpenChange={() => {}} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByRole('radio', { name: '餐飲' }))
    await typeAmount('120')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    })

    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ transaction_type: 'expense', category_uid: 'c1' })
    expect(JSON.parse(window.localStorage.getItem('recent-category-uids') ?? '[]')).toEqual(['c1'])
  })

  it('最近用過的分類排在最前面', () => {
    window.localStorage.setItem('recent-category-uids', JSON.stringify(['c-other']))
    render(<TransactionFormDialog open onOpenChange={() => {}} onSubmit={vi.fn()} />)

    const chips = within(screen.getByRole('radiogroup', { name: '分類' })).getAllByRole('radio')
    expect(chips.map((chip) => chip.textContent)).toEqual(['其他', '餐飲'])
  })

  it('儲存成功後顯示 toast 回饋（類型・分類 金額）', async () => {
    render(
      <>
        <Toaster />
        <TransactionFormDialog open onOpenChange={() => {}} onSubmit={vi.fn()} />
      </>,
    )

    fireEvent.click(screen.getByRole('radio', { name: '餐飲' }))
    await typeAmount('1200')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    })

    expect(screen.getByText('已儲存 支出・餐飲 1,200')).toBeInTheDocument()
  })

  it('「儲存並再記一筆」：送出後對話框不關閉，保留類型與帳戶、清空金額與分類', async () => {
    const onSubmit = vi.fn()
    const onOpenChange = vi.fn()
    render(<TransactionFormDialog open onOpenChange={onOpenChange} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByRole('radio', { name: '收入' }))
    fireEvent.click(screen.getByRole('radio', { name: '餐飲' }))
    await typeAmount('50')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存並再記一筆' }))
    })

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(screen.getByRole('radio', { name: '收入' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: '餐飲' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByLabelText('金額')).toHaveValue('')
    expect(screen.getByLabelText('帳戶')).toHaveValue('a1')
  })

  it('「儲存並再記一筆」驗證沒過時不送出，之後按「儲存」仍照常關閉', async () => {
    const onSubmit = vi.fn()
    const onOpenChange = vi.fn()
    render(<TransactionFormDialog open onOpenChange={onOpenChange} onSubmit={onSubmit} />)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存並再記一筆' }))
    })
    expect(onSubmit).not.toHaveBeenCalled()

    await typeAmount('30')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    })
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('金額鍵盤可以直接計算：120 + 35 送出 155', async () => {
    const onSubmit = vi.fn()
    render(<TransactionFormDialog open onOpenChange={() => {}} onSubmit={onSubmit} />)

    await typeAmount('120')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '加' }))
    })
    await typeAmount('35')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    })

    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ amount: '155' })
  })
})

// v1.4.0 電腦版日期選擇框：模擬有滑鼠的電腦（can-hover 成立），今天固定為台灣時間 2026-12-04。
describe('TransactionFormDialog 電腦版日期選擇框', () => {
  const CAN_HOVER_QUERY = '(min-width: 48rem) and (hover: hover)'

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T04:00:00Z'))
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((media: string) => ({
        matches: media.includes('768px') || media === CAN_HOVER_QUERY,
        media,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    )
    useListAccountOptionsQuery.mockReturnValue({
      data: [
        { account_uid: 'a1', name: '現金', balance: '100.00', currency: 'TWD' },
        { account_uid: 'a2', name: '銀行', balance: '5000.00', currency: 'TWD' },
      ],
    })
    useListCategoryOptionsQuery.mockReturnValue({
      data: [
        { category_uid: 'c1', name: '餐飲' },
        { category_uid: 'c-other', name: '其他' },
      ],
    })
    __resetToastStoreForTests()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const EXPENSE_1204 = {
    transaction_type: 'expense' as const,
    transaction_date: '2026-12-04T00:00:00+08:00',
    amount: '120',
    category_uid: 'c1',
    description: '午餐',
    account_uid: 'a1',
    payment_method: '',
    recurring: null,
  }

  it('S140-02 編輯 12/04 的支出，月曆點 1 號後儲存，送出的日期是 2026-12-01', async () => {
    const onSubmit = vi.fn()
    render(<TransactionFormDialog open onOpenChange={() => {}} mode="edit" initialValues={EXPENSE_1204} onSubmit={onSubmit} />)

    fireEvent.click(screen.getByLabelText('日期'))
    fireEvent.click(screen.getByRole('button', { name: '2026年12月1日星期二' }))
    expect(screen.getByLabelText('日期')).toHaveValue('2026-12-01')
    expect(screen.queryByRole('grid')).not.toBeInTheDocument()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    })

    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      transaction_type: 'expense',
      transaction_date: '2026-12-01T00:00:00+08:00',
    })
  })

  it('S140-03 編輯 12/04 的轉帳，改成 11/30 後儲存，送出的轉帳日期是 2026-11-30', async () => {
    const onSubmit = vi.fn()
    render(
      <TransactionFormDialog
        open
        onOpenChange={() => {}}
        mode="edit"
        initialValues={{
          transaction_type: 'transfer',
          transaction_date: '2026-12-04T00:00:00+08:00',
          amount: '500',
          description: '',
          from_account_uid: 'a1',
          to_account_uid: 'a2',
          payment_method: '',
        }}
        onSubmit={onSubmit}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '選擇日期' }))
    fireEvent.click(screen.getByRole('button', { name: '上個月' }))
    fireEvent.click(screen.getByRole('button', { name: '2026年11月30日星期一' }))

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    })

    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      transaction_type: 'transfer',
      transaction_date: '2026-11-30T00:00:00+08:00',
      from_account_uid: 'a1',
      to_account_uid: 'a2',
    })
  })

  it('S140-08 月曆開著時按 Esc 只關月曆，編輯對話框仍開著、日期不變', () => {
    const onOpenChange = vi.fn()
    render(<TransactionFormDialog open onOpenChange={onOpenChange} mode="edit" initialValues={EXPENSE_1204} onSubmit={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: '選擇日期' }))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape', code: 'Escape' })

    expect(screen.queryByRole('grid')).not.toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText('日期')).toHaveValue('2026-12-04')
  })

  it('S140-11 新增交易勾選固定收支，起算日也出現同樣的月曆', () => {
    render(<TransactionFormDialog open onOpenChange={() => {}} onSubmit={vi.fn()} />)

    fireEvent.click(screen.getByLabelText('固定收支'))
    const anchorInput = screen.getByLabelText('起算日')
    fireEvent.click(anchorInput)

    expect(screen.getAllByRole('grid')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '2026年12月15日星期二' }))
    expect(anchorInput).toHaveValue('2026-12-15')
    expect(screen.getByLabelText('日期')).toHaveValue('2026-12-04')
  })

  it('日期清空後按儲存：擋下送出，焦點移到日期欄', async () => {
    const onSubmit = vi.fn()
    render(<TransactionFormDialog open onOpenChange={() => {}} mode="edit" initialValues={EXPENSE_1204} onSubmit={onSubmit} />)

    fireEvent.change(screen.getByLabelText('日期'), { target: { value: '' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    })

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByLabelText('日期')).toHaveFocus()
  })
})
