'use client'

import { useState, type ReactNode } from 'react'
import { CurvedCard } from '@/components/common/CurvedCard'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/StateBlocks'
import {
  useDeleteAssetTradeMutation,
  useListAssetTradesQuery,
  type AssetTradeResponse,
} from '@/lib/api/assetTradesApi'
import { formatAmount } from '@/utils/format'

const SIDE_LABEL = { buy: '買入', sell: '賣出' } as const

const ORDER_CONFLICT_HINTS = ['最近一筆', '較新', '後面的買賣']

function deleteErrorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'status' in error && error.status === 409) {
    const data = 'data' in error ? error.data : undefined
    const detail =
      typeof data === 'object' && data !== null && 'detail' in data && typeof data.detail === 'string'
        ? data.detail
        : null
    const base = '請先刪除這檔較新的成交'
    if (detail === null || detail.trim() === '' || detail.includes(base)) return base
    // 只有「先後順序」造成的衝突才提示先刪較新的成交；同代號已有持股、帳戶已刪除等原因照後端原文
    // （iOS `TradeInput.deleteFailureMessage` 同樣保留與順序無關的原因）
    return ORDER_CONFLICT_HINTS.some((hint) => detail.includes(hint)) ? `${base}（${detail}）` : detail
  }
  return '刪除失敗，請稍後再試'
}

/** 成交紀錄（買入與賣出，新到舊）。只有 deletable 的列可刪除，刪除後持股、帳戶、損益區由 tag 失效重新取得。 */
export function TradeHistoryList(): ReactNode {
  const { data, isLoading, error, refetch } = useListAssetTradesQuery()
  const items = data?.items ?? []
  const [pending, setPending] = useState<AssetTradeResponse | null>(null)
  const [deleteTrade, { isLoading: isDeleting }] = useDeleteAssetTradeMutation()
  const [deleteError, setDeleteError] = useState<string | null>(null)

  async function handleConfirm(): Promise<void> {
    if (pending === null || isDeleting) return
    setDeleteError(null)
    try {
      await deleteTrade(pending.asset_trade_uid).unwrap()
    } catch (err) {
      setDeleteError(deleteErrorMessage(err))
    }
    setPending(null)
  }

  return (
    <CurvedCard>
      <section className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold text-text-primary">成交紀錄</h2>
        {isLoading && <LoadingState />}
        {error !== undefined && (
          <ErrorState
            message="成交紀錄載入失敗"
            onRetry={() => {
              void refetch()
            }}
          />
        )}
        {deleteError !== null && (
          <p role="alert" className="text-sm text-danger-700">
            {deleteError}
          </p>
        )}
        {!isLoading && error === undefined && items.length === 0 && (
          <EmptyState title="還沒有成交紀錄" description="用「買入」或「賣出」交易後會出現在這裡" />
        )}
        {items.length > 0 && (
          <ul className="flex flex-col gap-2">
            {items.map((trade) => (
              <li
                key={trade.asset_trade_uid}
                aria-label={`${trade.trade_date} ${trade.asset_name} ${SIDE_LABEL[trade.side]}`}
                className="flex items-center justify-between gap-3 rounded-md border border-border p-3"
              >
                <div className="flex min-w-0 flex-col gap-0.5 text-sm">
                  <span className="text-text-secondary">
                    <span className="tabular-nums">{trade.trade_date}</span> · {SIDE_LABEL[trade.side]}
                  </span>
                  <span className="break-words font-medium text-text-primary">
                    {trade.asset_name}
                    {trade.has_removed_holding && <span className="ml-2 text-xs text-text-secondary">（持股已刪除）</span>}
                  </span>
                  {trade.is_estimated === true && <span className="text-sm text-text-secondary">定期定額（估算）</span>}
                  <span className="tabular-nums text-text-secondary">
                    {trade.input_quantity} {trade.input_unit} · {formatAmount(trade.amount)}
                  </span>
                </div>
                {trade.deletable && (
                  <button
                    type="button"
                    onClick={() => setPending(trade)}
                    aria-label={`刪除 ${trade.trade_date} ${trade.asset_name} ${SIDE_LABEL[trade.side]}`}
                    className="min-h-11 min-w-11 shrink-0 rounded-md px-3 text-sm text-danger-700 hover:text-danger-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 can-hover:min-h-8"
                  >
                    刪除
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <ConfirmDialog
        open={pending !== null}
        title={`刪除 ${pending?.trade_date ?? ''} ${pending?.asset_name ?? ''} 的${pending ? SIDE_LABEL[pending.side] : ''}紀錄？`}
        description="會還原持股、帳戶餘額與對應的交易紀錄，只能刪除該持股最近一筆成交"
        confirmLabel={isDeleting ? '刪除中…' : '刪除'}
        destructive
        confirming={isDeleting}
        onConfirm={handleConfirm}
        onCancel={() => setPending(null)}
      />
    </CurvedCard>
  )
}
