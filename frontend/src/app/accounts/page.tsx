'use client'

import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react'
import type { SerializedError } from '@reduxjs/toolkit'
import { AuthGuard } from '@/components/AuthGuard'
import { AppShell } from '@/components/common/AppShell'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/StateBlocks'
import { Dialog } from '@/components/common/Dialog'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { CHART_SWATCH_COLORS, ColorSwatchPicker } from '@/components/common/ColorSwatchPicker'
import { IconPicker } from '@/components/common/IconPicker'
import { AccountCard } from '@/components/accounts/AccountCard'
import { AccountReorderList } from '@/components/accounts/AccountReorderList'
import {
  SUPPORTED_CURRENCIES,
  useCreateAccountMutation,
  useDeleteAccountMutation,
  useListAccountsQuery,
  useReorderAccountsMutation,
  useUpdateAccountMutation,
  type AccountResponse,
  type SupportedCurrency,
} from '@/lib/api/accountsApi'

// 同 CategoriesPage / BudgetsPage（FE-029）：錯誤處理必用型別收窄，禁 `error as any`。本 task
// affected_files 未含共用 utils 檔，依既有慣例在頁面內各自實作（→ categories/page.tsx 同註解）。
function getErrorMessage(error: FetchBaseQueryError | SerializedError | undefined): string {
  if (!error) return ''
  if ('status' in error) {
    const data = error.data
    if (
      data !== null &&
      typeof data === 'object' &&
      'detail' in data &&
      typeof data.detail === 'string'
    ) {
      return data.detail
    }
    return '發生錯誤，請稍後再試'
  }
  return error.message ?? '發生錯誤，請稍後再試'
}

// unwrap() 的 rejection 型別是 unknown；只有長得像 FetchBaseQueryError（有 status）才交給
// getErrorMessage 取後端 detail，其餘一律當 SerializedError 給通用訊息（FE-029 型別收窄）。
function toQueryError(value: unknown): FetchBaseQueryError | SerializedError {
  if (value !== null && typeof value === 'object' && 'status' in value) {
    return value as FetchBaseQueryError
  }
  return {}
}

// 對齊後端 Account model 的 icon server_default（backend/app/models/account.py）
const DEFAULT_ICON = 'other'

// design-spec §9.6：新增帳戶時若未手動選色，前端預帶下一個尚未被目前帳戶清單使用的色票，
// 避免同一使用者的帳戶卡片撞色（非強制規則，使用者仍可自行改選）；全部色票皆已使用時回落第一個。
function pickUnusedColor(existingColors: readonly string[]): string {
  const used = new Set(existingColors.map((color) => color.toLowerCase()))
  return CHART_SWATCH_COLORS.find((color) => !used.has(color.toLowerCase())) ?? CHART_SWATCH_COLORS[0] ?? '#8B6ED6'
}

interface AccountCreateDialogProps {
  open: boolean
  defaultColor: string
  onOpenChange: (open: boolean) => void
}

/**
 * design-spec §9.6（`→ A8`，欄位設計見 §12.4）：新增帳戶表單，走共用 `<Dialog>`（`→ FE-048`）。
 * 名稱 + 起始餘額（後端 `AccountCreateRequest.balance` 必填，非 optional）+ 色票選擇器 +
 * 圖示選擇器；色票預設值由父層 `pickUnusedColor` 算出，於每次開啟時重置整個表單狀態。
 */
