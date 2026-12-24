import type { ReactNode } from 'react'
import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useRovingRadio } from './useRovingRadio'

interface HarnessProps {
  initial?: string
  values?: string[]
  onSubmit?: () => void
}

// 與記帳表單相同的結構：一組 role="radio" 的按鈕（再點一次取消）＋群組內另一顆不是選項的按鈕。
function Harness({ initial = '', values = ['a', 'b', 'c'], onSubmit }: HarnessProps): ReactNode {
  const [selected, setSelected] = useState(initial)
  const roving = useRovingRadio({ values, selected, onSelect: setSelected })
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit?.()
      }}
    >
      <div role="radiogroup" aria-label="群組" onKeyDown={roving.onKeyDown}>
        {values.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={selected === value}
            onClick={() => setSelected(selected === value ? '' : value)}
            {...roving.itemProps(value)}
          >
            {value}
          </button>
        ))}
        <button type="button">更多</button>
      </div>
      <button type="submit">儲存</button>
    </form>
  )
}

function radio(name: string): HTMLElement {
  return screen.getByRole('radio', { name })
}

/** 回傳 false 表示 keydown 被 preventDefault。 */
function press(target: HTMLElement, key: string, init: Record<string, unknown> = {}): boolean {
  target.focus()
  return fireEvent.keyDown(target, { key, ...init })
}

describe('useRovingRadio', () => {
  it('S170-11 沒選時 Tab 停駐點是第一個選項，其餘不在 Tab 順序中', () => {
    render(<Harness />)
    expect(radio('a')).toHaveAttribute('tabindex', '0')
    expect(radio('b')).toHaveAttribute('tabindex', '-1')
    expect(radio('c')).toHaveAttribute('tabindex', '-1')
  })

  it('S170-11 已選時 Tab 停駐點是已選的那個', () => {
    render(<Harness initial="b" />)
    expect(radio('a')).toHaveAttribute('tabindex', '-1')
    expect(radio('b')).toHaveAttribute('tabindex', '0')
  })

  it('已選的值不在畫面上的選項內時，Tab 停駐點退回第一個', () => {
    render(<Harness initial="zzz" />)
    expect(radio('a')).toHaveAttribute('tabindex', '0')
  })

  it('S170-11 → 與 ↓ 移到下一個選項並選取，焦點跟著移過去', () => {
    render(<Harness />)
    expect(press(radio('a'), 'ArrowRight')).toBe(false)
    expect(radio('b')).toHaveAttribute('aria-checked', 'true')
    expect(document.activeElement).toBe(radio('b'))
    press(radio('b'), 'ArrowDown')
    expect(radio('c')).toHaveAttribute('aria-checked', 'true')
    expect(document.activeElement).toBe(radio('c'))
    expect(radio('c')).toHaveAttribute('tabindex', '0')
    expect(radio('b')).toHaveAttribute('tabindex', '-1')
  })

  it('S170-12 ← 與 ↑ 往前；到頭會繞回另一端', () => {
    render(<Harness initial="a" />)
    press(radio('a'), 'ArrowLeft')
    expect(radio('c')).toHaveAttribute('aria-checked', 'true')
    expect(document.activeElement).toBe(radio('c'))
    press(radio('c'), 'ArrowRight')
    expect(radio('a')).toHaveAttribute('aria-checked', 'true')
    press(radio('a'), 'ArrowUp')
    expect(radio('c')).toHaveAttribute('aria-checked', 'true')
  })

  it('焦點在群組內不是選項的按鈕上時，方向鍵不處理', () => {
    render(<Harness initial="a" />)
    expect(press(screen.getByRole('button', { name: '更多' }), 'ArrowRight')).toBe(true)
    expect(radio('a')).toHaveAttribute('aria-checked', 'true')
  })

  it('按住 Ctrl／Meta／Alt／Shift 的方向鍵不處理（例：Alt+← 是瀏覽器的上一頁）', () => {
    render(<Harness initial="a" />)
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey']) {
      expect(press(radio('a'), 'ArrowRight', { [modifier]: true })).toBe(true)
    }
    expect(radio('a')).toHaveAttribute('aria-checked', 'true')
  })

  it('S170-11 在選項上按 Enter：送出所在的表單，不當成點那顆按鈕', () => {
    const onSubmit = vi.fn()
    render(<Harness initial="b" onSubmit={onSubmit} />)
    expect(press(radio('b'), 'Enter')).toBe(false)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(radio('b')).toHaveAttribute('aria-checked', 'true')
  })

  it('S170-11 在選項上按住 Enter 不放（自動重複）：不送出', () => {
    const onSubmit = vi.fn()
    render(<Harness initial="b" onSubmit={onSubmit} />)
    expect(fireEvent.keyDown(radio('b'), { key: 'Enter', repeat: true })).toBe(false)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('S170-11 空白鍵不攔下（交給按鈕本身：選取或取消）', () => {
    render(<Harness initial="b" />)
    expect(press(radio('b'), ' ')).toBe(true)
  })

  it('只有一個選項時方向鍵不改變選取', () => {
    render(<Harness values={['a']} initial="a" />)
    press(radio('a'), 'ArrowRight')
    expect(radio('a')).toHaveAttribute('aria-checked', 'true')
    expect(document.activeElement).toBe(radio('a'))
  })
})
