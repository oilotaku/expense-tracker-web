import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NetWorthResponse } from '@/lib/api/assetsApi'
import { useNetWorthAutoRefresh } from './useNetWorthAutoRefresh'

// 這個 hook 不自己打 API：查詢結果與 refetch 由呼叫端（頁面）傳入，所以這裡直接給值與假的 refetch，
// 不需要 msw，也沒有 mock RTK hook（→ FE-053）。
const FRESH: NetWorthResponse = {
  total_assets: '150000.00',
  total_liabilities: '50000.00',
  net_worth: '100000.00',
  assets: [],
  accounts: [],
  prices_stale: false,
  prices_as_of: null,
}

const STALE: NetWorthResponse = {
  ...FRESH,
  prices_stale: true,
  prices_as_of: '2026-12-23T06:05:00Z',
}

interface HookProps {
  netWorth: NetWorthResponse | undefined
  hasError: boolean
}

// 分段前進：act 結束時 React 才套用 state 更新並重跑 effect，一次跳 10 秒的話下一輪計時器排不進去
async function advance(ms: number): Promise<void> {
  for (let remaining = ms; remaining > 0; remaining -= 500) {
    const step = Math.min(remaining, 500)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(step)
    })
  }
}

describe('useNetWorthAutoRefresh', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function setup(initial: HookProps, refetch: () => unknown = vi.fn()) {
    const view = renderHook(
      ({ netWorth, hasError }: HookProps) => useNetWorthAutoRefresh({ netWorth, hasError, refetch }),
      { initialProps: initial },
    )
    return { ...view, refetch }
  }

  it('S180-12 含舊價時顯示更新中，滿 2 秒才重查一次；拿到新價後不再重查', async () => {
    const { result, rerender, refetch } = setup({ netWorth: STALE, hasError: false })

    expect(result.current.status).toBe('refreshing')
    await advance(1999)
    expect(refetch).toHaveBeenCalledTimes(0)
    await advance(1)
    expect(refetch).toHaveBeenCalledTimes(1)

    rerender({ netWorth: FRESH, hasError: false })
    expect(result.current.status).toBe('fresh')
    await advance(10_000)
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('S180-13 每次都是舊價時 10 秒內總共只重查 3 次，之後回報報價時間', async () => {
    const { result, refetch } = setup({ netWorth: STALE, hasError: false })

    await advance(10_000)

    expect(refetch).toHaveBeenCalledTimes(3)
    expect(result.current).toEqual({ status: 'stale', pricesAsOf: '2026-12-23T06:05:00Z' })
  })

  it('S180-13 第 3 次重查還沒回來前仍是更新中', async () => {
    let calls = 0
    const refetch = vi.fn(() => {
      calls += 1
      return calls < 3 ? Promise.resolve() : new Promise<void>(() => {})
    })
    const { result } = setup({ netWorth: STALE, hasError: false }, refetch)

    await advance(10_000)

    expect(refetch).toHaveBeenCalledTimes(3)
    expect(result.current.status).toBe('refreshing')
  })

  it('上一次重查還沒回來時不會再排下一次；回來後才再等 2 秒', async () => {
    let resolveFirst: () => void = () => {}
    const refetch = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((resolve) => (resolveFirst = resolve)))
      .mockImplementation(() => Promise.resolve())
    setup({ netWorth: STALE, hasError: false }, refetch)

    await advance(10_000)
    expect(refetch).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveFirst()
    })
    await advance(1999)
    expect(refetch).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(refetch).toHaveBeenCalledTimes(2)
  })

  it('拿到不含舊價的結果後次數歸零，之後再遇到舊價可以重新重查 3 次', async () => {
    const { rerender, refetch } = setup({ netWorth: STALE, hasError: false })
    await advance(10_000)
    expect(refetch).toHaveBeenCalledTimes(3)

    rerender({ netWorth: FRESH, hasError: false })
    rerender({ netWorth: STALE, hasError: false })
    await advance(10_000)

    expect(refetch).toHaveBeenCalledTimes(6)
  })

  it('邊界：回應沒有 prices_stale 欄位時視為不含舊價，不重查', async () => {
    const legacy: NetWorthResponse = {
      total_assets: '150000.00',
      total_liabilities: '50000.00',
      net_worth: '100000.00',
      assets: [],
      accounts: [],
    }
    const { result, refetch } = setup({ netWorth: legacy, hasError: false })

    await advance(10_000)

    expect(refetch).not.toHaveBeenCalled()
    expect(result.current.status).toBe('fresh')
  })

  it('邊界：還沒有任何結果時不重查', async () => {
    const { result, refetch } = setup({ netWorth: undefined, hasError: false })

    await advance(10_000)

    expect(refetch).not.toHaveBeenCalled()
    expect(result.current.status).toBe('fresh')
  })

  it('邊界：卸載後計時器不再觸發重查', async () => {
    const { unmount, refetch } = setup({ netWorth: STALE, hasError: false })

    await advance(1000)
    unmount()
    await advance(10_000)

    expect(refetch).not.toHaveBeenCalled()
  })

  it('邊界：查詢失敗（例如 424）時不重查，即使還留著上一次的舊價結果', async () => {
    const { result, refetch } = setup({ netWorth: STALE, hasError: true })

    await advance(10_000)

    expect(refetch).not.toHaveBeenCalled()
    expect(result.current.status).toBe('fresh')
  })

  it('邊界：重查途中變成查詢失敗就停止，不再排下一次', async () => {
    const { rerender, refetch } = setup({ netWorth: STALE, hasError: false })
    await advance(2000)
    expect(refetch).toHaveBeenCalledTimes(1)

    rerender({ netWorth: STALE, hasError: true })
    await advance(10_000)

    expect(refetch).toHaveBeenCalledTimes(1)
  })
})
