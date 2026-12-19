'use client'

import { useState, type ReactNode } from 'react'
import { Reorder, useDragControls } from 'motion/react'
import { EntityIcon } from '@/components/common/EntityIcon'
import type { AccountResponse } from '@/lib/api/accountsApi'

export interface AccountReorderListProps {
  /** 進入排序模式當下的帳戶順序（= API 順序）；本元件只在內部暫存調整後的順序，按「儲存」才交給父層。 */
  accounts: AccountResponse[]
  /** 父層送出 `PUT /accounts/order` 中：停用「儲存」與移動，避免重複送出。 */
  isSaving: boolean
  onSave: (accountUids: string[]) => void
  onCancel: () => void
}

const ICON_BUTTON =
  'flex h-11 w-11 items-center justify-center rounded-md text-text-secondary hover:text-text-primary disabled:pointer-events-none disabled:opacity-30 md:h-8 md:w-8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600'

interface ReorderRowProps {
  account: AccountResponse
  index: number
  total: number
  disabled: boolean
  onMove: (index: number, delta: -1 | 1) => void
}

function ReorderRow({ account, index, total, disabled, onMove }: ReorderRowProps): ReactNode {
  // 只有把手能開始拖移（dragListener=false），列上的上移／下移按鈕在觸控時才不會被誤判成拖移。
  const dragControls = useDragControls()
  return (
    <Reorder.Item
      value={account}
      dragListener={false}
      dragControls={dragControls}
      className="flex items-center gap-3 rounded-md border border-border bg-surface px-3 py-2"
    >
      <span
        aria-hidden="true"
        onPointerDown={(event) => {
          if (!disabled) dragControls.start(event)
        }}
        className="flex h-11 w-8 shrink-0 cursor-grab touch-none select-none items-center justify-center text-text-muted active:cursor-grabbing md:h-8"
      >
        ⠿
      </span>
      <EntityIcon icon={account.icon} color={account.color} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span data-testid="reorder-name" className="break-words text-base font-medium text-text-primary">
          {account.name}
        </span>
        <span className="text-sm text-text-secondary">{account.currency}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          aria-label={`上移 ${account.name}`}
          disabled={disabled || index === 0}
          onClick={() => onMove(index, -1)}
          className={ICON_BUTTON}
        >
          <span aria-hidden="true">↑</span>
        </button>
        <button
          type="button"
          aria-label={`下移 ${account.name}`}
          disabled={disabled || index === total - 1}
          onClick={() => onMove(index, 1)}
          className={ICON_BUTTON}
        >
          <span aria-hidden="true">↓</span>
        </button>
      </div>
    </Reorder.Item>
  )
}

/**
 * 帳戶排序模式（v1.6.0，ADR-0011）：單欄清單，把手拖移（motion `Reorder`，觸控可拖）＋
 * 上移／下移按鈕（鍵盤與讀屏替代，WCAG 2.5.7），移動後以 aria-live 宣告新位置。
 * 只管暫存順序，送出與錯誤處理由父層（`app/accounts/page.tsx`）負責。
 */
export function AccountReorderList({ accounts, isSaving, onSave, onCancel }: AccountReorderListProps): ReactNode {
  const [order, setOrder] = useState(accounts)
  const [announcement, setAnnouncement] = useState('')

  function move(index: number, delta: -1 | 1): void {
    const target = index + delta
    const moved = order[index]
    if (moved === undefined || target < 0 || target >= order.length) return
    const next = [...order]
    next.splice(index, 1)
    next.splice(target, 0, moved)
    setOrder(next)
    setAnnouncement(`${moved.name}，第 ${target + 1} 個，共 ${next.length} 個`)
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text-secondary">拖移把手或使用上移／下移調整順序，完成後按「儲存」。</p>
      <Reorder.Group axis="y" values={order} onReorder={setOrder} className="flex flex-col gap-2">
        {order.map((account, index) => (
          <ReorderRow
            key={account.account_uid}
            account={account}
            index={index}
            total={order.length}
            disabled={isSaving}
            onMove={move}
          />
        ))}
      </Reorder.Group>
      <p data-testid="reorder-announcement" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={isSaving}
          className="min-h-11 rounded-md border border-border px-4 font-medium text-text-primary transition-colors hover:bg-surface-sunken disabled:pointer-events-none disabled:opacity-50 md:min-h-8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
        >
          取消
        </button>
        <button
          type="button"
          onClick={() => onSave(order.map((account) => account.account_uid))}
          disabled={isSaving}
          className="min-h-11 rounded-md bg-primary-600 px-4 font-medium text-text-inverse transition-colors hover:bg-primary-700 disabled:pointer-events-none disabled:opacity-50 md:min-h-8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
        >
          {isSaving ? '儲存中…' : '儲存'}
        </button>
      </div>
    </div>
  )
}
