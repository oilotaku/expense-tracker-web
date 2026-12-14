'use client'

import { useMemo, useState, type ChangeEvent, type ReactNode } from 'react'
import Link from 'next/link'
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react'
import type { SerializedError } from '@reduxjs/toolkit'
import { baseApi } from '@/lib/api/baseApi'
import { unwrapData, type ApiResponse } from '@/lib/api/types'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/common/StateBlocks'
import { CurvedCard } from '@/components/common/CurvedCard'
import { Dialog } from '@/components/common/Dialog'
import { EntityIcon } from '@/components/common/EntityIcon'
import {
  TransactionFormDialog,
  type TransactionFormInitialValues,
  type TransactionFormValues,
} from '@/components/transactions/TransactionFormDialog'
import {
  useDeleteTransferMutation,
  useListAccountOptionsQuery,
  useListCategoryOptionsQuery,
  useListTransactionsQuery,
  useUpdateTransferMutation,
  type AccountOption,
  type CategoryOption,
  type NonTransferType,
  type TransactionListFilter,
  type TransactionResponse,
  type ListedTransactionType,
  type TransactionTradeSummary,
} from '@/lib/api/transactionsApi'
import { formatMoney, transactionAmountSign } from '@/utils/format'
import { formatDate } from '@/utils/datetime'

// 顯示時區固定 Asia/Taipei、全年 +08:00 無 DST（→ CORE-041）；期間篩選的 <input type="date">
// 只給純日期（無 offset），送出前轉成該日的起 / 迄時刻 ISO 字串（同
// TransactionFormDialog.tsx 的 dateInputToApiDatetime 為同一轉換邏輯的區間特化版本）。
const API_TZ_OFFSET = '+08:00'

function dateFromStartOfDayIso(date: string): string {
  return `${date}T00:00:00${API_TZ_OFFSET}`
}

function dateToEndOfDayIso(date: string): string {
  return `${date}T23:59:59${API_TZ_OFFSET}`
}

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

// `frontend/src/lib/api/transactionsApi.ts` 不在本 task（task-017）的 affected_files 內。後端
// PATCH/DELETE /transactions/{uid} 已存在（backend/app/api/v1/transactions.py），但前端該檔尚未
// 補上對應 mutation，且新增該 export 需要修改 transactionsApi.ts，超出本 task 授權範圍。這裡改用
// `baseApi.injectEndpoints` 就地掛在同一個 'api' reducer 上（FE-021「全專案唯一 createApi」的
// 精神仍成立：同一個 baseApi 實例），沿用 transactionsApi.ts 已註冊的 'Transaction' tag 做
// invalidate（→ accountsApi.ts 沿用同一機制的既有慣例）。不新增檔案、不修改 transactionsApi.ts。
export interface TransactionUpdateRequest {
  transactionUid: string
  account_uid: string
  category_uid: string
  transaction_date: string
  description: string
  amount: string
  transaction_type: NonTransferType
  payment_method: string
}

const transactionMutationsApi = baseApi
  .enhanceEndpoints({ addTagTypes: ['Transaction', 'Account', 'DashboardSummary'] })
  .injectEndpoints({
    endpoints: (build) => ({
      updateTransaction: build.mutation<TransactionResponse, TransactionUpdateRequest>({
        query: ({ transactionUid, ...body }) => ({
          url: `transactions/${transactionUid}`,
          method: 'PATCH',
          // tags 刻意不送出：後端 TransactionUpdateRequest.tags 為 None 時「標籤維持不變」，
          // 本頁編輯表單（TransactionFormDialog）沒有標籤欄位，送空陣列會誤清空既有標籤。
          body,
        }),
        transformResponse: (res: ApiResponse<TransactionResponse>) => unwrapData(res),
        invalidatesTags: (_result, _error, { transactionUid }) => [
          { type: 'Transaction' as const, id: transactionUid },
          { type: 'Transaction' as const, id: 'LIST' },
          { type: 'Account' as const, id: 'LIST' },
          { type: 'DashboardSummary' as const, id: 'SUMMARY' },
        ],
      }),
      deleteTransaction: build.mutation<void, string>({
        query: (transactionUid) => ({ url: `transactions/${transactionUid}`, method: 'DELETE' }),
        // 刪除成功回應為 ApiResponse[None]（data 恆為 null），與「data 為 null 視為錯誤」的
        // unwrapData 語意衝突（→ accountsApi.ts deleteAccount 同寫法），不經 unwrapData。
        transformResponse: () => undefined,
        invalidatesTags: (_result, _error, transactionUid) => [
          { type: 'Transaction' as const, id: transactionUid },
          { type: 'Transaction' as const, id: 'LIST' },
          { type: 'Account' as const, id: 'LIST' },
          { type: 'DashboardSummary' as const, id: 'SUMMARY' },
        ],
      }),
    }),
    overrideExisting: false,
  })

