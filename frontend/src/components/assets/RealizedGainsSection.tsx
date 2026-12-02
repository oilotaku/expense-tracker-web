'use client'

import { useState, type ReactNode } from 'react'
import { CurvedCard } from '@/components/common/CurvedCard'
import { ErrorState, LoadingState } from '@/components/common/StateBlocks'
import { usePriceColorPreference } from '@/hooks/usePriceColorPreference'
import { useGetRealizedSummaryQuery, useListAssetTradesQuery } from '@/lib/api/assetTradesApi'
import { formatAmount } from '@/utils/format'

function isZero(value: string): boolean {
  return /^[+-]?0+(\.0+)?$/.test(value)
}

// 損益字串（後端 Decimal 字串）的正負判斷只看字串，不轉 number（PROJ-001）。
// 顏色跟資產頁未實現損益同一個漲跌配色偏好（預設紅漲綠跌），不用收支色（fixed §8）。
function GainText({ value }: { value: string | null }): ReactNode {
  const { colorForGain } = usePriceColorPreference()
  if (value === null) return <span className="text-text-secondary">—</span>
  const className = isZero(value) ? 'text-text-primary' : colorForGain(!value.startsWith('-'))
  return <span className={`tabular-nums ${className}`}>{formatAmount(value, true)}</span>
}

function todayYearInTaipei(): number {
  return Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date()).slice(0, 4))
}

function yearOf(date: string): number {
  return Number(date.slice(0, 4))
}

/** 已實現損益：年度選單、全年合計（後端 summary）、有賣出的月份合計、每次賣出明細（卡片，不用表格以免手機橫向溢出）。 */
export function RealizedGainsSection(): ReactNode {
  const currentYear = todayYearInTaipei()
  const [year, setYear] = useState(currentYear)
  const { data: allSells } = useListAssetTradesQuery({ side: 'sell' })
  const years = Array.from(
    new Set([currentYear, ...(allSells?.items ?? []).map((trade) => yearOf(trade.trade_date))]),
  ).sort((a, b) => b - a)

  const summary = useGetRealizedSummaryQuery(year)
  const sells = useListAssetTradesQuery({ side: 'sell', year })
  const items = sells.data?.items ?? []
  const monthsWithSells = new Set(items.map((trade) => Number(trade.trade_date.slice(5, 7))))
  const monthTotals = (summary.data?.months ?? []).filter((m) => monthsWithSells.has(m.month))
  const isLoading = summary.isLoading || sells.isLoading
  const hasError = summary.error !== undefined || sells.error !== undefined

  return (
    <CurvedCard>
      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-text-primary">已實現損益</h2>
          <label className="flex items-center gap-2 text-sm text-text-secondary">
            年度
            <select
              value={String(year)}
              onChange={(event) => setYear(Number(event.target.value))}
              className="min-h-11 rounded-md border border-border bg-surface px-2 text-text-primary can-hover:min-h-8"
            >
              {years.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        </div>
        {isLoading && <LoadingState />}
        {hasError && (
          <ErrorState
            message="已實現損益載入失敗"
            onRetry={() => {
              void summary.refetch()
              void sells.refetch()
            }}
          />
        )}
        {!isLoading && !hasError && (
          <>
            <p className="flex items-baseline justify-between gap-3 text-sm text-text-secondary">
              <span>{year} 全年合計</span>
              <span data-testid="realized-year-total" className="text-xl font-semibold">
                <GainText value={summary.data?.total ?? '0'} />
              </span>
            </p>
            {items.length === 0 ? (
              <p className="text-sm text-text-secondary">這一年沒有賣出紀錄</p>
            ) : (
              <>
                <ul aria-label="每月已實現損益" className="flex flex-col gap-1">
                  {monthTotals.map((m) => (
                    <li key={m.month} className="flex items-center justify-between gap-3 text-sm">
                      <span className="text-text-secondary">{m.month} 月</span>
                      <GainText value={m.total} />
                    </li>
                  ))}
                </ul>
                <ul aria-label="賣出明細" className="flex flex-col gap-2">
                  {items.map((trade) => (
                    <li
                      key={trade.asset_trade_uid}
                      className="flex flex-col gap-1 rounded-md border border-border p-3 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-x-3">
                        <span className="min-w-0 break-words font-medium text-text-primary">{trade.asset_name}</span>
                        <span className="tabular-nums text-text-secondary">{trade.trade_date}</span>
                      </div>
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-text-secondary">
                        <dt>數量</dt>
                        <dd className="text-right tabular-nums">
                          {trade.input_quantity} {trade.input_unit}
                        </dd>
                        <dt>實收</dt>
                        <dd className="text-right tabular-nums">{formatAmount(trade.amount)}</dd>
                        <dt>成本</dt>
                        <dd className="text-right tabular-nums">
                          {trade.cost === null ? '—' : formatAmount(trade.cost)}
                        </dd>
                        <dt>損益</dt>
                        <dd className="text-right">
                          <GainText value={trade.realized_gain} />
                        </dd>
                      </dl>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </section>
    </CurvedCard>
  )
}
