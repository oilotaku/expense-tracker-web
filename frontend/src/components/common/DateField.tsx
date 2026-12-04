'use client'

import { cva } from 'class-variance-authority'
import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useCanHover } from '@/hooks/useBreakpoint'
import { todayYmd } from '@/utils/calendar'
import { CalendarPanel } from './CalendarPanel'

export interface DateFieldProps {
  label: string
  /** `YYYY-MM-DD`（內建日期欄的原生格式，→ FE-043） */
  value: string
  onChange: (ymd: string) => void
  onBlur?: () => void
  error?: string
  id?: string
  name?: string
  disabled?: boolean
}

// closed：關閉；open：滑鼠點日期欄打開（焦點留在欄位可打字）；open-focus：按鈕或 Alt+↓ 打開（焦點移到已選日）
type OpenState = 'closed' | 'open' | 'open-focus'

const dateInput = cva('min-h-11 w-full rounded-md border border-border bg-surface px-3 text-text-primary', {
  variants: {
    // 電腦上隱藏瀏覽器的小月曆圖示，避免出現兩種月曆；右側留位置給「選擇日期」按鈕
    withPicker: { true: 'pr-12 [&::-webkit-calendar-picker-indicator]:hidden', false: '' },
  },
})

/**
 * 日期欄（v1.4.0）：底下一律是內建 `<input type="date">`（→ FE-043，可直接打字）。
 * 有滑鼠的電腦（`useCanHover`）再加網站自己的月曆：點欄位、按「選擇日期」或 Alt+↓ 打開，
 * 月曆在欄位正下方展開於版面中（Dialog 內容區會捲動，浮層會被裁切）；觸控裝置維持內建選擇器。
 * 月曆開著時外層帶 `data-dialog-esc-guard`，共用 `<Dialog>` 據此讓 Esc 只關月曆。
 */
export function DateField({ label, value, onChange, onBlur, error, id, name, disabled = false }: DateFieldProps): ReactNode {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const panelId = `${inputId}-calendar`
  const errorId = `${inputId}-error`
  const canHover = useCanHover()
  const wrapperRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [openState, setOpenState] = useState<OpenState>('closed')
  const open = canHover && !disabled && openState !== 'closed'

  // 點整組以外的地方就關閉（日期不變）
  useEffect(() => {
    if (!open) return
    function handlePointerDown(event: PointerEvent): void {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpenState('closed')
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [open])

  function close(returnFocus: boolean): void {
    setOpenState('closed')
    if (returnFocus) inputRef.current?.focus()
  }

  function focusActiveDay(): void {
    wrapperRef.current?.querySelector<HTMLButtonElement>('[role="grid"] button[tabindex="0"]')?.focus()
  }

  function handleSelect(ymd: string): void {
    onChange(ymd)
    close(true)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (!canHover) return
    if (event.key === 'Escape' && open) {
      event.stopPropagation()
      close(true)
      return
    }
    if (event.key === 'ArrowDown' && event.altKey && event.target === inputRef.current) {
      event.preventDefault() // 不開瀏覽器內建選擇器
      if (open) focusActiveDay()
      else setOpenState('open-focus')
    }
  }

  // 焦點移到整組以外（Tab 到下一個欄位）就關閉；relatedTarget 為 null 的情況交給 pointerdown 處理
  function handleBlur(event: FocusEvent<HTMLDivElement>): void {
    const next = event.relatedTarget
    if (open && next instanceof Node && !wrapperRef.current?.contains(next)) setOpenState('closed')
  }

  function handleInputClick(event: MouseEvent<HTMLInputElement>): void {
    event.preventDefault() // 部分瀏覽器點欄位會開內建選擇器，只留網站月曆
    if (!open) setOpenState('open')
  }

  return (
    <div
      ref={wrapperRef}
      className="flex flex-col gap-1"
      data-dialog-esc-guard={open ? '' : undefined}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
    >
      <label htmlFor={inputId} className="text-sm text-text-secondary">
        {label}
      </label>
      <div className="relative">
        <input
          ref={inputRef}
          id={inputId}
          name={name}
          type="date"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          onClick={canHover ? handleInputClick : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={dateInput({ withPicker: canHover })}
        />
        {canHover && (
          <button
            type="button"
            aria-label="選擇日期"
            aria-expanded={open}
            disabled={disabled}
            aria-controls={open ? panelId : undefined}
            onClick={() => (open ? close(true) : setOpenState('open-focus'))}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-md text-text-secondary hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600"
          >
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="18" rx="2" />
              <path d="M16 2v4M8 2v4M3 10h18" />
            </svg>
          </button>
        )}
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-sm text-danger-500">
          {error}
        </p>
      )}
      {open && (
        <CalendarPanel id={panelId} value={value} today={todayYmd()} onSelect={handleSelect} autoFocus={openState === 'open-focus'} />
      )}
    </div>
  )
}
