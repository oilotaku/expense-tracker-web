'use client'

import type { KeyboardEvent } from 'react'
import { submitEnclosingForm } from '@/utils/implicitSubmit'

const INDEX_ATTRIBUTE = 'data-roving-index'

const STEP_BY_KEY = new Map<string, 1 | -1>([
  ['ArrowRight', 1],
  ['ArrowDown', 1],
  ['ArrowLeft', -1],
  ['ArrowUp', -1],
])

export interface UseRovingRadioOptions {
  /** 目前畫面上的選項值，依顯示順序。 */
  values: readonly string[]
  /** 已選的值；沒選為空字串。 */
  selected: string
  onSelect: (value: string) => void
}

export interface RovingRadioItemProps {
  tabIndex: 0 | -1
  'data-roving-index': number
}

export interface UseRovingRadioResult {
  /** 掛在群組容器（`role="radiogroup"`）上。 */
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  /** 展開到每個選項（`role="radio"` 的按鈕）上。 */
  itemProps: (value: string) => RovingRadioItemProps
}

/**
 * 給「一組按鈕當單選」用的鍵盤行為，比照原生單選鈕：整組只佔一個 Tab 停駐點（已選的那個，沒選就是第一個），
 * 方向鍵在選項間移動並選取（到頭繞回），Enter 送出所在的表單。空白鍵不處理，交給按鈕自己的 click
 * （選取，或呼叫端做的「再點一次取消」）。群組內不是選項的按鈕（例：「更多」）不受影響。
 */
export function useRovingRadio({ values, selected, onSelect }: UseRovingRadioOptions): UseRovingRadioResult {
  const tabStopIndex = Math.max(values.indexOf(selected), 0)

  function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
    // 組合鍵交給瀏覽器（例：Alt+← 是上一頁）
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    const rawIndex = event.target instanceof HTMLElement ? event.target.getAttribute(INDEX_ATTRIBUTE) : null
    if (rawIndex === null) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (event.repeat) return
      submitEnclosingForm(event.currentTarget)
      return
    }
    const step = STEP_BY_KEY.get(event.key)
    if (step === undefined) return
    event.preventDefault()
    const nextIndex = (Number(rawIndex) + step + values.length) % values.length
    const next = values[nextIndex]
    if (next === undefined || nextIndex === Number(rawIndex)) return
    onSelect(next)
    event.currentTarget.querySelector<HTMLElement>(`[${INDEX_ATTRIBUTE}="${nextIndex}"]`)?.focus()
  }

  function itemProps(value: string): RovingRadioItemProps {
    const index = values.indexOf(value)
    return { tabIndex: index === tabStopIndex ? 0 : -1, [INDEX_ATTRIBUTE]: index }
  }

  return { onKeyDown, itemProps }
}
