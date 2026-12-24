'use client'

import { useSyncExternalStore } from 'react'

// 只用 Tailwind v4 預設 breakpoints（→ FE-055），與 tailwindcss 內建 screens 值一致。
const BREAKPOINTS = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 } as const

export type Breakpoint = keyof typeof BREAKPOINTS

function getServerSnapshot(): boolean {
  return false
}

/**
 * 唯一 JS breakpoint 偵測入口（`→ FE-065`）。一般 RWD 一律用 Tailwind `hidden md:block` /
 * `md:hidden`（`→ FE-063`），**禁**各頁自寫 `matchMedia` / `useState + innerWidth`；本 hook
 * 只在例外情境使用（如 task-018 登入頁決定預設顯示哪個子畫面），本任務（task-009）只建立
 * hook 本身，`<AppShell>` 內部切版不使用它。
 *
 * SSR 安全：server snapshot 固定回 `false`，首次 client render 才透過 `useSyncExternalStore`
 * 讀取 `window.matchMedia`（不在 render 期間直接呼叫 `setState`，避免 hydration mismatch）。
 */
export function useBreakpoint(breakpoint: Breakpoint): boolean {
  return useMediaQuery(`(min-width: ${BREAKPOINTS[breakpoint]}px)`)
}

/** 與 `globals.css` 的 Tailwind `can-hover` 變體同一條件：桌面寬度且真的有 hover（有滑鼠的電腦）。 */
const CAN_HOVER_QUERY = '(min-width: 48rem) and (hover: hover)'

/**
 * 有滑鼠的電腦才回 `true`（觸控平板橫向寬度夠但沒有 hover）。給「行為」不同而不只是樣式不同的
 * 例外情境使用（例：日期欄在電腦上開網站月曆、觸控裝置維持內建選擇器）；純樣式差異仍用 `can-hover:`。
 */
export function useCanHover(): boolean {
  return useMediaQuery(CAN_HOVER_QUERY)
}

/** 主要指標是滑鼠或觸控板（幾乎一定有實體鍵盤的電腦）；刻意不看視窗寬度，視窗縮窄的電腦也算。 */
const FINE_POINTER_QUERY = '(hover: hover) and (pointer: fine)'

/**
 * 有滑鼠或觸控板的電腦才回 `true`。給「鍵盤操作」相關的行為差異使用（例：記帳表單開啟時直接聚焦金額欄、
 * 顯示鍵盤提示）；與 `useCanHover()` 的差別是不要求桌面寬度。
 */
export function useFinePointer(): boolean {
  return useMediaQuery(FINE_POINTER_QUERY)
}

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mediaQuery = window.matchMedia(query)
      mediaQuery.addEventListener('change', onChange)
      return () => mediaQuery.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
    getServerSnapshot,
  )
}
