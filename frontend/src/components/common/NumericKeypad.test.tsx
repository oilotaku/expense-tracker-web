import type { ReactNode } from 'react'
import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NumericKeypad } from './NumericKeypad'

// NumericKeypad 用 motion.div 包 PIN 圓點列做 shake 動畫，jsdom 不會真的跑動畫；這裡把 motion.div
// 換成轉發 props 的純 div，並把 animate 序列化進 data-animate 屬性，讓測試能斷言「有沒有 shake」
// 而不依賴真實動畫幀（同 Toaster.test.tsx 的 mock 手法）。
vi.mock('motion/react', async () => {
  const React = await import('react')
  const MockMotionDiv = React.forwardRef<HTMLDivElement, Record<string, unknown>>((props, ref) => {
    const { animate, transition, initial, exit, ...rest } = props
    void transition
    void initial
    void exit
    return <div ref={ref} data-animate={JSON.stringify(animate)} {...rest} />
  })
  MockMotionDiv.displayName = 'MockMotionDiv'
  return { motion: { div: MockMotionDiv } }
})

// 依賴 useReducedMotion()，jsdom 預設沒有 matchMedia，需手動 stub（同 Dialog.test.tsx 的作法）。
function stubMatchMedia(matches: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((media: string) => ({
      matches,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

function ControlledPin({
  onComplete,
  autoComplete = 'current-password',
  error,
}: {
  onComplete?: (value: string) => void
  autoComplete?: 'current-password' | 'new-password'
  error?: boolean
}): ReactNode {
  const [value, setValue] = useState('')
  return (
    <NumericKeypad
      mode="pin"
      value={value}
      onChange={setValue}
      onComplete={onComplete}
      autoComplete={autoComplete}
      error={error}
    />
  )
}

function ControlledAmount({
  onComplete,
  onValue,
}: {
  onComplete?: (value: string) => void
  /** 觀察對外送出的金額（計算機測試用）。 */
  onValue?: (value: string) => void
}): ReactNode {
  const [value, setValue] = useState('')
  return (
    <>
      <NumericKeypad
        mode="amount"
        value={value}
        onChange={(next) => {
          setValue(next)
          onValue?.(next)
        }}
        onComplete={onComplete}
      />
      <button type="button" onClick={() => setValue('')}>
        重設
      </button>
    </>
  )
}

describe('NumericKeypad', () => {
  describe('mode="pin"', () => {
    it('預設 render 出可見的原生 input 與 3x4 鍵盤', () => {
      stubMatchMedia(false)
      render(<ControlledPin />)
      expect(screen.getByRole('group', { name: 'PIN 輸入' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '數字 5' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '刪除' })).toBeInTheDocument()
    })

    it('input 真實可見、非 readOnly（→ §5.2/§5.3 autofill 決議，2026-09-04）', () => {
      stubMatchMedia(false)
      render(<ControlledPin />)
      const input = screen.getByLabelText('PIN')
      expect(input).toBeVisible()
      expect(input).not.toHaveAttribute('readonly')
      expect(input).toHaveAttribute('type', 'password')
      expect(input).toHaveAttribute('inputmode', 'numeric')
    })

    it('autoComplete="current-password" 用於登入情境，正確傳遞到 input', () => {
      stubMatchMedia(false)
      render(<ControlledPin autoComplete="current-password" />)
      expect(screen.getByLabelText('PIN')).toHaveAttribute('autocomplete', 'current-password')
    })

    it('autoComplete="new-password" 用於設定/變更 PIN 情境，正確傳遞到 input', () => {
      stubMatchMedia(false)
      render(<ControlledPin autoComplete="new-password" />)
      expect(screen.getByLabelText('PIN')).toHaveAttribute('autocomplete', 'new-password')
    })

    it('點擊數字鍵輸入滿 6 碼時自動觸發 onComplete，不需要「完成」鍵', () => {
      stubMatchMedia(false)
      const onComplete = vi.fn()
      render(<ControlledPin onComplete={onComplete} />)
      for (const digit of ['1', '2', '3', '4', '5', '6']) {
        fireEvent.click(screen.getByRole('button', { name: `數字 ${digit}` }))
      }
      expect(onComplete).toHaveBeenCalledExactlyOnceWith('123456')
      expect(screen.queryByRole('button', { name: '完成' })).not.toBeInTheDocument()
    })

    it('未滿 6 碼時不觸發 onComplete', () => {
      stubMatchMedia(false)
      const onComplete = vi.fn()
      render(<ControlledPin onComplete={onComplete} />)
      for (const digit of ['1', '2', '3']) {
        fireEvent.click(screen.getByRole('button', { name: `數字 ${digit}` }))
      }
      expect(onComplete).not.toHaveBeenCalled()
      expect(screen.getByLabelText('PIN')).toHaveValue('123')
    })

    it('aria-live 進度只宣告位數，不朗讀實際數字', () => {
      stubMatchMedia(false)
      render(<ControlledPin />)
      fireEvent.click(screen.getByRole('button', { name: '數字 1' }))
      expect(screen.getByText('已輸入 1 位，共 6 位')).toBeInTheDocument()
    })

    it('長按刪除鍵清空全部輸入', () => {
      vi.useFakeTimers()
      stubMatchMedia(false)
      render(<ControlledPin />)
      fireEvent.click(screen.getByRole('button', { name: '數字 1' }))
      fireEvent.click(screen.getByRole('button', { name: '數字 2' }))
      expect(screen.getByLabelText('PIN')).toHaveValue('12')

      const backspace = screen.getByRole('button', { name: '刪除' })
      fireEvent.pointerDown(backspace)
      vi.advanceTimersByTime(600)
      fireEvent.pointerUp(backspace)
      expect(screen.getByLabelText('PIN')).toHaveValue('')
      vi.useRealTimers()
    })

    it('模擬密碼管理員 autofill（原生 input 事件）同步更新元件內部 state', () => {
      stubMatchMedia(false)
      render(<ControlledPin />)
      const input = screen.getByLabelText('PIN') as HTMLInputElement
      // 密碼管理員 autofill 不會經過自訂鍵盤按鈕，而是直接改 input 的原生 value 再 dispatch
      // 'input' event（→ §5.2 決議：無論輸入來源為何都走同一條 input change handler）。
      fireEvent.input(input, { target: { value: '998877' } })
      expect(input).toHaveValue('998877')
      expect(screen.getByText('已輸入 6 位，共 6 位')).toBeInTheDocument()
    })

    it('prefers-reduced-motion 關閉時，錯誤回饋走 shake 動畫、不顯示文字提示', () => {
      stubMatchMedia(false)
      render(<ControlledPin error />)
      const shakeContainer = screen.getByLabelText('PIN').parentElement
      expect(shakeContainer).toHaveAttribute('data-animate', JSON.stringify({ x: [0, -8, 8, -8, 8, 0] }))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('prefers-reduced-motion 開啟時，錯誤回饋改為文字提示、不做位移動畫', () => {
      stubMatchMedia(true)
      render(<ControlledPin error />)
      const shakeContainer = screen.getByLabelText('PIN').parentElement
      expect(shakeContainer).toHaveAttribute('data-animate', JSON.stringify({ x: 0 }))
      expect(screen.getByRole('alert')).toHaveTextContent('PIN 錯誤')
    })

    it('disabled 時鍵盤按鍵停用', () => {
      stubMatchMedia(false)
      render(
        <NumericKeypad mode="pin" value="" onChange={() => {}} autoComplete="current-password" disabled />,
      )
      expect(screen.getByRole('button', { name: '數字 1' })).toBeDisabled()
      expect(screen.getByLabelText('PIN')).toBeDisabled()
    })
  })

  describe('mode="amount"', () => {
    it('input 維持 readOnly + inputMode="none"，不受 PIN autofill 決議影響', () => {
      stubMatchMedia(false)
      render(<ControlledAmount />)
      const input = screen.getByLabelText('金額')
      expect(input).toHaveAttribute('readonly')
      expect(input).toHaveAttribute('inputmode', 'none')
      expect(input).toHaveAttribute('type', 'text')
      expect(input).toHaveAttribute('autocomplete', 'off')
    })

    it('鍵盤含小數點鍵；有給 onComplete 時才顯示「完成」全寬按鍵', () => {
      stubMatchMedia(false)
      render(<ControlledAmount onComplete={vi.fn()} />)
      expect(screen.getByRole('button', { name: '小數點' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: '完成' })).toBeInTheDocument()
    })

    it('沒給 onComplete（例：交易表單自己有儲存鈕）時不顯示「完成」鍵', () => {
      stubMatchMedia(false)
      render(<ControlledAmount />)
      expect(screen.queryByRole('button', { name: '完成' })).not.toBeInTheDocument()
    })

    it('輸入數字後不會自動送出，需點擊「完成」才觸發 onComplete', () => {
      stubMatchMedia(false)
      const onComplete = vi.fn()
      render(<ControlledAmount onComplete={onComplete} />)
      fireEvent.click(screen.getByRole('button', { name: '數字 1' }))
      fireEvent.click(screen.getByRole('button', { name: '數字 2' }))
      fireEvent.click(screen.getByRole('button', { name: '小數點' }))
      fireEvent.click(screen.getByRole('button', { name: '數字 5' }))
      expect(onComplete).not.toHaveBeenCalled()
      expect(screen.getByLabelText('金額')).toHaveValue('12.5')

      fireEvent.click(screen.getByRole('button', { name: '完成' }))
      expect(onComplete).toHaveBeenCalledExactlyOnceWith('12.5')
    })

    it('小數點只能輸入一次', () => {
      stubMatchMedia(false)
      render(<ControlledAmount />)
      fireEvent.click(screen.getByRole('button', { name: '數字 1' }))
      fireEvent.click(screen.getByRole('button', { name: '小數點' }))
      fireEvent.click(screen.getByRole('button', { name: '小數點' }))
      fireEvent.click(screen.getByRole('button', { name: '數字 5' }))
      expect(screen.getByLabelText('金額')).toHaveValue('1.5')
    })

    it('刪除鍵可逐位刪除', () => {
      stubMatchMedia(false)
      render(<ControlledAmount />)
      fireEvent.click(screen.getByRole('button', { name: '數字 1' }))
      fireEvent.click(screen.getByRole('button', { name: '數字 2' }))
      fireEvent.click(screen.getByRole('button', { name: '刪除' }))
      expect(screen.getByLabelText('金額')).toHaveValue('1')
    })

    it('空值時「完成」鍵停用（邊界情境）', () => {
      stubMatchMedia(false)
      render(<ControlledAmount onComplete={vi.fn()} />)
      expect(screen.getByRole('button', { name: '完成' })).toBeDisabled()
    })
  })

  // 2026-09-29 使用者要求：記帳時可以直接在金額鍵盤上算「120+35」。輸入框顯示算式，
  // 對外的 value 永遠是算好的金額。
  describe('mode="amount" 計算機', () => {
    function click(name: string): void {
      fireEvent.click(screen.getByRole('button', { name }))
    }

    function typeDigits(digits: string): void {
      for (const digit of digits) click(`數字 ${digit}`)
    }

    it('120 + 35：輸入框顯示算式、下方預覽 = 155、onChange 收到 155', () => {
      stubMatchMedia(false)
      const onValue = vi.fn()
      render(<ControlledAmount onValue={onValue} />)
      typeDigits('120')
      click('加')
      typeDigits('35')
      expect(screen.getByLabelText('金額')).toHaveValue('120+35')
      expect(screen.getByText('= 155')).toBeInTheDocument()
      expect(onValue).toHaveBeenLastCalledWith('155')
    })

    it('先乘除後加減：2 + 3 × 4 = 14', () => {
      stubMatchMedia(false)
      const onValue = vi.fn()
      render(<ControlledAmount onValue={onValue} />)
      typeDigits('2')
      click('加')
      typeDigits('3')
      click('乘')
      typeDigits('4')
      expect(onValue).toHaveBeenLastCalledWith('14')
    })

    it('按「=」把算式收斂成結果，「=」鍵隨之消失', () => {
      stubMatchMedia(false)
      render(<ControlledAmount />)
      typeDigits('120')
      click('加')
      typeDigits('35')
      click('等於')
      expect(screen.getByLabelText('金額')).toHaveValue('155')
      expect(screen.queryByRole('button', { name: '等於' })).not.toBeInTheDocument()
    })

    it('算式結尾多一個運算子時，以前面算好的值送出；連按運算子取後者', () => {
      stubMatchMedia(false)
      const onValue = vi.fn()
      render(<ControlledAmount onValue={onValue} />)
      typeDigits('12')
      click('加')
      expect(onValue).toHaveBeenLastCalledWith('12')
      click('乘')
      expect(screen.getByLabelText('金額')).toHaveValue('12×')
    })

    it('小數點以目前正在輸入的數字為準：1.5 + 2.5 = 4', () => {
      stubMatchMedia(false)
      const onValue = vi.fn()
      render(<ControlledAmount onValue={onValue} />)
      typeDigits('1')
      click('小數點')
      typeDigits('5')
      click('加')
      typeDigits('2')
      click('小數點')
      typeDigits('5')
      expect(screen.getByLabelText('金額')).toHaveValue('1.5+2.5')
      expect(onValue).toHaveBeenLastCalledWith('4')
    })

    it('除以 0 或算出非正數時預覽顯示 —、onChange 收到空字串（交由表單驗證擋下）', () => {
      stubMatchMedia(false)
      const onValue = vi.fn()
      render(<ControlledAmount onValue={onValue} />)
      typeDigits('5')
      click('除')
      typeDigits('0')
      expect(screen.getByText('= —')).toBeInTheDocument()
      expect(onValue).toHaveBeenLastCalledWith('')
      expect(screen.getByRole('button', { name: '等於' })).toBeDisabled()
    })

    it('刪除鍵刪掉運算子後回到純數字', () => {
      stubMatchMedia(false)
      const onValue = vi.fn()
      render(<ControlledAmount onValue={onValue} />)
      typeDigits('12')
      click('加')
      click('刪除')
      expect(screen.getByLabelText('金額')).toHaveValue('12')
      expect(onValue).toHaveBeenLastCalledWith('12')
    })

    it('父層把 value 清空（表單 reset）時，算式也一起清空', () => {
      stubMatchMedia(false)
      render(<ControlledAmount />)
      typeDigits('12')
      click('加')
      typeDigits('3')
      fireEvent.click(screen.getByRole('button', { name: '重設' }))
      expect(screen.getByLabelText('金額')).toHaveValue('')
      expect(screen.queryByRole('button', { name: '等於' })).not.toBeInTheDocument()
    })
  })

  // v1.7.0：金額欄維持 readOnly，由元件接實體鍵盤與貼上（規則與畫面數字鍵相同）。
  describe('mode="amount" 實體鍵盤與貼上', () => {
    // 只讓「有滑鼠或觸控板」的查詢成立，其餘（reduced-motion 等）維持 false。
    function stubFinePointer(fine: boolean): void {
      vi.stubGlobal(
        'matchMedia',
        vi.fn().mockImplementation((media: string) => ({
          matches: media.includes('pointer: fine') ? fine : false,
          media,
          addEventListener: () => {},
          removeEventListener: () => {},
        })),
      )
    }

    function amountInput(): HTMLElement {
      return screen.getByLabelText('金額')
    }

    /** 回傳 false 表示 keydown 被元件 preventDefault。 */
    function press(key: string, init: Record<string, unknown> = {}, target: HTMLElement = amountInput()): boolean {
      return fireEvent.keyDown(target, { key, ...init })
    }

    function type(keys: string): void {
      for (const key of keys) press(key)
    }

    function paste(text: string): void {
      fireEvent.paste(amountInput(), { clipboardData: { getData: () => text } })
    }

    function renderInForm(submitDisabled = false): { onSubmit: ReturnType<typeof vi.fn>; onValue: ReturnType<typeof vi.fn> } {
      const onSubmit = vi.fn()
      const onValue = vi.fn()
      render(
        <form
          onSubmit={(event) => {
            event.preventDefault()
            onSubmit()
          }}
        >
          <ControlledAmount onValue={onValue} />
          <button type="submit" disabled={submitDisabled}>
            儲存
          </button>
        </form>,
      )
      return { onSubmit, onValue }
    }

    it('S170-01 焦點在金額欄打 1、2、0：欄位顯示 120、onChange 收到 120', () => {
      stubFinePointer(true)
      const onValue = vi.fn()
      render(<ControlledAmount onValue={onValue} />)
      type('120')
      expect(amountInput()).toHaveValue('120')
      expect(onValue).toHaveBeenLastCalledWith('120')
    })

    it('S170-01 數字鍵被元件接手（preventDefault）', () => {
      stubFinePointer(true)
      render(<ControlledAmount />)
      expect(press('1')).toBe(false)
    })

    it('S170-02 12.5 再打小數點不變；Backspace 刪掉最後一位', () => {
      stubFinePointer(true)
      render(<ControlledAmount />)
      type('12.5')
      press('.')
      expect(amountInput()).toHaveValue('12.5')
      press('Backspace')
      expect(amountInput()).toHaveValue('12.')
    })

    it('S170-03 打 120+35*2：欄位顯示 120+35×2、預覽 = 190、onChange 收到 190', () => {
      stubFinePointer(true)
      const onValue = vi.fn()
      render(<ControlledAmount onValue={onValue} />)
      type('120+35*2')
      expect(amountInput()).toHaveValue('120+35×2')
      expect(screen.getByText('= 190')).toBeInTheDocument()
      expect(onValue).toHaveBeenLastCalledWith('190')
    })

    it('S170-03 - / x 對應 − ÷ ×，= 把算式收斂成結果', () => {
      stubFinePointer(true)
      render(<ControlledAmount />)
      type('100-10/2x3')
      expect(amountInput()).toHaveValue('100−10÷2×3')
      press('=')
      expect(amountInput()).toHaveValue('85')
    })

    it('S170-04 有算式時 Enter 先收斂成結果、不送出；再按一次才送出', () => {
      stubFinePointer(true)
      const { onSubmit } = renderInForm()
      type('120+35*2')
      expect(press('Enter')).toBe(false)
      expect(amountInput()).toHaveValue('190')
      expect(onSubmit).not.toHaveBeenCalled()
      press('Enter')
      expect(onSubmit).toHaveBeenCalledTimes(1)
    })

    it('S170-04 按住 Enter 不放（自動重複）：只算出結果，不接著送出', () => {
      stubFinePointer(true)
      const { onSubmit } = renderInForm()
      type('120+35')
      press('Enter')
      expect(press('Enter', { repeat: true })).toBe(false)
      expect(amountInput()).toHaveValue('155')
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('S170-04 沒有算式時 Enter 直接送出一次', () => {
      stubFinePointer(true)
      const { onSubmit } = renderInForm()
      type('120')
      expect(press('Enter')).toBe(false)
      expect(onSubmit).toHaveBeenCalledTimes(1)
    })

    it('S170-04 送出鈕停用中（儲存中）按 Enter 不重複送出', () => {
      stubFinePointer(true)
      const { onSubmit } = renderInForm(true)
      type('120')
      press('Enter')
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('S170-04 算式算不出正數（除以 0）時 Enter 照樣送出，交給表單驗證', () => {
      stubFinePointer(true)
      const { onSubmit, onValue } = renderInForm()
      type('120/0')
      press('Enter')
      expect(amountInput()).toHaveValue('120÷0')
      expect(onValue).toHaveBeenLastCalledWith('')
      expect(onSubmit).toHaveBeenCalledTimes(1)
    })

    it('S170-04 焦點在畫面數字鍵上按 Enter：交給瀏覽器按那顆鍵，不收斂、不送出', () => {
      stubFinePointer(true)
      const { onSubmit } = renderInForm()
      type('1+2')
      expect(press('Enter', {}, screen.getByRole('button', { name: '數字 3' }))).toBe(true)
      expect(amountInput()).toHaveValue('1+2')
      expect(onSubmit).not.toHaveBeenCalled()
    })

    it('S170-06 Delete 清空；Esc 不被攔下（對話框照舊關閉）', () => {
      stubFinePointer(true)
      const onValue = vi.fn()
      render(<ControlledAmount onValue={onValue} />)
      type('120')
      press('Delete')
      expect(amountInput()).toHaveValue('')
      expect(onValue).toHaveBeenLastCalledWith('')
      expect(press('Escape')).toBe(true)
    })

    it('S170-07 貼上 NT$1,234.50 變成 1234.5；貼上 abc 欄位不變', () => {
      stubFinePointer(true)
      const onValue = vi.fn()
      render(<ControlledAmount onValue={onValue} />)
      paste('NT$1,234.50')
      expect(amountInput()).toHaveValue('1234.5')
      expect(onValue).toHaveBeenLastCalledWith('1234.5')
      paste('abc')
      expect(amountInput()).toHaveValue('1234.5')
    })

    it('S170-07 欄位結尾是運算子時貼上的內容接在後面', () => {
      stubFinePointer(true)
      const onValue = vi.fn()
      render(<ControlledAmount onValue={onValue} />)
      type('120+')
      paste('35')
      expect(amountInput()).toHaveValue('120+35')
      expect(onValue).toHaveBeenLastCalledWith('155')
    })

    it('S170-08 字母、中文不會進欄位，也不攔下', () => {
      stubFinePointer(true)
      render(<ControlledAmount />)
      type('12')
      expect(press('a')).toBe(true)
      expect(press('中')).toBe(true)
      expect(amountInput()).toHaveValue('12')
    })

    it('S170-08 按住 Ctrl／Meta／Alt 或輸入法組字中的按鍵不處理（Ctrl+A、Ctrl+C 交給瀏覽器）', () => {
      stubFinePointer(true)
      render(<ControlledAmount />)
      type('12')
      expect(press('a', { ctrlKey: true })).toBe(true)
      expect(press('c', { ctrlKey: true })).toBe(true)
      expect(press('1', { ctrlKey: true })).toBe(true)
      expect(press('1', { metaKey: true })).toBe(true)
      expect(press('1', { altKey: true })).toBe(true)
      expect(press('1', { isComposing: true })).toBe(true)
      expect(amountInput()).toHaveValue('12')
    })

    it('S170-03 按住 Shift 打出的 + 與 *（筆電鍵盤的 Shift+=、Shift+8）照樣是運算子', () => {
      stubFinePointer(true)
      render(<ControlledAmount />)
      type('120')
      expect(press('+', { shiftKey: true })).toBe(false)
      type('35')
      expect(press('*', { shiftKey: true })).toBe(false)
      type('2')
      expect(amountInput()).toHaveValue('120+35×2')
    })

    it('S170-09 鍵盤與畫面數字鍵混用：鍵盤 12、點「數字 3」、鍵盤 4 → 1234', () => {
      stubFinePointer(true)
      render(<ControlledAmount />)
      type('12')
      fireEvent.click(screen.getByRole('button', { name: '數字 3' }))
      type('4')
      expect(amountInput()).toHaveValue('1234')
    })

    it('S170-09 焦點在畫面數字鍵上時打數字一樣有效', () => {
      stubFinePointer(true)
      render(<ControlledAmount />)
      press('5', {}, screen.getByRole('button', { name: '數字 3' }))
      expect(amountInput()).toHaveValue('5')
    })

    it('disabled 時按鍵與貼上都不處理', () => {
      stubFinePointer(true)
      render(<NumericKeypad mode="amount" value="12" onChange={vi.fn()} disabled />)
      expect(press('3')).toBe(true)
      paste('99')
      expect(amountInput()).toHaveValue('12')
    })

    it('S170-14 觸控裝置：沒有鍵盤提示、金額欄沒有說明，仍是 readOnly + inputMode="none"', () => {
      stubFinePointer(false)
      render(<ControlledAmount />)
      expect(screen.queryByText('可直接用鍵盤輸入，Enter 儲存')).not.toBeInTheDocument()
      expect(amountInput()).not.toHaveAttribute('aria-describedby')
      expect(amountInput()).toHaveAttribute('readonly')
      expect(amountInput()).toHaveAttribute('inputmode', 'none')
    })

    it('S170-15 有滑鼠或觸控板：金額欄名稱「金額」、說明「可直接用鍵盤輸入，Enter 儲存」', () => {
      stubFinePointer(true)
      render(<ControlledAmount />)
      expect(amountInput()).toHaveAccessibleName('金額')
      expect(amountInput()).toHaveAccessibleDescription('可直接用鍵盤輸入，Enter 儲存')
      expect(screen.getByText('可直接用鍵盤輸入，Enter 儲存')).toBeVisible()
    })

    it('S170-15 鍵盤或貼上改動後播報目前的金額；清空時播報「金額已清空」；點畫面數字鍵不播報', () => {
      stubFinePointer(true)
      render(<ControlledAmount />)
      const status = screen.getByRole('status')
      expect(status).toHaveTextContent('')
      type('12')
      expect(status).toHaveTextContent('12')
      fireEvent.click(screen.getByRole('button', { name: '數字 3' }))
      expect(status).toHaveTextContent(/^12$/)
      paste('500')
      expect(status).toHaveTextContent('500')
      press('Delete')
      expect(status).toHaveTextContent('金額已清空')
    })

    it('S170-15 畫面數字鍵不佔 Tab 停駐點（數字、小數點、運算子、刪除、=），「完成」鍵仍可 Tab 到', () => {
      stubFinePointer(false)
      render(<ControlledAmount onComplete={vi.fn()} />)
      type('1+2')
      for (const name of ['數字 1', '數字 0', '小數點', '加', '減', '乘', '除', '刪除', '等於']) {
        expect(screen.getByRole('button', { name })).toHaveAttribute('tabindex', '-1')
      }
      expect(screen.getByRole('button', { name: '完成' })).not.toHaveAttribute('tabindex', '-1')
    })

    it('inputRef 拿得到金額欄（給表單聚焦用）', () => {
      stubFinePointer(true)
      const ref = { current: null as HTMLInputElement | null }
      render(<NumericKeypad mode="amount" value="" onChange={vi.fn()} inputRef={ref} />)
      expect(ref.current).toBe(amountInput())
    })

    it('PIN 模式的數字鍵仍可 Tab 到（本版不動）', () => {
      stubFinePointer(true)
      render(<ControlledPin />)
      expect(screen.getByRole('button', { name: '數字 1' })).not.toHaveAttribute('tabindex', '-1')
    })
  })
})
