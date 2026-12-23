import { describe, expect, it } from 'vitest'
import { formatFullDate, formatMonthDayTime, formatYearMonth } from './datetime'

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

describe('formatMonthDayTime', () => {
  it('UTC 時間轉成 Asia/Taipei 的「月/日 時:分」，不含年與秒', () => {
    // Intl 在日期與時間之間放的空白不一定是一般空格（同上面 formatFullDate 的 \s?）
    expect(formatMonthDayTime('2026-12-23T06:05:00Z')).toMatch(/^12\/23\s14:05$/)
  })

  it('跨日：UTC 前一天晚上是台北的隔天凌晨', () => {
    expect(formatMonthDayTime('2026-12-31T16:30:00Z')).toMatch(/^01\/01\s00:30$/)
  })
})
