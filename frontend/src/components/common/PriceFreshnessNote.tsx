import type { ReactNode } from 'react'
import type { PriceFreshness } from '@/hooks/useNetWorthAutoRefresh'
import { formatMonthDayTime } from '@/utils/datetime'

interface PriceFreshnessNoteProps {
  /** `useNetWorthAutoRefresh()` 的回傳值 */
  freshness: PriceFreshness
  className?: string
}

function noteText({ status, pricesAsOf }: PriceFreshness): string {
  if (status === 'refreshing') return '報價更新中'
  if (status === 'stale') return `報價時間：${pricesAsOf === null ? '—' : formatMonthDayTime(pricesAsOf)}`
  return ''
}

/**
 * 淨資產用到舊價時的提示（總覽淨資產卡與資產頁共用，v1.8.0）：等待自動重查時顯示「報價更新中」，
 * 重查用完仍是舊價改顯示報價時間，不含舊價時沒有文字。
 *
 * 外層 `aria-live` 容器固定存在：live region 要先在畫面上，之後文字變動讀屏才會唸出。
 */
export function PriceFreshnessNote({ freshness, className }: PriceFreshnessNoteProps): ReactNode {
  return (
    <span aria-live="polite" className={`text-xs text-text-secondary md:text-sm ${className ?? ''}`}>
      {noteText(freshness)}
    </span>
  )
}