const { useUpdateTransactionMutation, useDeleteTransactionMutation } = transactionMutationsApi

const TRANSACTION_TYPE_LABEL: Record<ListedTransactionType, string> = {
  expense: '支出',
  income: '收入',
  transfer: '轉帳',
  trade: '買賣',
}

// 數量是 4 位小數字串（"100.0000"、"49.9500"），只去掉小數尾端的 0，不轉浮點數以免精度誤差。
function formatTradeQuantity(quantity: string): string {
  if (!quantity.includes('.')) return quantity
  return quantity.replace(/0+$/, '').replace(/\.$/, '')
}

function tradeSummaryText(trade: TransactionTradeSummary): string {
  const sideLabel = trade.side === 'buy' ? '買入' : '賣出'
  return `${sideLabel} ${trade.asset_name} ${formatTradeQuantity(trade.input_quantity)} ${trade.input_unit}`
}

// 買入 -、賣出 +（與一般支出/收入帶號一致）。
function tradeAmountSign(trade: TransactionTradeSummary): string {
  return trade.side === 'buy' ? '-' : '+'
}


// 轉帳兩列（→ transfer_group_uid）各自只知道「自己的帳戶」+「對方的帳戶」，統一算成
// 「來源 → 目標」方向的顯示字串，不管當前這一列是 OUT 還是 IN（→ TransactionResponse
// transfer_direction/transfer_counterpart_account_uid）。
function transferAccountsLabel(
  transaction: TransactionResponse,
  accountNameByUid: ReadonlyMap<string, string>,
): string {
  const ownName = accountNameByUid.get(transaction.account_uid) ?? '未知帳戶'
  const counterpartName = accountNameByUid.get(transaction.transfer_counterpart_account_uid ?? '') ?? '未知帳戶'
  return transaction.transfer_direction === 'out'
    ? `${ownName} → ${counterpartName}`
    : `${counterpartName} → ${ownName}`
}

// 轉帳沒有分類（category_uid 恆為 null，→ ck_transactions_transfer_shape），清單上顯示
// 「—」（同本次會話已用過的 null 顯示慣例，→ assets/page.tsx principal_amount）。
function categoryDisplayName(
  transaction: TransactionResponse,
  categoryNameByUid: ReadonlyMap<string, string>,
): string {
  if (transaction.category_uid === null) return '—'
  return categoryNameByUid.get(transaction.category_uid) ?? ''
}

interface TransactionIcon {
  icon: string
  color: string
}

const TRANSFER_ICON: TransactionIcon = { icon: 'bank', color: 'var(--color-chart-other)' }
const UNKNOWN_CATEGORY_ICON: TransactionIcon = { icon: 'other', color: 'var(--color-chart-other)' }

// 轉帳沒有分類、固定用銀行圖示；分類已刪或尚未載入時退回「其他」（同 iOS TransactionListView）。
function transactionIcon(
  transaction: TransactionResponse,
  categoryByUid: ReadonlyMap<string, CategoryOption>,
): TransactionIcon {
  if (transaction.transaction_type === 'transfer') return TRANSFER_ICON
  const category = categoryByUid.get(transaction.category_uid ?? '')
  return category ? { icon: category.icon, color: category.color } : UNKNOWN_CATEGORY_ICON
}

