'use client'

import type { ReactNode, RefObject } from 'react'
import * as RadixDialog from '@radix-ui/react-dialog'
import { AnimatePresence, motion } from 'motion/react'
import { useReducedMotion } from '@/hooks/useReducedMotion'

export interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children?: ReactNode
  className?: string
  /** 開啟時要聚焦的元素；沒給（或 ref 還沒有元素）時維持預設：聚焦第一個可聚焦的控制項。 */
  initialFocusRef?: RefObject<HTMLElement | null>
}

const OVERLAY_TRANSITION = { duration: 0.2, ease: 'easeOut' } as const
const PANEL_TRANSITION = { type: 'spring', damping: 30, stiffness: 300 } as const
const INSTANT_TRANSITION = { duration: 0 } as const

/**
 * 共用 Dialog/Modal（`→ FE-048`）：`@radix-ui/react-dialog` 提供 overlay / ESC / portal /
 * focus trap，桌機置中卡片與行動端 BottomSheet 為同一元件的兩種 CSS variant（`md:` breakpoint
 * 切換，`→ FE-063` 禁止用 JS 條件 render 做一般 RWD），視覺定位交給 flex 容器（`items-end` /
 * `md:items-center`），animation 只疊加 opacity/位移/縮放，避免與定位樣式互相覆寫。
 * `prefers-reduced-motion` 時（`→ useReducedMotion`）關閉進出場動畫，直接切換到最終狀態。
 */
// 內容裡有自己會處理 Esc 的展開元件（例：`<DateField>` 的月曆開著時外層帶 `data-dialog-esc-guard`），
// 焦點在其中時 Esc 只交給它處理，不關閉整個 Dialog。
function handleEscapeKeyDown(event: KeyboardEvent): void {
  const target = event.target
  if (target instanceof Element && target.closest('[data-dialog-esc-guard]')) event.preventDefault()
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
  initialFocusRef,
}: DialogProps): ReactNode {
  const reducedMotion = useReducedMotion()

  function handleOpenAutoFocus(event: Event): void {
    const target = initialFocusRef?.current
    if (!target) return
    event.preventDefault()
    target.focus()
  }

  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <RadixDialog.Portal forceMount>
            <RadixDialog.Overlay asChild forceMount>
              <motion.div
                className="fixed inset-0 z-40 bg-black/40"
                initial={reducedMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={reducedMotion ? undefined : { opacity: 0 }}
                transition={reducedMotion ? INSTANT_TRANSITION : OVERLAY_TRANSITION}
              />
            </RadixDialog.Overlay>
            <div className="fixed inset-0 z-50 flex flex-col items-stretch justify-end md:items-center md:justify-center md:p-4 short:p-0">
              <RadixDialog.Content
                asChild
                forceMount
                onEscapeKeyDown={handleEscapeKeyDown}
                onOpenAutoFocus={handleOpenAutoFocus}
              >
                <motion.div
                  // 行動端 BottomSheet 貼齊螢幕底，底部 padding 多加 safe-area 避開 iPhone Home 橫條。
                  // 面板本身不捲動：標題固定，只有下方內容區捲（見下），內容裡的 sticky 元素才能乾淨地
                  // 停在內容區底端、不必用負 margin 去蓋面板的 padding（iOS 上會露出縫）。
                  className={`relative flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-xl bg-surface p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] shadow-float md:max-w-md md:rounded-xl md:pb-6 short:max-h-dvh short:max-w-2xl short:rounded-none short:p-3 short:pb-[calc(0.75rem+env(safe-area-inset-bottom))] ${className ?? ''}`}
                  initial={reducedMotion ? false : { opacity: 0, y: '12%', scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reducedMotion ? undefined : { opacity: 0, y: '12%', scale: 0.98 }}
                  transition={reducedMotion ? INSTANT_TRANSITION : PANEL_TRANSITION}
                >
                  <RadixDialog.Title className="text-lg font-semibold text-text-primary md:text-xl short:text-base">
                    {title}
                  </RadixDialog.Title>
                  <RadixDialog.Description className={description ? 'mt-1 text-sm text-text-secondary' : 'sr-only'}>
                    {description ?? ''}
                  </RadixDialog.Description>
                  {/* overscroll-contain：捲到盡頭時不把捲動傳給後面的頁面（iOS 會讓底下的頁面跟著動，
                      看起來像抽屜底部透出來） */}
                  <div className="mt-4 min-h-0 flex-1 overflow-y-auto overscroll-contain short:mt-2">{children}</div>
                  <RadixDialog.Close
                    aria-label="關閉"
                    className="absolute right-4 top-4 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-text-secondary hover:text-text-primary md:min-h-8 md:min-w-8 short:right-1 short:top-1 short:min-h-[44px] short:min-w-[44px]"
                  >
                    ×
                  </RadixDialog.Close>
                </motion.div>
              </RadixDialog.Content>
            </div>
          </RadixDialog.Portal>
        )}
      </AnimatePresence>
    </RadixDialog.Root>
  )
}
