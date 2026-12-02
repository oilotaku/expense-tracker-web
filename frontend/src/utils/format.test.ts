import { describe, expect, it } from 'vitest'
import { formatAmount, formatMoney, transactionAmountSign } from './format'

describe('formatAmount', () => {
  it('加上千分位與 NT$ 前綴，小數點捨去', () => {
    expect(formatAmount('45000.00')).toBe('NT$45,000')
  })

  it('signed 時正值加正號、負值一律顯示負號', () => {
    expect(formatAmount('17000.00', true)).toBe('+NT$17,000')
    expect(formatAmount('-17000.00', true)).toBe('-NT$17,000')
    expect(formatAmount('-120.00')).toBe('-NT$120')
  })

  it('無法解析的字串原樣輸出，不顯示 NaN', () => {
    expect(formatAmount('n/a')).toBe('n/a')
  })
})

describe('transactionAmountSign', () => {
  it('收入 +、支出 -、轉帳不加號（收支不只靠顏色區分，fixed.md §27）', () => {
    expect(transactionAmountSign('income')).toBe('+')
    expect(transactionAmountSign('expense')).toBe('-')
    expect(transactionAmountSign('transfer')).toBe('')
  })
})

describe('formatMoney', () => {
  it('S120-11 千分位：1234567 + TWD 顯示 1,234,567', () => {
    expect(formatMoney('1234567', 'TWD')).toBe('1,234,567')
    expect(formatMoney('1234567.00', 'TWD')).toBe('1,234,567')
  })

  it('S120-12 TWD 無小數且四捨五入；外幣固定 2 位小數', () => {
    expect(formatMoney('1234.50', 'TWD')).toBe('1,235')
    expect(formatMoney('1234.49', 'TWD')).toBe('1,234')
    expect(formatMoney('31.70', 'USD')).toBe('31.70')
    expect(formatMoney('31', 'JPY')).toBe('31.00')
    expect(formatMoney('1234567.5', 'USD')).toBe('1,234,567.50')
  })

  it('S120-11 負數與 0', () => {
    expect(formatMoney('-1234.50', 'TWD')).toBe('-1,235')
    expect(formatMoney('-31.7', 'USD')).toBe('-31.70')
    expect(formatMoney('0', 'TWD')).toBe('0')
    expect(formatMoney('0.00', 'USD')).toBe('0.00')
  })

  it('S120-11 signed 時正值加 +，0 不加號', () => {
    expect(formatMoney('1234', 'TWD', { signed: true })).toBe('+1,234')
    expect(formatMoney('-1234', 'TWD', { signed: true })).toBe('-1,234')
    expect(formatMoney('0', 'TWD', { signed: true })).toBe('0')
  })

  it('S120-11 symbol 時加幣別前綴（TWD 為 NT$）', () => {
    expect(formatMoney('45000', 'TWD', { symbol: true })).toBe('NT$45,000')
    expect(formatMoney('-120', 'TWD', { symbol: true })).toBe('-NT$120')
    expect(formatMoney('17000', 'TWD', { signed: true, symbol: true })).toBe('+NT$17,000')
    expect(formatMoney('31.7', 'USD', { symbol: true })).toBe('USD 31.70')
  })

  it('S120-12 無法解析的字串原樣輸出，不顯示 NaN', () => {
    expect(formatMoney('n/a', 'TWD')).toBe('n/a')
    expect(formatMoney('', 'USD')).toBe('')
  })
})
