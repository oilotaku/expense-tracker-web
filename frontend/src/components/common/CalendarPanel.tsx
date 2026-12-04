'use client'

import { cva } from 'class-variance-authority'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  addDays,
  addMonthsToYmd,
  endOfWeek,
  isValidYmd,
  monthGrid,
  monthOf,
  startOfWeek,
  WEEKDAY_LABELS,
} from '@/utils/calendar'
import { formatFullDate, formatYearMonth } from '@/utils/datetime'

export interface CalendarPanelProps {
  /** 目前欄位值（`YYYY-MM-DD`）；空字串或不完整時沒有已選日，月曆顯示今天所在月份。 */
  value: string
  /** 今天（`YYYY-MM-DD`，台灣時間），由呼叫端提供。 */
  today: string
  onSelect: (ymd: string) => void
  /** 打開時把焦點移到已選日（鍵盤或「選擇日期」按鈕打開時用；滑鼠點日期欄打開時焦點留在欄位）。 */
  autoFocus?: boolean
  id?: string
}

// 方向鍵／PageUp／PageDown／Home／End 對應的日期移動（WAI-ARIA date picker 慣例）
const KEY_MOVES: Record<string, (ymd: string) => string> = {
  ArrowLeft: (d) => addDays(d, -1),
  ArrowRight: (d) => addDays(d, 1),
  ArrowUp: (d) => addDays(d, -7),
  ArrowDown: (d) => addDays(d, 7),
  PageUp: (d) => addMonthsToYmd(d, -1),
  PageDown: (d) => addMonthsToYmd(d, 1),
  Home: startOfWeek,
  End: endOfWeek,
}

const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600'

// 字級：月曆只在電腦出現，桌機表格／表單最低 text-base（→ FE-059）
const dayButton = cva(`flex h-10 w-10 items-center justify-center rounded-md text-base tabular-nums ${FOCUS_RING}`, {
  variants: {
    selected: { true: 'bg-primary-600 font-semibold text-text-inverse', false: 'hover:bg-surface-sunken' },
    inMonth: { true: '', false: '' },
    today: { true: '', false: '' },
  },
  compoundVariants: [
    { selected: false, inMonth: true, className: 'text-text-primary' },
    { selected: false, inMonth: false, className: 'text-text-muted' },
    { selected: false, today: true, className: 'border border-primary-500 font-semibold' },
    // 已選的剛好是今天：實心底色之外再加外圈，「今天」的標示不會被已選蓋掉
    { selected: true, today: true, className: 'ring-2 ring-primary-300 ring-offset-2 ring-offset-surface' },
  ],
})

const navButton = `flex h-10 w-10 items-center justify-center rounded-md text-lg text-text-secondary hover:bg-surface-sunken hover:text-text-primary ${FOCUS_RING}`
const shortcutButton = `min-h-10 rounded-md border border-border px-3 text-base text-text-primary hover:bg-surface-sunken ${FOCUS_RING}`

/**
 * 網站自己的月曆面板（v1.4.0）：只負責顯示與選日，不管開關；開關、焦點回欄位與 Esc 由 `<DateField>` 處理。
 * 「目前日」（roving tabindex，日期格裡唯一可 Tab 到的一格）決定顯示哪個月份：換月、方向鍵跨月都只是移動目前日。
 */
export function CalendarPanel({ value, today, onSelect, autoFocus = false, id }: CalendarPanelProps): ReactNode {
  const titleId = useId()
  const gridRef = useRef<HTMLTableElement>(null)
  const focusActiveRef = useRef(autoFocus)
  const [activeYmd, setActiveYmd] = useState(isValidYmd(value) ? value : today)
  const [prevValue, setPrevValue] = useState(value)

  // 欄位值從外部改變（在日期欄打字）→ 目前日跟著跳過去（render 期間調整，不用 effect）
  if (value !== prevValue) {
    setPrevValue(value)
    if (isValidYmd(value)) setActiveYmd(value)
  }

  useEffect(() => {
    if (!focusActiveRef.current) return
    focusActiveRef.current = false
    gridRef.current?.querySelector<HTMLButtonElement>(`button[data-ymd="${activeYmd}"]`)?.focus()
  }, [activeYmd])

  const view = monthOf(activeYmd)
  const weeks = monthGrid(view)

  function handleGridKeyDown(event: KeyboardEvent<HTMLTableElement>): void {
    const move = KEY_MOVES[event.key]
    if (move) {
      event.preventDefault()
      const next = move(activeYmd)
      // 沒有移動（週日按 Home、週六按 End）就不設旗標：effect 不會跑，旗標會殘留到下次欄位值改變時搶焦點
      if (next === activeYmd) return
      focusActiveRef.current = true
      setActiveYmd(next)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      const ymd = (event.target as HTMLElement).dataset.ymd
      if (!ymd) return
      event.preventDefault()
      onSelect(ymd)
    }
  }

  return (
    <div id={id} className="mt-2 w-fit rounded-lg border border-border bg-surface p-3 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <button type="button" aria-label="上個月" className={navButton} onClick={() => setActiveYmd(addMonthsToYmd(activeYmd, -1))}>
          ‹
        </button>
        <p id={titleId} aria-live="polite" className="text-base font-semibold text-text-primary">
          {formatYearMonth(view)}
        </p>
        <button type="button" aria-label="下個月" className={navButton} onClick={() => setActiveYmd(addMonthsToYmd(activeYmd, 1))}>
          ›
        </button>
      </div>
      <table ref={gridRef} role="grid" aria-labelledby={titleId} className="mt-2 border-collapse" onKeyDown={handleGridKeyDown}>
        <thead>
          <tr>
            {WEEKDAY_LABELS.map((label) => (
              <th key={label} scope="col" abbr={`星期${label}`} className="h-8 w-10 text-base font-normal text-text-secondary">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]?.ymd}>
              {week.map((day) => {
                const isToday = day.ymd === today
                const isSelected = day.ymd === value
                // 今天與已選寫進按鈕名稱：讀屏聚焦在按鈕上時通常不唸祖先 gridcell 的 aria-selected
                const label = `${formatFullDate(day.ymd)}${isToday ? '，今天' : ''}${isSelected ? '，已選取' : ''}`
                return (
                  <td key={day.ymd} role="gridcell" aria-selected={isSelected} className="p-0.5">
                    <button
                      type="button"
                      data-ymd={day.ymd}
                      tabIndex={day.ymd === activeYmd ? 0 : -1}
                      aria-label={label}
                      className={dayButton({ selected: isSelected, inMonth: day.inMonth, today: isToday })}
                      onClick={() => {
                        setActiveYmd(day.ymd)
                        onSelect(day.ymd)
                      }}
                    >
                      {day.day}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex gap-2">
        <button type="button" className={shortcutButton} onClick={() => onSelect(today)}>
          今天
        </button>
        <button type="button" className={shortcutButton} onClick={() => onSelect(addDays(today, -1))}>
          昨天
        </button>
      </div>
    </div>
  )
}
