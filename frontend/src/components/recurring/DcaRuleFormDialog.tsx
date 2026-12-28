'use client'

import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react'
import type { SerializedError } from '@reduxjs/toolkit'
import { Dialog } from '@/components/common/Dialog'
import { DateField } from '@/components/common/DateField'
import { useCreateDcaRuleMutation, useUpdateDcaRuleMutation, type DcaRuleResponse } from '@/lib/api/dcaRulesApi'
import { useListAccountOptionsQuery } from '@/lib/api/transactionsApi'
import { todayYmd } from '@/utils/calendar'
import { parseDcaDays, formatDcaDays } from '@/utils/dcaDays'

interface DcaRuleFormDialogProps {
  open: boolean
  onClose: () => void
  rule?: DcaRuleResponse | null
}

interface DcaRuleFormProps {
  onClose: () => void
  rule?: DcaRuleResponse | null
}

function getErrorMessage(error: FetchBaseQueryError | SerializedError | undefined): string {
  if (!error) return ''
  if ('status' in error) {
    const data = error.data
    if (data !== null && typeof data === 'object' && 'detail' in data && typeof data.detail === 'string') return data.detail
    return '發生錯誤，請稍後再試'
  }
  return error.message ?? '發生錯誤，請稍後再試'
}

const FIELD_CLASS = 'min-h-11 rounded-md border border-border bg-surface px-3 text-text-primary'

export function DcaRuleFormDialog({ open, onClose, rule = null }: DcaRuleFormDialogProps): ReactNode {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next) onClose() }}
      title={rule ? `編輯定期定額 ${rule.asset_name}` : '新增定期定額'}
      description="設定台股定期定額扣款規則"
    >
      <DcaRuleForm key={rule?.recurring_rule_uid ?? 'new'} rule={rule} onClose={onClose} />
    </Dialog>
  )
}

