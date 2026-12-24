import { describe, expect, it } from 'vitest'
import type { AmountAction } from './amountExpression'
import {
  applyAmountAction,
  evaluateAmountExpression,
  hasOperator,
  keyToAmountAction,
  pasteIntoAmountExpression,
  trimAmountZeros,
} from './amountExpression'

const digit = (d: string): AmountAction => ({ kind: 'digit', digit: d })

describe('amountExpression', () => {
  describe('evaluateAmountExpression（自 NumericKeypad.tsx 搬來，行為不變）', () => {
    it('先乘除後加減', () => {
      expect(evaluateAmountExpression('120+35×2')).toBe('190')
    })

    it('結尾多一個運算子時忽略它', () => {
      expect(evaluateAmountExpression('120+')).toBe('120')
    })

    it('除以 0 或算出非正數回空字串', () => {
      expect(evaluateAmountExpression('120÷0')).toBe('')
      expect(evaluateAmountExpression('5−10')).toBe('')
    })

    it('hasOperator 只認四個運算子', () => {
      expect(hasOperator('120+35')).toBe(true)
      expect(hasOperator('12.5')).toBe(false)
    })
  })

  describe('applyAmountAction', () => {
    it('數字接在尾端', () => {
      expect(applyAmountAction('12', digit('3'))).toBe('123')
    })

    it('S170-02 一個數字只能有一個小數點；空欄位或運算子後直接按小數點補 0', () => {
      expect(applyAmountAction('12', { kind: 'decimal' })).toBe('12.')
      expect(applyAmountAction('12.5', { kind: 'decimal' })).toBe('12.5')
      expect(applyAmountAction('', { kind: 'decimal' })).toBe('0.')
      expect(applyAmountAction('1.5+', { kind: 'decimal' })).toBe('1.5+0.')
      expect(applyAmountAction('1.5+2', { kind: 'decimal' })).toBe('1.5+2.')
    })

    it('空欄位不能先打運算子；連按兩個運算子以後者為準', () => {
      expect(applyAmountAction('', { kind: 'operator', operator: '+' })).toBe('')
      expect(applyAmountAction('120', { kind: 'operator', operator: '+' })).toBe('120+')
      expect(applyAmountAction('120+', { kind: 'operator', operator: '×' })).toBe('120×')
    })

    it('backspace 刪最後一個字元、clear 清空', () => {
      expect(applyAmountAction('120+', { kind: 'backspace' })).toBe('120')
      expect(applyAmountAction('', { kind: 'backspace' })).toBe('')
      expect(applyAmountAction('120+35', { kind: 'clear' })).toBe('')
    })

    it('equals 把算式收斂成結果；沒有運算子或算不出正數時不變', () => {
      expect(applyAmountAction('120+35×2', { kind: 'equals' })).toBe('190')
      expect(applyAmountAction('120+', { kind: 'equals' })).toBe('120')
      expect(applyAmountAction('120', { kind: 'equals' })).toBe('120')
      expect(applyAmountAction('120÷0', { kind: 'equals' })).toBe('120÷0')
    })
  })

  describe('keyToAmountAction', () => {
    it('數字與小數點', () => {
      expect(keyToAmountAction('7')).toEqual({ kind: 'digit', digit: '7' })
      expect(keyToAmountAction('0')).toEqual({ kind: 'digit', digit: '0' })
      expect(keyToAmountAction('.')).toEqual({ kind: 'decimal' })
    })

    it('+ - * / 與 x 對應到 + − × ÷', () => {
      expect(keyToAmountAction('+')).toEqual({ kind: 'operator', operator: '+' })
      expect(keyToAmountAction('-')).toEqual({ kind: 'operator', operator: '−' })
      expect(keyToAmountAction('*')).toEqual({ kind: 'operator', operator: '×' })
      expect(keyToAmountAction('x')).toEqual({ kind: 'operator', operator: '×' })
      expect(keyToAmountAction('X')).toEqual({ kind: 'operator', operator: '×' })
      expect(keyToAmountAction('/')).toEqual({ kind: 'operator', operator: '÷' })
    })

    it('Backspace、Delete（清空）、=、Enter', () => {
      expect(keyToAmountAction('Backspace')).toEqual({ kind: 'backspace' })
      expect(keyToAmountAction('Delete')).toEqual({ kind: 'clear' })
      expect(keyToAmountAction('=')).toEqual({ kind: 'equals' })
      expect(keyToAmountAction('Enter')).toEqual({ kind: 'enter' })
    })

    it('S170-08 其他按鍵（字母、中文、Esc、Tab、方向鍵、空白）不處理', () => {
      for (const key of ['a', 'Z', '中', 'ㄅ', 'Escape', 'Tab', 'ArrowLeft', ' ', 'F5', 'Process']) {
        expect(keyToAmountAction(key)).toBeNull()
      }
    })
  })

  describe('pasteIntoAmountExpression', () => {
    it('S170-07 去掉幣別符號與千分位：NT$1,234.50 → 1234.5', () => {
      expect(pasteIntoAmountExpression('', 'NT$1,234.50')).toBe('1234.5')
    })

    it('S170-07 含其他文字整段不貼', () => {
      expect(pasteIntoAmountExpression('', 'abc')).toBeNull()
      expect(pasteIntoAmountExpression('', '訂單 12345')).toBeNull()
      expect(pasteIntoAmountExpression('120+', 'abc')).toBeNull()
    })

    it('去掉空白、$／TWD、結尾的「元」、開頭的正負號，全形數字轉半形', () => {
      expect(pasteIntoAmountExpression('', ' 1,000 元 ')).toBe('1000')
      expect(pasteIntoAmountExpression('', '$1,234')).toBe('1234')
      expect(pasteIntoAmountExpression('', 'TWD 500')).toBe('500')
      expect(pasteIntoAmountExpression('', '-500')).toBe('500')
      expect(pasteIntoAmountExpression('', '＋１２３４')).toBe('1234')
    })

    it('純數字超過兩位小數時四捨五入到兩位，尾端的 0 去掉', () => {
      expect(pasteIntoAmountExpression('', '99.999')).toBe('100')
      expect(pasteIntoAmountExpression('', '12.50')).toBe('12.5')
      expect(pasteIntoAmountExpression('', '.5')).toBe('0.5')
      expect(pasteIntoAmountExpression('', '0')).toBe('0')
    })

    it('貼上的算式保留原樣，* x / - 轉成 × ÷ −', () => {
      expect(pasteIntoAmountExpression('', '120+35*2')).toBe('120+35×2')
      expect(pasteIntoAmountExpression('', '10/4')).toBe('10÷4')
      expect(pasteIntoAmountExpression('', '2x3')).toBe('2×3')
      expect(pasteIntoAmountExpression('', '100-1')).toBe('100−1')
    })

    it('不是合法算式整段不貼', () => {
      for (const text of ['', '   ', '+', '1++2', '1.2.3', '×5', '1+×2', '..']) {
        expect(pasteIntoAmountExpression('', text)).toBeNull()
      }
    })

    it('欄位結尾是運算子時接在後面，其他情況取代整個欄位', () => {
      expect(pasteIntoAmountExpression('120+', '35')).toBe('120+35')
      expect(pasteIntoAmountExpression('120+', '1,234.50')).toBe('120+1234.5')
      expect(pasteIntoAmountExpression('500', '1234')).toBe('1234')
      expect(pasteIntoAmountExpression('120+35', '7')).toBe('7')
    })
  })

  describe('trimAmountZeros（編輯交易預帶金額用）', () => {
    it('S170-13 去掉小數尾端的 0 與多餘的小數點：500.00 → 500、12.50 → 12.5', () => {
      expect(trimAmountZeros('500.00')).toBe('500')
      expect(trimAmountZeros('12.50')).toBe('12.5')
      expect(trimAmountZeros('0.50')).toBe('0.5')
      expect(trimAmountZeros('7.')).toBe('7')
    })

    it('整數與不是純數字的內容原樣回傳', () => {
      expect(trimAmountZeros('3000')).toBe('3000')
      expect(trimAmountZeros('100')).toBe('100')
      expect(trimAmountZeros('')).toBe('')
      expect(trimAmountZeros('120+35')).toBe('120+35')
    })
  })
})
