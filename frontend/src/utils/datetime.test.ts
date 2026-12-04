import { describe, expect, it } from 'vitest'
import { formatFullDate, formatYearMonth } from './datetime'

// 月曆用的顯示格式（→ FE-040）：純日期 YYYY-MM-DD 交給 Intl（zh-TW、Asia/Taipei），不自組字串
describe('formatFullDate / formatYearMonth', () => {
  it('S140-10 完整日期含星期，給讀屏唸', () => {
    expect(formatFullDate('2026-12-04')).toMatch(/^2026年12月4日\s?星期五$/)
    expect(formatFullDate('2026-11-29')).toMatch(/^2026年11月29日\s?星期日$/)
  })

  it('年月標題', () => {
    expect(formatYearMonth({ year: 2026, month: 12 })).toBe('2026年12月')
    expect(formatYearMonth({ year: 2027, month: 1 })).toBe('2027年1月')
  })
})
