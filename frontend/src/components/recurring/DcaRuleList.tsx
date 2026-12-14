'use client'

import { useState, type ReactNode } from 'react'
import { cva } from 'class-variance-authority'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { CurvedCard } from '@/components/common/CurvedCard'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/StateBlocks'
import { useDeleteDcaRuleMutation, useListDcaRulesQuery, useUpdateDcaRuleMutation, type DcaRuleResponse } from '@/lib/api/dcaRulesApi'
import { formatAmount } from '@/utils/format'
import { formatDcaDays } from '@/utils/dcaDays'

interface DcaRuleListProps {
  onEdit: (rule: DcaRuleResponse) => void
}

const rowClass = cva('flex flex-col gap-2', {
  variants: { active: { true: '', false: 'opacity-60' } },
})

function displayDate(value: string): string {
  const [year = '', month = '', day = ''] = value.split('-')
  return `${year}/${Number(month)}/${Number(day)}`
}

export function DcaRuleList({ onEdit }: DcaRuleListProps): ReactNode {
  const { data, isLoading, error, refetch } = useListDcaRulesQuery()
  const [updateRule, { isLoading: isUpdating }] = useUpdateDcaRuleMutation()
  const [deleteRule, { isLoading: isDeleting }] = useDeleteDcaRuleMutation()
  const [pendingDelete, setPendingDelete] = useState<DcaRuleResponse | null>(null)
  const items = data?.items ?? []

  async function toggleRule(rule: DcaRuleResponse): Promise<void> {
    try {
      await updateRule({ recurring_rule_uid: rule.recurring_rule_uid, is_active: !rule.is_active }).unwrap()
    } catch {
      // 清單 query 會保留目前資料；失敗由下一次重新整理顯示。
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!pendingDelete) return
    try {
      await deleteRule(pendingDelete.recurring_rule_uid).unwrap()
    } catch {
      // 清單 query 會保留目前資料；失敗由下一次重新整理顯示。
    }
    setPendingDelete(null)
  }

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold text-text-primary">定期定額</h2>
      {isLoading && <LoadingState />}
      {error && <ErrorState message="定期定額載入失敗" onRetry={() => { void refetch() }} />}
      {!isLoading && !error && items.length === 0 && <EmptyState title="還沒有定期定額" />}
      {!isLoading && !error && items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {items.map((rule) => (
            <li key={rule.recurring_rule_uid}>
              <CurvedCard>
                <div className={rowClass({ active: rule.is_active })}>
                  <p className="font-medium text-text-primary">
                    定期定額 {rule.asset_name}｜每月 {formatDcaDays(rule.days_of_month)} 日｜每次 {formatAmount(rule.amount)}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-text-secondary">
                      {rule.is_active && rule.next_due_date ? `下一個扣款日 ${displayDate(rule.next_due_date)}` : !rule.is_active ? '已暫停' : ''}
                    </p>
                    <div className="flex items-center gap-1">
                      <button type="button" disabled={isUpdating} onClick={() => { void toggleRule(rule) }} aria-label={`${rule.is_active ? '暫停' : '恢復'}定期定額 ${rule.asset_name}`} className="min-h-11 rounded-md px-3 text-text-secondary hover:text-text-primary disabled:opacity-50">
                        {rule.is_active ? '暫停' : '恢復'}
                      </button>
                      <button type="button" onClick={() => onEdit(rule)} aria-label={`編輯定期定額 ${rule.asset_name}`} className="min-h-11 rounded-md px-3 text-text-secondary hover:text-text-primary">編輯</button>
                      <button type="button" onClick={() => setPendingDelete(rule)} aria-label={`刪除定期定額 ${rule.asset_name}`} className="min-h-11 rounded-md px-3 text-danger-700 hover:text-danger-500">刪除</button>
                    </div>
                  </div>
                </div>
              </CurvedCard>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={pendingDelete !== null}
        title={`刪除定期定額 ${pendingDelete?.asset_name ?? ''}？`}
        description="刪除後不會再依此規則產生買入"
        confirmLabel={isDeleting ? '刪除中…' : '刪除'}
        destructive
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  )
}