// 一般收支交易顯示自己的帳戶名稱；轉帳顯示「來源 → 目標」（→ transferAccountsLabel）。
function accountDisplayName(
  transaction: TransactionResponse,
  accountNameByUid: ReadonlyMap<string, string>,
): string {
  if (transaction.transaction_type === 'transfer') {
    return transferAccountsLabel(transaction, accountNameByUid)
  }
  return accountNameByUid.get(transaction.account_uid) ?? ''
}

// 外幣帳戶功能：一筆交易的 amount 天生就是「該筆交易所屬帳戶（transaction.account_uid）」的
// 幣別（轉帳雙分錄兩列各自的 account_uid 對應各自那一列的幣別，同一邏輯直接適用，不用特判）。
function amountCurrency(
  transaction: TransactionResponse,
  accountCurrencyByUid: ReadonlyMap<string, string>,
): string {
  return accountCurrencyByUid.get(transaction.account_uid) ?? ''
}

interface TransactionFiltersValue {
  dateFrom: string
  dateTo: string
  categoryUid: string
  accountUid: string
  transactionType: string
}

const EMPTY_FILTERS: TransactionFiltersValue = {
  dateFrom: '',
  dateTo: '',
  categoryUid: '',
  accountUid: '',
  transactionType: '',
}

interface FilterFieldsProps {
  value: TransactionFiltersValue
  categories: CategoryOption[]
  accounts: AccountOption[]
  onChange: (next: TransactionFiltersValue) => void
}

/**
 * 期間/分類/帳戶/類型篩選欄位（design-spec §9.3）：桌機橫向排列直接顯示、行動端收進
 * `<Dialog>` 的 BottomSheet，兩處共用同一份欄位定義（避免 FE-044 重複），只有外層容器不同。
 */
