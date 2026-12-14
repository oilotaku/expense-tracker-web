'use client'

import { useState, type ReactNode } from 'react'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { CurvedCard } from '@/components/common/CurvedCard'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/StateBlocks'
import { useDeleteDcaRuleMutation, useListDcaRulesQuery, useUpdateDcaRuleMutation, type DcaRuleResponse } from '@/lib/api/dcaRulesApi'
import { useToast } from '@/hooks/useToast'
import { formatAmount } from '@/utils/format'
import { formatDcaDays } from '@/utils/dcaDays'

interface DcaRuleListProps {
  onCreate: () => void
  onEdit: (rule: DcaRuleResponse) => void
}

// FE-029：錯誤處理用型別收窄取後端的 detail，取不到才用後備文字
function errorDetail(error: unknown, fallback: string): string {
  if (error !== null && typeof error === 'object' && 'data' in error) {
    const data = error.data
    if (data !== null && typeof data === 'object' && 'detail' in data && typeof data.detail === 'string') {
      return data.detail
    }
  }
  return fallback
}

function displayDate(value: string): string {
  const [year = '', month = '', day = ''] = value.split('-')
  return `${year}/${Number(month)}/${Number(day)}`
}

export function DcaRuleList({ onCreate, onEdit }: DcaRuleListProps): ReactNode {
  const toast = useToast()
  const { data, isLoading, error, refetch } = useListDcaRulesQuery()
  const [updateRule, { isLoading: isUpdating }] = useUpdateDcaRuleMutation()
  const [deleteRule, { isLoading: isDeleting }] = useDeleteDcaRuleMutation()
  const [pendingDelete, setPendingDelete] = useState<DcaRuleResponse | null>(null)
  const items = data?.items ?? []

  async function toggleRule(rule: DcaRuleResponse): Promise<void> {
    const action = rule.is_active ? '暫停' : '恢復'
    try {
      await updateRule({ recurring_rule_uid: rule.recurring_rule_uid, is_active: !rule.is_active }).unwrap()
      toast.success(`已${action}定期定額 ${rule.asset_name}`)
    } catch (error) {
      toast.error(errorDetail(error, `${action}定期定額 ${rule.asset_name} 失敗，請再試一次`))
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!pendingDelete) return
    try {
      await deleteRule(pendingDelete.recurring_rule_uid).unwrap()
      toast.success(`已刪除定期定額 ${pendingDelete.asset_name}`)
      setPendingDelete(null)
    } catch (error) {
      // 失敗時對話框留著，使用者可以再試或取消
      toast.error(errorDetail(error, `刪除定期定額 ${pendingDelete.asset_name} 失敗，請再試一次`))
    }
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-text-primary">定期定額</h2>
        <button
          type="button"
          onClick={onCreate}
          className="min-h-11 rounded-md bg-primary-600 px-4 font-medium text-text-inverse hover:bg-primary-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
        >
          新增定期定額
        </button>
      </div>
      {isLoading && <LoadingState />}
      {error && <ErrorState message="定期定額載入失敗" onRetry={() => { void refetch() }} />}
      {!isLoading && !error && items.length === 0 && <EmptyState title="還沒有定期定額" />}
      {!isLoading && !error && items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {items.map((rule) => (
            <li key={rule.recurring_rule_uid}>
              <CurvedCard>
                <div className="flex flex-col gap-2">
                  <p className="font-medium text-text-primary">
                    定期定額 {rule.asset_name}｜每月 {formatDcaDays(rule.days_of_month)} 日｜每次 {formatAmount(rule.amount)}
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-text-secondary">
                      {rule.is_active && rule.next_due_date ? `下一個扣款日 ${displayDate(rule.next_due_date)}` : !rule.is_active ? '已暫停' : ''}
                    </p>
                    <div className="flex items-center gap-2">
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
        confirming={isDeleting}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  )
}