function AccountCreateDialog({ open, defaultColor, onOpenChange }: AccountCreateDialogProps): ReactNode {
  const [name, setName] = useState('')
  const [balance, setBalance] = useState('0')
  const [color, setColor] = useState(defaultColor)
  const [icon, setIcon] = useState(DEFAULT_ICON)
  const [currency, setCurrency] = useState<SupportedCurrency>('TWD')
  const [createAccount, { isLoading, error }] = useCreateAccountMutation()

  // 依 React 文件建議的「render 期間依 prop 變化調整 state」寫法（非 useEffect，
  // → ColorSwatchPicker.tsx 同寫法）：每次對話框從關到開，用當下算出的 defaultColor 重置表單。
  const [syncedOpen, setSyncedOpen] = useState(open)
  if (open !== syncedOpen) {
    setSyncedOpen(open)
    if (open) {
      setName('')
      setBalance('0')
      setColor(defaultColor)
      setIcon(DEFAULT_ICON)
      setCurrency('TWD')
    }
  }

  const trimmedName = name.trim()
  const canSubmit = trimmedName.length > 0

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!canSubmit) return
    try {
      await createAccount({ name: trimmedName, balance, color, icon, currency }).unwrap()
      onOpenChange(false)
    } catch {
      // 錯誤已透過 createAccount() 的 error 狀態顯示，這裡只需擋掉 unwrap() 的 rejection
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="新增帳戶">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-text-secondary">名稱</span>
          <input
            type="text"
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="min-h-11 rounded-md border border-border bg-surface px-3 text-text-primary"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-text-secondary">起始餘額</span>
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            required
            value={balance}
            onChange={(event) => setBalance(event.target.value)}
            className="min-h-11 rounded-md border border-border bg-surface px-3 text-text-primary"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-text-secondary">幣別（建立後不可變更）</span>
          <select
            value={currency}
            onChange={(event) => setCurrency(event.target.value as SupportedCurrency)}
            className="min-h-11 rounded-md border border-border bg-surface px-3 text-text-primary"
          >
            {SUPPORTED_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-col gap-2">
          <span className="text-sm text-text-secondary">顏色</span>
          <ColorSwatchPicker value={color} onChange={setColor} />
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-sm text-text-secondary">圖示</span>
          <IconPicker value={icon} onChange={setIcon} />
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger-700">
            {getErrorMessage(error)}
          </p>
        )}
        <button
          type="submit"
          disabled={isLoading || !canSubmit}
          className="min-h-11 rounded-md bg-primary-600 px-4 font-medium text-text-inverse transition-colors hover:bg-primary-700 disabled:pointer-events-none disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
        >
          {isLoading ? '新增中…' : '建立帳戶'}
        </button>
      </form>
    </Dialog>
  )
}

