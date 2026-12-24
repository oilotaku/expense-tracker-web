import { useEffect, useRef, useState } from 'react'
import type { NetWorthResponse } from '@/lib/api/assetsApi'

/** 含舊價時每隔多久重查一次（→ propose-v1.8.0） */
const REFRESH_DELAY_MS = 2000
/** 最多自動重查幾次；用完仍是舊價就停手，改顯示報價時間 */
const MAX_REFRESH_ATTEMPTS = 3

/**
 * - `fresh`：不含舊價（或查詢失敗、還沒有結果），不顯示提示
 * - `refreshing`：含舊價，正在等下一次自動重查
 * - `stale`：重查次數用完仍是舊價
 */
export type PriceFreshnessStatus = 'fresh' | 'refreshing' | 'stale'

export interface PriceFreshness {
  status: PriceFreshnessStatus
  /** 用到的舊價中最舊一筆的查價時間（ISO 8601 UTC）；不含舊價時為 null */
  pricesAsOf: string | null
}

export interface UseNetWorthAutoRefreshParams {
  /** `useGetNetWorthQuery()` 的 data */
  netWorth: NetWorthResponse | undefined
  /** 查詢是否失敗（含 424）；失敗時不自動重查，交給既有的錯誤顯示與手動重試 */
  hasError: boolean
  /** `useGetNetWorthQuery()` 的 refetch */
  refetch: () => unknown
}

/**
 * 淨資產結果含舊價時自動重查（S180-12～14）：等 2 秒重查，結果回來仍是舊價再等 2 秒，最多 3 次。
 * 次數在拿到不含舊價的結果時歸零；重新掛載時 state 重建，自然也歸零。
 *
 * 查詢本身留在呼叫端（一頁只呼叫本 hook 一次），這裡只管計時與次數，所以判斷載入中仍由呼叫端
 * 只看 `isLoading`，重查期間不會跳回骨架畫面。
 */
export function useNetWorthAutoRefresh({ netWorth, hasError, refetch }: UseNetWorthAutoRefreshParams): PriceFreshness {
  const [attempts, setAttempts] = useState(0)
  const isStale = !hasError && netWorth?.prices_stale === true

  // 拿到不含舊價的結果 → 次數歸零。依 props 調整 state 在 render 期做，不經 effect 多繞一輪。
  if (netWorth?.prices_stale !== true && attempts !== 0) {
    setAttempts(0)
  }

  // refetch 放 ref：呼叫端傳進來的函式不保證每次 render 同一個，放進 effect 相依會讓計時器一直重排
  const refetchRef = useRef(refetch)
  useEffect(() => {
    refetchRef.current = refetch
  })

  const shouldRefresh = isStale && attempts < MAX_REFRESH_ATTEMPTS
  useEffect(() => {
    if (!shouldRefresh) return
    let cancelled = false
    const timer = setTimeout(() => {
      // 等這次重查有結果（成功或失敗）才算一次；effect 以 attempts 為相依，所以結果回來後才會排下一次
      void Promise.resolve(refetchRef.current())
        .catch(() => undefined)
        .then(() => {
          if (!cancelled) setAttempts((count) => count + 1)
        })
    }, REFRESH_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [shouldRefresh, attempts])

  if (!isStale) return { status: 'fresh', pricesAsOf: null }
  return {
    status: shouldRefresh ? 'refreshing' : 'stale',
    pricesAsOf: netWorth?.prices_as_of ?? null,
  }
}
