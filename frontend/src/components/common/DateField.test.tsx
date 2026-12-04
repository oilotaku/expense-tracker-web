import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DateField } from './DateField'

const CAN_HOVER_QUERY = '(min-width: 48rem) and (hover: hover)'

function stubCanHover(canHover: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((media: string) => ({
      matches: media === CAN_HOVER_QUERY ? canHover : false,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  )
}

function Harness({ initial, onChange }: { initial: string; onChange: (v: string) => void }): ReactNode {
  const [value, setValue] = useState(initial)
  return (
    <DateField
      label="日期"
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
    />
  )
}

function setup(initial = '2026-12-04') {
  const onChange = vi.fn()
  const onParentKeyDown = vi.fn()
  render(
    <div onKeyDown={onParentKeyDown}>
      <Harness initial={initial} onChange={onChange} />
      <button type="button">外面</button>
    </div>,
  )
  const input = screen.getByLabelText('日期') as HTMLInputElement
  return { onChange, onParentKeyDown, input }
}

describe('DateField', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T04:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  describe('觸控裝置', () => {
    it('S140-12 只有內建日期欄：沒有「選擇日期」按鈕，點欄位不出現網站月曆', () => {
      stubCanHover(false)
      const { input } = setup()
      expect(input).toHaveAttribute('type', 'date')
      expect(input).toHaveValue('2026-12-04')
      expect(screen.queryByRole('button', { name: '選擇日期' })).not.toBeInTheDocument()
      fireEvent.click(input)
      expect(screen.queryByRole('grid')).not.toBeInTheDocument()
    })
  })

  describe('有滑鼠的電腦', () => {
    beforeEach(() => stubCanHover(true))

    it('disabled 時日期欄與「選擇日期」按鈕都停用，點欄位不開月曆', () => {
      render(<DateField label="起算日" value="2026-12-04" onChange={() => {}} disabled />)
      const input = screen.getByLabelText('起算日')
      expect(input).toBeDisabled()
      expect(screen.getByRole('button', { name: '選擇起算日' })).toBeDisabled()
      fireEvent.click(input)
      expect(screen.queryByRole('grid')).not.toBeInTheDocument()
    })

    it('月曆開著時被停用，之後重新啟用不會自己再打開', () => {
      function Toggle({ disabled }: { disabled: boolean }): ReactNode {
        return <DateField label="起算日" value="2026-12-04" onChange={() => {}} disabled={disabled} />
      }
      const { rerender } = render(<Toggle disabled={false} />)
      fireEvent.click(screen.getByRole('button', { name: '選擇起算日' }))
      expect(screen.getByRole('grid')).toBeInTheDocument()
      rerender(<Toggle disabled />)
      expect(screen.queryByRole('grid')).not.toBeInTheDocument()
      rerender(<Toggle disabled={false} />)
      expect(screen.queryByRole('grid')).not.toBeInTheDocument()
    })

    it('按鈕名稱帶欄位名稱，同一個表單有兩個日期欄時分得出來', () => {
      render(
        <>
          <DateField label="日期" value="2026-12-04" onChange={() => {}} />
          <DateField label="起算日" value="2026-12-04" onChange={() => {}} />
        </>,
      )
      expect(screen.getByRole('button', { name: '選擇日期' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '選擇起算日' })).toBeInTheDocument()
    })

    it('ref 指到內建日期欄（react-hook-form 驗證失敗時用來聚焦）', () => {
      let element: HTMLInputElement | null = null
      render(<DateField label="日期" value="" onChange={() => {}} ref={(el) => { element = el }} />)
      expect(element).toBe(screen.getByLabelText('日期'))
    })

    it('S140-10 日期欄旁有「選擇日期」按鈕，關著時 aria-expanded=false', () => {
      setup()
      expect(screen.getByRole('button', { name: '選擇日期' })).toHaveAttribute('aria-expanded', 'false')
    })

    it('S140-01 點日期欄跳出月曆，顯示 2026年12月且 4 號已選；焦點留在日期欄可繼續打字', () => {
      const { input } = setup()
      act(() => input.focus())
      fireEvent.click(input)

      expect(screen.getByRole('grid', { name: '2026年12月' })).toBeInTheDocument()
      const selected = screen.getByRole('button', { name: '2026年12月4日星期五，今天，已選取' })
      expect(selected.closest('[role="gridcell"]')).toHaveAttribute('aria-selected', 'true')
      expect(input).toHaveFocus()
      expect(screen.getByRole('button', { name: '選擇日期' })).toHaveAttribute('aria-expanded', 'true')
    })

    it('月曆開著時外層標記 data-dialog-esc-guard（讓 Dialog 的 Esc 只關月曆），關掉後移除', () => {
      const { input } = setup()
      fireEvent.click(input)
      expect(input.closest('[data-dialog-esc-guard]')).not.toBeNull()
      fireEvent.click(screen.getByRole('button', { name: '選擇日期' }))
      expect(input.closest('[data-dialog-esc-guard]')).toBeNull()
    })

    it('按「選擇日期」打開時焦點移到已選日', () => {
      setup()
      fireEvent.click(screen.getByRole('button', { name: '選擇日期' }))
      expect(screen.getByRole('button', { name: '2026年12月4日星期五，今天，已選取' })).toHaveFocus()
    })

    it('點某一天：填入該日、關閉月曆、焦點回日期欄', () => {
      const { input, onChange } = setup()
      fireEvent.click(input)
      fireEvent.click(screen.getByRole('button', { name: '2026年12月1日星期二' }))

      expect(onChange).toHaveBeenCalledWith('2026-12-01')
      expect(input).toHaveValue('2026-12-01')
      expect(screen.queryByRole('grid')).not.toBeInTheDocument()
      expect(input).toHaveFocus()
    })

    it('S140-05 按「昨天」填入台灣時間的昨天並關閉', () => {
      const { input, onChange } = setup('2026-11-20')
      fireEvent.click(input)
      fireEvent.click(screen.getByRole('button', { name: '昨天' }))
      expect(onChange).toHaveBeenCalledWith('2026-12-03')
      expect(screen.queryByRole('grid')).not.toBeInTheDocument()
    })

    it('S140-06 月曆開著時在欄位打字，月曆跳到打的那一天', () => {
      const { input, onChange } = setup()
      fireEvent.click(input)
      fireEvent.change(input, { target: { value: '2026-10-05' } })

      expect(onChange).toHaveBeenCalledWith('2026-10-05')
      expect(screen.getByRole('grid', { name: '2026年10月' })).toBeInTheDocument()
      const fifth = screen.getByRole('button', { name: '2026年10月5日星期一，已選取' })
      expect(fifth.closest('[role="gridcell"]')).toHaveAttribute('aria-selected', 'true')
    })

    it('S140-07 Alt+↓ 打開、→ 兩下、Enter：選到往後兩天，關閉，焦點回日期欄', () => {
      const { input, onChange } = setup()
      act(() => input.focus())
      fireEvent.keyDown(input, { key: 'ArrowDown', altKey: true })
      expect(screen.getByRole('button', { name: '2026年12月4日星期五，今天，已選取' })).toHaveFocus()

      fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
      fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
      fireEvent.keyDown(document.activeElement as Element, { key: 'Enter' })

      expect(onChange).toHaveBeenCalledWith('2026-12-06')
      expect(screen.queryByRole('grid')).not.toBeInTheDocument()
      expect(input).toHaveFocus()
    })

    it('S140-08 Esc 只關月曆：值不變、焦點回日期欄、按鍵事件不往外傳', () => {
      const { input, onChange, onParentKeyDown } = setup()
      fireEvent.click(screen.getByRole('button', { name: '選擇日期' }))
      fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })

      expect(screen.queryByRole('grid')).not.toBeInTheDocument()
      expect(onChange).not.toHaveBeenCalled()
      expect(input).toHaveValue('2026-12-04')
      expect(input).toHaveFocus()
      expect(onParentKeyDown).not.toHaveBeenCalled()
    })

    it('月曆關著時 Esc 照常往外傳（讓外層 Dialog 處理）', () => {
      const { input, onParentKeyDown } = setup()
      fireEvent.keyDown(input, { key: 'Escape' })
      expect(onParentKeyDown).toHaveBeenCalled()
    })

    it('S140-09 點月曆外面：關閉，日期不變', () => {
      const { input, onChange } = setup()
      fireEvent.click(input)
      fireEvent.pointerDown(screen.getByRole('button', { name: '外面' }))

      expect(screen.queryByRole('grid')).not.toBeInTheDocument()
      expect(onChange).not.toHaveBeenCalled()
      expect(input).toHaveValue('2026-12-04')
    })

    it('焦點移到整組以外（Tab 到下一個欄位）時關閉', () => {
      setup()
      fireEvent.click(screen.getByRole('button', { name: '選擇日期' }))
      const day = document.activeElement as Element
      fireEvent.blur(day, { relatedTarget: screen.getByRole('button', { name: '外面' }) })
      expect(screen.queryByRole('grid')).not.toBeInTheDocument()
    })
  })
})