function FilterFields({ value, categories, accounts, onChange }: FilterFieldsProps): ReactNode {
  function handleFieldChange<K extends keyof TransactionFiltersValue>(
    key: K,
  ): (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void {
    return (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>): void => {
      onChange({ ...value, [key]: event.target.value })
    }
  }

  return (
    <>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-text-secondary">起始日期</span>
        <input
          type="date"
          value={value.dateFrom}
          onChange={handleFieldChange('dateFrom')}
          className="min-h-11 rounded-md border border-border bg-surface px-3 text-text-primary"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-text-secondary">結束日期</span>
        <input
          type="date"
          value={value.dateTo}
          onChange={handleFieldChange('dateTo')}
          className="min-h-11 rounded-md border border-border bg-surface px-3 text-text-primary"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-text-secondary">分類</span>
        <select
          value={value.categoryUid}
          onChange={handleFieldChange('categoryUid')}
          className="min-h-11 rounded-md border border-border bg-surface px-3 text-text-primary"
        >
          <option value="">全部分類</option>
          {categories.map((category) => (
            <option key={category.category_uid} value={category.category_uid}>
              {category.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-text-secondary">帳戶</span>
        <select
          value={value.accountUid}
          onChange={handleFieldChange('accountUid')}
          className="min-h-11 rounded-md border border-border bg-surface px-3 text-text-primary"
        >
          <option value="">全部帳戶</option>
          {accounts.map((account) => (
            <option key={account.account_uid} value={account.account_uid}>
              {account.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-text-secondary">類型</span>
        <select
          value={value.transactionType}
          onChange={handleFieldChange('transactionType')}
          className="min-h-11 rounded-md border border-border bg-surface px-3 text-text-primary"
        >
          <option value="">全部類型</option>
          {(Object.entries(TRANSACTION_TYPE_LABEL) as [ListedTransactionType, string][]).map(
            ([type, label]) => (
              <option key={type} value={type}>
                {label}
              </option>
            ),
          )}
        </select>
      </label>
    </>
  )
}

interface TransactionRowProps {
  transaction: TransactionResponse
  categoryName: string
  categoryIcon: TransactionIcon
  accountName: string
  currency: string
  onEdit: (transaction: TransactionResponse) => void
  onDelete: (transaction: TransactionResponse) => void
}

/**
 * 桌機表格列（design-spec §9.3）：有 hover 的裝置 hover（或鍵盤 focus）才顯示編輯/刪除 icon 按鈕；
 * 觸控裝置沒有 hover（iPad 橫向會走到這個表格），按鈕恆常顯示且維持 44px 觸控尺寸。
 */
function TransactionTableRow({
  transaction,
  categoryName,
  categoryIcon,
  accountName,
  currency,
  onEdit,
  onDelete,
}: TransactionRowProps): ReactNode {
  const trade = transaction.transaction_type === 'trade' ? (transaction.trade ?? null) : null
  const amountColor = trade
    ? trade.side === 'buy'
      ? 'text-expense-700'
      : 'text-income-700'
    : transaction.transaction_type === 'income'
      ? 'text-income-700'
      : transaction.transaction_type === 'expense'
        ? 'text-expense-700'
        : 'text-text-primary'

  return (
    <tr className="group border-b border-border last:border-0">
      <td className="p-2 text-text-primary">{formatDate(transaction.transaction_date)}</td>
      <td className="p-2 text-text-primary">
        <div className="flex items-center gap-2">
          <EntityIcon icon={categoryIcon.icon} color={categoryIcon.color} size="sm" />
          <span>{categoryName}</span>
        </div>
      </td>
      <td className="p-2 text-text-primary">
        {trade ? (
          <span className="flex flex-col items-start gap-1">
            <span>{tradeSummaryText(trade)}</span>
            {trade.is_estimated === true && <span className="text-sm text-text-secondary">定期定額（估算）</span>}
          </span>
        ) : transaction.description}
      </td>
      <td className={`p-2 font-semibold tabular-nums ${amountColor}`}>
        {trade ? tradeAmountSign(trade) : ''}
        {formatMoney(transaction.amount, currency)} {currency}
      </td>
      <td className="p-2 text-text-primary">{TRANSACTION_TYPE_LABEL[transaction.transaction_type]}</td>
      <td className="p-2 text-text-primary">{accountName}</td>
      <td className="p-2">
        {transaction.transaction_type === 'trade' ? (
          <Link
            href="/assets"
            className="inline-flex min-h-11 items-center whitespace-nowrap text-sm font-medium text-primary-600 hover:text-primary-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
          >
            在資產頁管理
          </Link>
        ) : (
        <div className="flex gap-2 opacity-100 transition-opacity can-hover:opacity-0 can-hover:group-hover:opacity-100 can-hover:group-focus-within:opacity-100">
          <button
            type="button"
            aria-label="編輯"
            onClick={() => onEdit(transaction)}
            className="flex h-11 w-11 items-center justify-center rounded-md text-text-secondary hover:text-text-primary can-hover:h-8 can-hover:w-8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
          >
            ✎
          </button>
          <button
            type="button"
            aria-label="刪除"
            onClick={() => onDelete(transaction)}
            className="flex h-11 w-11 items-center justify-center rounded-md text-danger-500 hover:text-danger-700 can-hover:h-8 can-hover:w-8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
          >
            🗑
          </button>
        </div>
        )}
      </td>
    </tr>
  )
}

interface TradeCardProps {
  transaction: TransactionResponse
  trade: TransactionTradeSummary | null
  categoryIcon: TransactionIcon
  accountName: string
  currency: string
}

/**
 * 買賣列的行動卡片：資產買賣只能在資產頁維護，卡片不可點開編輯、沒有刪除鈕，
 * 只有一個連到 `/assets` 的連結；讀屏名稱含「買入/賣出、名稱、數量與帶號金額」。
 */
function TradeCard({ transaction, trade, categoryIcon, accountName, currency }: TradeCardProps): ReactNode {
  const summary = trade ? tradeSummaryText(trade) : '資產買賣'
  const sign = trade ? tradeAmountSign(trade) : ''
  const amountColor = trade?.side === 'sell' ? 'text-income-700' : 'text-expense-700'
  const signedAmount = `${sign}${formatMoney(transaction.amount, currency)}`

  return (
    <CurvedCard padding="sm" className="relative">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <EntityIcon icon={categoryIcon.icon} color={categoryIcon.color} size="sm" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-sm text-text-secondary">{formatDate(transaction.transaction_date)}・買賣</span>
            <span className="line-clamp-2 break-words text-sm text-text-secondary">{summary}</span>
            {trade?.is_estimated === true && <span className="text-sm text-text-secondary">定期定額（估算）</span>}
            <span className="truncate text-sm text-text-secondary">{accountName}</span>
          </span>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span aria-hidden="true" className={`flex flex-col items-end font-semibold ${amountColor}`}>
            <span className="whitespace-nowrap text-base tabular-nums sm:text-lg">{signedAmount}</span>
            <span className="text-sm font-medium">{currency}</span>
          </span>
          <Link
            href="/assets"
            aria-label={`在資產頁管理 ${summary} ${signedAmount} ${currency}`}
            className="inline-flex min-h-11 items-center text-sm font-medium text-primary-600 hover:text-primary-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
          >
            在資產頁管理
          </Link>
        </div>
      </div>
    </CurvedCard>
  )
}

/** 行動端卡片（design-spec §9.3）：日期+分類在上、金額右側大字依收支類型上色、明細/帳戶小字在下。 */
function TransactionCard({
  transaction,
  categoryName,
  categoryIcon,
  accountName,
  currency,
  onEdit,
  onDelete,
}: TransactionRowProps): ReactNode {
  const trade = transaction.transaction_type === 'trade' ? (transaction.trade ?? null) : null
  if (transaction.transaction_type === 'trade') {
    return <TradeCard transaction={transaction} trade={trade} categoryIcon={categoryIcon} accountName={accountName} currency={currency} />
  }
  const amountColor =
    transaction.transaction_type === 'income'
      ? 'text-income-700'
      : transaction.transaction_type === 'expense'
        ? 'text-expense-700'
        : 'text-text-primary'

  const typeLabel = TRANSACTION_TYPE_LABEL[transaction.transaction_type]
  const signedAmount = `${transactionAmountSign(transaction.transaction_type)}${formatMoney(transaction.amount, currency)}`
  const description = transaction.description || '（無明細）'

  // 編輯與刪除是兩顆並列的獨立按鈕（卡片本身不再是 role=button，避免按鈕裡包按鈕讓讀屏無法單獨操作刪除）。
  // 編輯按鈕用 ::after 撐滿整張卡片，點卡片任何地方都會編輯；刪除鈕 relative z-10 疊在上面。
  // 讀屏從編輯按鈕的名稱聽到「日期・分類、明細、帳戶、收支類型 金額 幣別」；畫面上的金額另外 aria-hidden 避免重讀。
  return (
    <CurvedCard padding="sm" interactive className="relative">
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          onClick={() => onEdit(transaction)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-primary-600"
        >
          <EntityIcon icon={categoryIcon.icon} color={categoryIcon.color} size="sm" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-sm text-text-secondary">
              {formatDate(transaction.transaction_date)}・{categoryName}
            </span>
            {/* 長備註最多兩行（完整內容點卡片進編輯看）；帳戶名另起一行，不會被備註的省略號吃掉 */}
            <span className="line-clamp-2 break-words text-sm text-text-secondary">{description}</span>
            <span className="truncate text-sm text-text-secondary">{accountName}</span>
            <span className="sr-only">
              {typeLabel} {signedAmount} {currency}
            </span>
          </span>
        </button>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {/* 數字不斷行、幣別另起一行：窄螢幕把空間留給左欄。正負號讓收支不只靠顏色區分（WCAG 1.4.1） */}
          <span aria-hidden="true" className={`flex flex-col items-end font-semibold ${amountColor}`}>
            <span className="whitespace-nowrap text-base tabular-nums sm:text-lg">{signedAmount}</span>
            <span className="text-sm font-medium">{currency}</span>
          </span>
          <button
            type="button"
            aria-label={`刪除 ${formatDate(transaction.transaction_date)} ${description}`}
            onClick={() => onDelete(transaction)}
            className="relative z-10 flex h-11 w-11 items-center justify-center rounded-md text-danger-500 hover:text-danger-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
          >
            <span aria-hidden="true">🗑</span>
          </button>
        </div>
      </div>
    </CurvedCard>
  )
}

const PAGE_SIZE = 50

interface ExtraPageRowsProps {
  args: TransactionListFilter
  variant: 'table' | 'cards'
  renderItem: (transaction: TransactionResponse) => ReactNode
}

/** 第 2 頁起的列：自己查詢該頁（offset 不同的獨立快取項目），資料不進父層 state。 */
function ExtraPageRows({ args, variant, renderItem }: ExtraPageRowsProps): ReactNode {
  // currentData 只對應目前參數；data 在參數改變、新資料未回來時仍是上一組結果（AD-016）。
  const { currentData, isLoading, error, refetch } = useListTransactionsQuery(args)
  const showLoading = isLoading || (currentData === undefined && !error)
  if (showLoading || error) {
    const block = showLoading ? (
      <LoadingState rows={2} />
    ) : (
      <ErrorState
        message={getErrorMessage(error)}
        onRetry={() => {
          void refetch()
        }}
      />
    )
    return variant === 'table' ? (
      <tr>
        <td colSpan={7}>{block}</td>
      </tr>
    ) : (
      block
    )
  }
  return <>{(currentData?.items ?? []).map(renderItem)}</>
}

export function TransactionList(): ReactNode {
  const [filters, setFilters] = useState<TransactionFiltersValue>(EMPTY_FILTERS)
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false)
  const [editingTransaction, setEditingTransaction] = useState<TransactionResponse | null>(null)
  const [deletingTransaction, setDeletingTransaction] = useState<TransactionResponse | null>(null)

  const { data: categories } = useListCategoryOptionsQuery()
  const { data: accounts } = useListAccountOptionsQuery()
  // 載入更多：每一頁是獨立的 RTK Query 快取項目（同篩選、不同 offset）。第一頁由本元件查詢，
  // 之後每一頁由 <ExtraPageRows> 各自查詢；元件只記「載了幾頁」，不複製 items，所以
  // 編輯 / 刪除 / 新增使 Transaction LIST tag 失效時，每個已載入的頁面都會各自重新抓取；
  // 重抓完成前，頁與頁之間可能短暫重複或缺一列，全部完成後一致。篩選條件一變，頁數歸 1（以篩選條件為 key，免 effect）。
  const [pageState, setPageState] = useState({ key: '', pages: 1 })
  const baseArgs = useMemo<TransactionListFilter>(
    () => ({
      category_uid: filters.categoryUid || undefined,
      account_uid: filters.accountUid || undefined,
      transaction_type: filters.transactionType ? (filters.transactionType as ListedTransactionType) : undefined,
      date_from: filters.dateFrom ? dateFromStartOfDayIso(filters.dateFrom) : undefined,
      date_to: filters.dateTo ? dateToEndOfDayIso(filters.dateTo) : undefined,
      limit: PAGE_SIZE,
    }),
    [filters],
  )
  const filterKey = JSON.stringify(baseArgs)
  const pages = pageState.key === filterKey ? pageState.pages : 1

  // 用 currentData：篩選條件改變、新查詢未回來時為 undefined，顯示載入狀態而非上一個條件的列（AD-016）。
  const {
    currentData: data,
    isLoading: isInitialLoading,
    error: listError,
    refetch: refetchList,
  } = useListTransactionsQuery({ ...baseArgs, offset: 0 })
  const isLoading = isInitialLoading || (data === undefined && !listError)
  const items = data?.items ?? []
  const total = data?.total ?? 0
  const hasMore = pages * PAGE_SIZE < total

  const [updateTransaction] = useUpdateTransactionMutation()
  const [deleteTransaction, { isLoading: isDeletingTransaction }] = useDeleteTransactionMutation()
  const [updateTransfer] = useUpdateTransferMutation()
  const [deleteTransfer, { isLoading: isDeletingTransfer }] = useDeleteTransferMutation()
  const isDeleting = isDeletingTransaction || isDeletingTransfer

  const categoryNameByUid = useMemo(
    () => new Map((categories ?? []).map((category) => [category.category_uid, category.name])),
    [categories],
  )
  const categoryByUid = useMemo(
    () => new Map((categories ?? []).map((category) => [category.category_uid, category])),
    [categories],
  )
  const accountNameByUid = useMemo(
    () => new Map((accounts ?? []).map((account) => [account.account_uid, account.name])),
    [accounts],
  )
  const accountCurrencyByUid = useMemo(
    () => new Map((accounts ?? []).map((account) => [account.account_uid, account.currency])),
    [accounts],
  )

  const extraOffsets = Array.from({ length: pages - 1 }, (_, i) => (i + 1) * PAGE_SIZE)

  function renderRow(transaction: TransactionResponse): ReactNode {
    return (
      <TransactionTableRow
        key={transaction.transaction_uid}
        transaction={transaction}
        categoryName={categoryDisplayName(transaction, categoryNameByUid)}
        categoryIcon={transactionIcon(transaction, categoryByUid)}
        accountName={accountDisplayName(transaction, accountNameByUid)}
        currency={amountCurrency(transaction, accountCurrencyByUid)}
        onEdit={setEditingTransaction}
        onDelete={setDeletingTransaction}
      />
    )
  }

  function renderCard(transaction: TransactionResponse): ReactNode {
    return (
      <TransactionCard
        key={transaction.transaction_uid}
        transaction={transaction}
        categoryName={categoryDisplayName(transaction, categoryNameByUid)}
        categoryIcon={transactionIcon(transaction, categoryByUid)}
        accountName={accountDisplayName(transaction, accountNameByUid)}
        currency={amountCurrency(transaction, accountCurrencyByUid)}
        onEdit={setEditingTransaction}
        onDelete={setDeletingTransaction}
      />
    )
  }

  async function handleEditSubmit(values: TransactionFormValues): Promise<void> {
    if (!editingTransaction) return
    if (values.transaction_type === 'transfer') {
      if (!editingTransaction.transfer_group_uid) return
      await updateTransfer({
        transferGroupUid: editingTransaction.transfer_group_uid,
        from_account_uid: values.from_account_uid,
        to_account_uid: values.to_account_uid,
        transaction_date: values.transaction_date,
        description: values.description,
        amount: values.amount,
        payment_method: values.payment_method,
      }).unwrap()
      return
    }
    await updateTransaction({
      transactionUid: editingTransaction.transaction_uid,
      account_uid: values.account_uid,
      category_uid: values.category_uid,
      transaction_date: values.transaction_date,
      description: values.description,
      amount: values.amount,
      transaction_type: values.transaction_type,
      payment_method: values.payment_method,
    }).unwrap()
  }

  async function handleConfirmDelete(): Promise<void> {
    if (!deletingTransaction) return
    try {
      if (deletingTransaction.transaction_type === 'transfer' && deletingTransaction.transfer_group_uid) {
        await deleteTransfer(deletingTransaction.transfer_group_uid).unwrap()
      } else {
        await deleteTransaction(deletingTransaction.transaction_uid).unwrap()
      }
    } catch {
      // 刪除失敗維持既有清單顯示，錯誤不額外攔截（→ accounts/page.tsx 同慣例）
    }
    setDeletingTransaction(null)
  }

  // 個別交易的 TransactionResponse 未帶固定收支關聯資訊（後端該欄位屬 recurring_rules 獨立資源，
  // →design-spec [A13]），編輯既有交易時「固定收支」一律預帶未勾選狀態。
  // 轉帳列（→ transfer_direction）還原「轉出／轉入帳戶」：自己是 OUT 那一列時，自己的帳戶＝
  // 轉出帳戶、對方帳戶＝轉入帳戶；是 IN 那一列時相反——不管使用者點的是哪一列都還原成同一組值。
  const editInitialValues: TransactionFormInitialValues | undefined = editingTransaction
    ? editingTransaction.transaction_type === 'trade'
      ? { transaction_type: 'trade' }
      : editingTransaction.transaction_type === 'transfer'
      ? {
          transaction_type: 'transfer',
          transaction_date: editingTransaction.transaction_date,
          amount: editingTransaction.amount,
          description: editingTransaction.description,
          from_account_uid:
            editingTransaction.transfer_direction === 'out'
              ? editingTransaction.account_uid
              : (editingTransaction.transfer_counterpart_account_uid ?? ''),
          to_account_uid:
            editingTransaction.transfer_direction === 'out'
              ? (editingTransaction.transfer_counterpart_account_uid ?? '')
              : editingTransaction.account_uid,
          payment_method: editingTransaction.payment_method,
        }
      : {
          transaction_type: editingTransaction.transaction_type,
          transaction_date: editingTransaction.transaction_date,
          amount: editingTransaction.amount,
          category_uid: editingTransaction.category_uid ?? '',
          description: editingTransaction.description,
          account_uid: editingTransaction.account_uid,
          payment_method: editingTransaction.payment_method,
          recurring: null,
        }
    : undefined

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-text-primary md:text-xl">交易清單</h2>
        <button
          type="button"
          onClick={() => setIsMobileFilterOpen(true)}
          className="min-h-11 rounded-md border border-border px-4 text-text-secondary lg:hidden"
        >
          篩選
        </button>
      </div>

      {/* 桌機橫排篩選 / 表格檢視綁 `lg` 而非 `md`：`md` 起 <Sidebar> 佔 240px，平板直向
          （768–1023px）內容區僅約 530px，七欄表格只能靠橫向捲動閱讀；該區間改用行動端
          卡片 + 篩選對話框（→ 同一組修正見 dashboard/page.tsx、StatTile.tsx）。 */}
      <div className="hidden flex-wrap gap-4 lg:flex">
        <FilterFields
          value={filters}
          categories={categories ?? []}
          accounts={accounts ?? []}
          onChange={setFilters}
        />
      </div>

      <Dialog open={isMobileFilterOpen} onOpenChange={setIsMobileFilterOpen} title="篩選">
        <div className="flex flex-col gap-4">
          <FilterFields
            value={filters}
            categories={categories ?? []}
            accounts={accounts ?? []}
            onChange={setFilters}
          />
        </div>
      </Dialog>

      {isLoading && <LoadingState rows={5} />}
      {listError && (
        <ErrorState
          message={getErrorMessage(listError)}
          onRetry={() => {
            void refetchList()
          }}
        />
      )}
      {!isLoading && !listError && items.length === 0 && (
        <EmptyState title="沒有符合條件的交易" description="調整上方篩選，或按「＋」記一筆" />
      )}

      {!isLoading && !listError && items.length > 0 && (
        <>
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full text-left text-base">
              <thead>
                <tr className="border-b border-border text-text-secondary">
                  <th className="p-2 font-medium">日期</th>
                  <th className="p-2 font-medium">分類</th>
                  <th className="p-2 font-medium">明細</th>
                  <th className="p-2 font-medium">金額</th>
                  <th className="p-2 font-medium">收支類型</th>
                  <th className="p-2 font-medium">帳戶</th>
                  <th className="p-2 font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((transaction) => renderRow(transaction))}
                {extraOffsets.map((offset) => (
                  <ExtraPageRows
                    key={offset}
                    args={{ ...baseArgs, offset }}
                    variant="table"
                    renderItem={renderRow}
                  />
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-3 lg:hidden">
            {items.map((transaction) => renderCard(transaction))}
            {extraOffsets.map((offset) => (
              <ExtraPageRows
                key={offset}
                args={{ ...baseArgs, offset }}
                variant="cards"
                renderItem={renderCard}
              />
            ))}
          </div>

          {hasMore && (
            <button
              type="button"
              onClick={() => setPageState({ key: filterKey, pages: pages + 1 })}
              className="min-h-11 min-w-11 self-center rounded-md border border-border px-6 text-text-secondary hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
            >
              載入更多
            </button>
          )}
        </>
      )}

      <TransactionFormDialog
        open={editingTransaction !== null}
        onOpenChange={(open) => {
          if (!open) setEditingTransaction(null)
        }}
        mode="edit"
        initialValues={editInitialValues}
        onSubmit={handleEditSubmit}
      />

      <ConfirmDialog
        open={deletingTransaction !== null}
        title={`刪除「${deletingTransaction?.description || '這筆交易'}」？`}
        confirmLabel={isDeleting ? '刪除中…' : '確認'}
        destructive
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingTransaction(null)}
      />
    </section>
  )
}
