import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useBreakpoint, useCanHover, useFinePointer } from './useBreakpoint'

interface MockMediaQueryList {
  matches: boolean
  media: string
  addEventListener: (type: 'change', listener: (event: MediaQueryListEvent) => void) => void
  removeEventListener: (type: 'change', listener: (event: MediaQueryListEvent) => void) => void
  dispatch: (matches: boolean) => void
}

function createMockMediaQueryList(media: string, initialMatches: boolean): MockMediaQueryList {
  let listener: ((event: MediaQueryListEvent) => void) | null = null
  return {
    matches: initialMatches,
    media,
    addEventListener: (_type, changeListener) => {
      listener = changeListener
    },
    removeEventListener: (_type, changeListener) => {
      if (listener === changeListener) listener = null
    },
    dispatch(matches: boolean) {
      this.matches = matches
      listener?.({ matches } as unknown as MediaQueryListEvent)
    },
  }
}

describe('useBreakpoint', () => {
  let registry: Map<string, MockMediaQueryList>

  beforeEach(() => {
    registry = new Map()
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((media: string) => {
        const existing = registry.get(media)
        if (existing) return existing
        const created = createMockMediaQueryList(media, false)
        registry.set(media, created)
        return created
      }),
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('未達 breakpoint 時回傳 false', () => {
    const { result } = renderHook(() => useBreakpoint('md'))
    expect(result.current).toBe(false)
  })

  it('已達 breakpoint 時回傳 true', () => {
    registry.set('(min-width: 768px)', createMockMediaQueryList('(min-width: 768px)', true))
    const { result } = renderHook(() => useBreakpoint('md'))
    expect(result.current).toBe(true)
  })

  it('viewport 寬度透過 change 事件變更時同步更新', () => {
    const { result } = renderHook(() => useBreakpoint('md'))
    expect(result.current).toBe(false)

    act(() => {
      registry.get('(min-width: 768px)')?.dispatch(true)
    })
    expect(result.current).toBe(true)
  })

  it('不同 breakpoint 各自查詢對應的 min-width（例如 lg 對應 1024px）', () => {
    renderHook(() => useBreakpoint('lg'))
    expect(registry.has('(min-width: 1024px)')).toBe(true)
  })

  describe('useCanHover（與 Tailwind can-hover 變體同條件）', () => {
    const CAN_HOVER_QUERY = '(min-width: 48rem) and (hover: hover)'

    it('S140-12 觸控裝置（不符合 can-hover）回傳 false', () => {
      const { result } = renderHook(() => useCanHover())
      expect(result.current).toBe(false)
      expect(registry.has(CAN_HOVER_QUERY)).toBe(true)
    })

    it('有滑鼠的電腦回傳 true，條件變更時同步更新', () => {
      registry.set(CAN_HOVER_QUERY, createMockMediaQueryList(CAN_HOVER_QUERY, true))
      const { result } = renderHook(() => useCanHover())
      expect(result.current).toBe(true)

      act(() => {
        registry.get(CAN_HOVER_QUERY)?.dispatch(false)
      })
      expect(result.current).toBe(false)
    })
  })

  describe('useFinePointer（有滑鼠或觸控板，不看視窗寬度）', () => {
    const FINE_POINTER_QUERY = '(hover: hover) and (pointer: fine)'

    it('S170-14 觸控裝置回傳 false', () => {
      const { result } = renderHook(() => useFinePointer())
      expect(result.current).toBe(false)
      expect(registry.has(FINE_POINTER_QUERY)).toBe(true)
    })

    it('S170-01 有滑鼠或觸控板的電腦回傳 true，條件變更時同步更新', () => {
      registry.set(FINE_POINTER_QUERY, createMockMediaQueryList(FINE_POINTER_QUERY, true))
      const { result } = renderHook(() => useFinePointer())
      expect(result.current).toBe(true)

      act(() => {
        registry.get(FINE_POINTER_QUERY)?.dispatch(false)
      })
      expect(result.current).toBe(false)
    })
  })
})
