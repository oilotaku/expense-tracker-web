import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CalendarPanel } from './CalendarPanel'

const TODAY = '2026-12-04'

function renderPanel(props: Partial<Parameters<typeof CalendarPanel>[0]> = {}) {
  const onSelect = vi.fn()
  const utils = render(
    <CalendarPanel value="2026-12-04" today={TODAY} onSelect={onSelect} {...props} />,
  )
  return { onSelect, ...utils }
}

function cellOf(name: string): HTMLElement {
  const button = screen.getByRole('button', { name })
  const cell = button.closest('[role="gridcell"]')
  if (!(cell instanceof HTMLElement)) throw new Error(`找不到 ${name} 的 gridcell`)
  return cell
}

describe('CalendarPanel', () => {
  it('S140-01 顯示欄位日期所在月份，該日標示為已選', () => {
    renderPanel()
    const grid = screen.getByRole('grid', { name: '2026 年 12 月' })
    expect(grid).toBeInTheDocument()
    expect(cellOf('2026 年 12 月 4 日 星期五，今天')).toHaveAttribute('aria-selected', 'true')
    expect(cellOf('2026 年 12 月 3 日 星期四')).toHaveAttribute('aria-selected', 'false')
  })

  it('欄位空白時顯示本月，沒有已選的日子', () => {
    renderPanel({ value: '' })
    expect(screen.getByRole('grid', { name: '2026 年 12 月' })).toBeInTheDocument()
    expect(screen.queryAllByRole('gridcell', { selected: true })).toHaveLength(0)
  })

  it('S140-04 2027 年 1 月按「上個月」換到 2026 年 12 月，點 31 號選到 2026-12-31', () => {
    const { onSelect } = renderPanel({ value: '2027-01-15' })
    expect(screen.getByRole('grid', { name: '2027 年 1 月' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '上個月' }))
    const grid = screen.getByRole('grid', { name: '2026 年 12 月' })
    fireEvent.click(within(grid).getByRole('button', { name: '2026 年 12 月 31 日 星期四' }))

    expect(onSelect).toHaveBeenCalledWith('2026-12-31')
  })

  it('「下個月」從 12 月跨到隔年 1 月', () => {
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: '下個月' }))
    expect(screen.getByRole('grid', { name: '2027 年 1 月' })).toBeInTheDocument()
  })

  it('S140-05 按「昨天」選到台灣時間的昨天，按「今天」選到今天', () => {
    const { onSelect } = renderPanel({ value: '2026-11-20' })
    fireEvent.click(screen.getByRole('button', { name: '昨天' }))
    expect(onSelect).toHaveBeenLastCalledWith('2026-12-03')
    fireEvent.click(screen.getByRole('button', { name: '今天' }))
    expect(onSelect).toHaveBeenLastCalledWith('2026-12-04')
  })

  it('S140-06 值從外部改變（在欄位打字）時，月曆跳到該月並標示該日', () => {
    const { rerender, onSelect } = renderPanel()
    rerender(<CalendarPanel value="2026-10-05" today={TODAY} onSelect={onSelect} />)
    expect(screen.getByRole('grid', { name: '2026 年 10 月' })).toBeInTheDocument()
    expect(cellOf('2026 年 10 月 5 日 星期一')).toHaveAttribute('aria-selected', 'true')
  })

  it('S140-07 autoFocus 時焦點在已選日，→ 兩下再 Enter 選到往後兩天', () => {
    const { onSelect } = renderPanel({ autoFocus: true })
    const selected = screen.getByRole('button', { name: '2026 年 12 月 4 日 星期五，今天' })
    expect(selected).toHaveFocus()

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
    expect(screen.getByRole('button', { name: '2026 年 12 月 6 日 星期日' })).toHaveFocus()

    fireEvent.keyDown(document.activeElement as Element, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith('2026-12-06')
  })

  it('↑↓ 前後一週、PageUp／PageDown 前後一個月（跨月時月份標題跟著換）、Home／End 到週日／週六', () => {
    renderPanel({ autoFocus: true })
    const press = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key })

    press('ArrowDown')
    expect(screen.getByRole('button', { name: '2026 年 12 月 11 日 星期五' })).toHaveFocus()
    press('ArrowUp')
    press('ArrowUp')
    expect(screen.getByRole('button', { name: '2026 年 11 月 27 日 星期五' })).toHaveFocus()
    expect(screen.getByRole('grid', { name: '2026 年 11 月' })).toBeInTheDocument()

    press('PageDown')
    press('PageDown')
    expect(screen.getByRole('button', { name: '2027 年 1 月 27 日 星期三' })).toHaveFocus()
    expect(screen.getByRole('grid', { name: '2027 年 1 月' })).toBeInTheDocument()

    press('Home')
    expect(screen.getByRole('button', { name: '2027 年 1 月 24 日 星期日' })).toHaveFocus()
    press('End')
    expect(screen.getByRole('button', { name: '2027 年 1 月 30 日 星期六' })).toHaveFocus()
    press('PageUp')
    expect(screen.getByRole('button', { name: '2026 年 12 月 30 日 星期三' })).toHaveFocus()
  })

  it('S140-10 只有一個日期格在 Tab 順序中，今天的名稱含「今天」，月份標題會播報', () => {
    renderPanel({ value: '2026-12-10' })
    const tabbable = within(screen.getByRole('grid')).getAllByRole('button').filter((b) => b.tabIndex === 0)
    expect(tabbable).toHaveLength(1)
    expect(tabbable[0]).toHaveAccessibleName('2026 年 12 月 10 日 星期四')
    expect(screen.getByRole('button', { name: '2026 年 12 月 4 日 星期五，今天' })).toBeInTheDocument()
    expect(screen.getByText('2026 年 12 月')).toHaveAttribute('aria-live', 'polite')
  })
})