export default function AccountsPage(): ReactNode {
  const { data, isLoading, error, refetch } = useListAccountsQuery()
  const accounts = useMemo(() => data?.items ?? [], [data])
  // design-spec §1 [A4]：現金/銀行帳戶通用，系統至少保留 1 個帳戶；只剩最後一個時刪除保護生效。
  const isOnlyAccount = accounts.length <= 1
  const defaultColor = useMemo(() => pickUnusedColor(accounts.map((account) => account.color)), [accounts])

  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<AccountResponse | null>(null)
  // updateAccount 是所有帳戶共用同一個 mutation trigger，其 isLoading 反映的是「最後一次呼叫」
  // 而非「哪一張卡片」；改名/改色/改圖示是即時回饋（→ 使用者回報「操作回饋要更即時」），需要
  // 精準對到「正在儲存的是哪一張卡片」，故另外自行追蹤 accountUid，不能直接用 mutation 自帶的
  // isLoading（那樣會讓所有卡片同時顯示成儲存中）。
  const [savingAccountUid, setSavingAccountUid] = useState<string | null>(null)

  const [updateAccount] = useUpdateAccountMutation()
  const [deleteAccount, { isLoading: isDeleting }] = useDeleteAccountMutation()

  // v1.6.0 排序模式（ADR-0011）：模式中停用新增／編輯／刪除（盲點 5），避免帳戶組成在排序途中改變。
  const [isReordering, setIsReordering] = useState(false)
  const [reorderError, setReorderError] = useState('')
  const [reorderAccounts, { isLoading: isSavingOrder }] = useReorderAccountsMutation()

  function startReorder(): void {
    setReorderError('')
    setIsReordering(true)
  }

  async function handleSaveOrder(accountUids: string[]): Promise<void> {
    try {
      // 成功時 accountsApi 以回應寫回 listAccounts 快取，卡片直接照新順序顯示
      await reorderAccounts({ account_uids: accountUids }).unwrap()
    } catch (saveError) {
      // S160-13：離開排序模式＝回到 API 原順序，並顯示錯誤（422 用後端訊息）
      setReorderError(getErrorMessage(toQueryError(saveError)))
    }
    setIsReordering(false)
  }

  async function commitAccountUpdate(
    accountUid: string,
    patch: { name?: string; balance?: string; color?: string; icon?: string },
  ): Promise<void> {
    setSavingAccountUid(accountUid)
    try {
      await updateAccount({ accountUid, ...patch }).unwrap()
    } catch {
      // 失敗時卡片維持既有顯示值（樂觀更新非本次範圍），錯誤不額外攔截
    } finally {
      setSavingAccountUid((current) => (current === accountUid ? null : current))
    }
  }

  function handleNameChange(accountUid: string, name: string): void {
    void commitAccountUpdate(accountUid, { name })
  }

  function handleBalanceChange(accountUid: string, balance: string): void {
    void commitAccountUpdate(accountUid, { balance })
  }

  function handleColorChange(accountUid: string, color: string): void {
    void commitAccountUpdate(accountUid, { color })
  }

  function handleIconChange(accountUid: string, icon: string): void {
    void commitAccountUpdate(accountUid, { icon })
  }

  async function handleConfirmDelete(): Promise<void> {
    if (pendingDelete === null) return
    try {
      await deleteAccount(pendingDelete.account_uid).unwrap()
    } catch {
      // 刪除失敗（如後端有其他保護邏輯）維持既有清單顯示，錯誤不額外攔截
    }
    setPendingDelete(null)
  }

  return (
    <AuthGuard>
      <AppShell>
        <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-6 bg-bg p-6">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold text-text-primary md:text-3xl">帳戶管理</h1>
            {!isReordering && (
              <button
                type="button"
                onClick={() => setIsCreateOpen(true)}
                className="hidden min-h-11 items-center rounded-md bg-primary-600 px-4 font-medium text-text-inverse transition-colors hover:bg-primary-700 md:inline-flex md:min-h-8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
              >
                ＋ 新增帳戶
              </button>
            )}
          </div>

          {isLoading && <LoadingState />}
          {error && (
            <ErrorState
              message={getErrorMessage(error)}
              onRetry={() => {
                void refetch()
              }}
            />
          )}
          {!isLoading && !error && accounts.length === 0 && (
            <EmptyState title="尚未建立任何帳戶" description="先新增一個帳戶（例如：現金、常用的銀行），才能記帳" />
          )}
          {reorderError && (
            <p role="alert" className="text-sm text-danger-700">
              {reorderError}
            </p>
          )}
          {!isLoading && !error && isReordering && (
            <AccountReorderList
              accounts={accounts}
              isSaving={isSavingOrder}
              onSave={(accountUids) => {
                void handleSaveOrder(accountUids)
              }}
              onCancel={() => setIsReordering(false)}
            />
          )}
          {!isLoading && !error && !isReordering && accounts.length > 1 && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={startReorder}
                className="min-h-11 rounded-md border border-border px-4 font-medium text-text-primary transition-colors hover:bg-surface-sunken md:min-h-8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
              >
                調整順序
              </button>
            </div>
          )}
          {!isLoading && !error && !isReordering && accounts.length > 0 && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {accounts.map((account) => (
                <AccountCard
                  key={account.account_uid}
                  account={account}
                  isOnlyAccount={isOnlyAccount}
                  isSaving={savingAccountUid === account.account_uid}
                  onNameChange={handleNameChange}
                  onBalanceChange={handleBalanceChange}
                  onColorChange={handleColorChange}
                  onIconChange={handleIconChange}
                  onRequestDelete={setPendingDelete}
                />
              ))}
            </div>
          )}

          {/* design-spec §9.6：行動端底部常駐「＋新增帳戶」全寬按鈕，跟隨頁面內容捲動
              （非 fixed，→ FE-057 主版型禁 fixed，overlay 由 <Dialog> 本身負責定位） */}
          {!isReordering && (
            <button
              type="button"
              onClick={() => setIsCreateOpen(true)}
              className="min-h-11 w-full rounded-md bg-primary-600 px-4 font-medium text-text-inverse transition-colors hover:bg-primary-700 md:hidden focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
            >
              ＋ 新增帳戶
            </button>
          )}

          <AccountCreateDialog open={isCreateOpen} defaultColor={defaultColor} onOpenChange={setIsCreateOpen} />

          <ConfirmDialog
            open={pendingDelete !== null}
            title={`刪除「${pendingDelete?.name ?? ''}」？`}
            description="此帳戶若有交易紀錄，需先轉移或保留歷史紀錄後再刪除，實際轉移邏輯由後端規則決定"
            confirmLabel={isDeleting ? '刪除中…' : '刪除'}
            destructive
            onConfirm={handleConfirmDelete}
            onCancel={() => setPendingDelete(null)}
          />
        </main>
      </AppShell>
    </AuthGuard>
  )
}
