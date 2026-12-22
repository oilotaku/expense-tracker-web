'use client'

import type { ReactNode } from 'react'
import { useRovingRadio } from '@/hooks/useRovingRadio'

const TRANSACTION_TYPES = ['expense', 'income', 'transfer'] as const
type TransactionTypeOption = (typeof TRANSACTION_TYPES)[number]

const LABEL: Record<TransactionTypeOption, string> = { expense: '支出', income: '收入', transfer: '轉帳' }
const SELECTED_CLASS: Record<TransactionTypeOption, string> = {
  expense: 'border-expense-500 bg-expense-100 text-expense-700',
  income: 'border-income-500 bg-income-100 text-income-700',
  transfer: 'border-primary-500 bg-primary-100 text-primary-700',
}

interface TransactionTypeRadioProps {
  value: string
  onChange: (value: string) => void
}

/**
 * 記帳表單的「收支類型」單選（支出／收入／轉帳）。整組只佔一個 Tab 停駐點，方向鍵切換、Enter 儲存
 * （`useRovingRadio`，v1.7.0）；自 `TransactionFormDialog.tsx` 抽出，外觀與點擊行為不變。
 */
export function TransactionTypeRadio({ value, onChange }: TransactionTypeRadioProps): ReactNode {
  const roving = useRovingRadio({ values: TRANSACTION_TYPES, selected: value, onSelect: onChange })
  return (
    <div role="radiogroup" aria-label="收支類型" className="grid grid-cols-3 gap-2" onKeyDown={roving.onKeyDown}>
      {TRANSACTION_TYPES.map((type) => (
        <button
          key={type}
          type="button"
          role="radio"
          aria-checked={value === type}
          onClick={() => onChange(type)}
          className={`min-h-[44px] rounded-md border px-3 text-sm font-medium transition-colors ${
            value === type ? SELECTED_CLASS[type] : 'border-border text-text-secondary'
          }`}
          {...roving.itemProps(type)}
        >
          {LABEL[type]}
        </button>
      ))}
    </div>
  )
}