function DcaRuleForm({ onClose, rule }: DcaRuleFormProps): ReactNode {
  const id = useId()
  const { data: accounts } = useListAccountOptionsQuery()
  const [createRule, createState] = useCreateDcaRuleMutation()
  const [updateRule, updateState] = useUpdateDcaRuleMutation()
  const [assetName, setAssetName] = useState(rule?.asset_name ?? '')
  const [accountUid, setAccountUid] = useState(rule?.account_uid ?? '')
  const [amount, setAmount] = useState(rule?.amount ?? '')
  const [daysText, setDaysText] = useState(rule ? formatDcaDays(rule.days_of_month) : '')
  const [fee, setFee] = useState(rule?.fee ?? '1')
  const [anchorDate, setAnchorDate] = useState(rule?.anchor_date ?? todayYmd())
  const [daysError, setDaysError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const isLoading = createState.isLoading || updateState.isLoading
  const error = rule ? updateState.error : createState.error
  const errorMessage = formError ?? getErrorMessage(error)
  const daysHelpId = `${id}-days-help`
  const daysErrorId = `${id}-days-error`
  // 送出被擋下時把焦點移到第一個有問題的欄位（錯誤訊息另以 role="alert" 念出）
  const assetRef = useRef<HTMLInputElement>(null)
  const accountRef = useRef<HTMLSelectElement>(null)
  const amountRef = useRef<HTMLInputElement>(null)
  const daysRef = useRef<HTMLInputElement>(null)
  const feeRef = useRef<HTMLInputElement>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const parsed = parseDcaDays(daysText)
    if (parsed.error || parsed.days === null) {
      setDaysError(parsed.error ?? '請輸入有效的扣款日')
      daysRef.current?.focus()
      return
    }
    setDaysError(null)
    const amountValue = Number(amount)
    const feeValue = Number(fee)
    if (assetName.trim() === '' || accountUid === '' || !Number.isFinite(amountValue) || amountValue <= 0) {
      setFormError('請填寫標的、扣款帳戶與每次預算（預算要大於 0）')
      if (assetName.trim() === '') assetRef.current?.focus()
      else if (accountUid === '') accountRef.current?.focus()
      else amountRef.current?.focus()
      return
    }
    if (fee.trim() === '' || !Number.isFinite(feeValue) || feeValue < 0) {
      setFormError('手續費要填 0 以上的數字')
      feeRef.current?.focus()
      return
    }
    setFormError(null)
    try {
      if (rule) {
        await updateRule({
          recurring_rule_uid: rule.recurring_rule_uid,
          account_uid: accountUid,
          asset_name: assetName.trim(),
          amount,
          days_of_month: parsed.days,
          fee,
          anchor_date: anchorDate,
        }).unwrap()
      } else {
        await createRule({ account_uid: accountUid, asset_name: assetName.trim(), amount, days_of_month: parsed.days, fee, anchor_date: anchorDate }).unwrap()
      }
      onClose()
    } catch {
      // 錯誤透過 RTK Query 狀態顯示。
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
      <label htmlFor={`${id}-asset`} className="flex flex-col gap-1 text-sm text-text-secondary">
        標的（台股代號）
        <input ref={assetRef} id={`${id}-asset`} name="asset_name" type="text" autoComplete="off" spellCheck={false} required value={assetName} onChange={(event) => setAssetName(event.target.value)} className={FIELD_CLASS} />
      </label>
      <label htmlFor={`${id}-account`} className="flex flex-col gap-1 text-sm text-text-secondary">
        扣款帳戶
        <select ref={accountRef} id={`${id}-account`} name="account_uid" required value={accountUid} onChange={(event) => setAccountUid(event.target.value)} className={FIELD_CLASS}>
          <option value="">請選擇帳戶</option>
          {(accounts ?? []).filter((account) => account.currency === 'TWD').map((account) => (
            <option key={account.account_uid} value={account.account_uid}>{account.name}</option>
          ))}
        </select>
      </label>
      <label htmlFor={`${id}-amount`} className="flex flex-col gap-1 text-sm text-text-secondary">
        每次預算
        <input ref={amountRef} id={`${id}-amount`} name="amount" type="text" inputMode="decimal" autoComplete="off" required value={amount} onChange={(event) => setAmount(event.target.value)} className={FIELD_CLASS} />
      </label>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-days`} className="text-sm text-text-secondary">扣款日</label>
        <input
          ref={daysRef}
          id={`${id}-days`}
          name="days_of_month"
          type="text"
          autoComplete="off"
          spellCheck={false}
          required
          value={daysText}
          onChange={(event) => setDaysText(event.target.value)}
          aria-invalid={daysError ? true : undefined}
          aria-describedby={`${daysHelpId}${daysError ? ` ${daysErrorId}` : ''}`}
          className={FIELD_CLASS}
        />
        <p id={daysHelpId} className="text-sm text-text-secondary">每月幾日扣款，用逗號分隔，例如 5, 15, 25（只能填 1 到 28）</p>
        {daysError && <p id={daysErrorId} role="alert" className="text-sm text-danger-700">{daysError}</p>}
      </div>
      <label htmlFor={`${id}-fee`} className="flex flex-col gap-1 text-sm text-text-secondary">
        手續費
        <input ref={feeRef} id={`${id}-fee`} name="fee" type="text" inputMode="decimal" autoComplete="off" required value={fee} onChange={(event) => setFee(event.target.value)} className={FIELD_CLASS} />
      </label>
      <DateField label="起算日" value={anchorDate} onChange={setAnchorDate} />
      <p className="rounded-md bg-surface-sunken p-3 text-sm text-text-secondary">股數與金額是用當日成交均價（查不到時用收盤價）估算的，和券商實際成交會差一點。</p>
      {errorMessage && <p role="alert" className="text-sm text-danger-700">{errorMessage}</p>}
      <button type="submit" disabled={isLoading} className="min-h-11 rounded-md bg-primary-600 px-4 font-medium text-text-inverse hover:bg-primary-700 disabled:pointer-events-none disabled:opacity-50">
        {isLoading ? '送出中…' : rule ? '儲存' : '新增定期定額'}
      </button>
    </form>
  )
}
