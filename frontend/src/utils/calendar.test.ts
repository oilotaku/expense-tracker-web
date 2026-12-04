import { describe, expect, it } from 'vitest'
import {
  addDays,
  addMonths,
  addMonthsToYmd,
  endOfWeek,
  isValidYmd,
  monthGrid,
  monthOf,
  monthTitle,
  spokenDate,
  startOfWeek,
  todayYmd,
} from './calendar'

describe('calendar 日期運算（YYYY-MM-DD 字串，不受執行環境時區影響）', () => {
  it('isValidYmd 只接受真實存在的日期', () => {
    expect(isValidYmd('2026-12-04')).toBe(true)
    expect(isValidYmd('2028-02-29')).toBe(true)
    expect(isValidYmd('2026-02-29')).toBe(false)
    expect(isValidYmd('2026-13-01')).toBe(false)
    expect(isValidYmd('')).toBe(false)
    expect(isValidYmd('2026/12/04')).toBe(false)
  })

  it('addDays 跨月與跨年', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2026-12-04', 2)).toBe('2026-12-06')
  })

  it('S140-04 addMonths 往前跨年：2027 年 1 月的上個月是 2026 年 12 月', () => {
    expect(addMonths({ year: 2027, month: 1 }, -1)).toEqual({ year: 2026, month: 12 })
    expect(addMonths({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 })
  })

  it('addMonthsToYmd 遇到較短的月份停在月底', () => {
    expect(addMonthsToYmd('2026-03-31', -1)).toBe('2026-02-28')
    expect(addMonthsToYmd('2026-12-04', 1)).toBe('2027-01-04')
  })

  it('monthOf 取出年月', () => {
    expect(monthOf('2026-12-04')).toEqual({ year: 2026, month: 12 })
  })

  it('startOfWeek / endOfWeek 以週日開始、週六結束', () => {
    expect(startOfWeek('2026-12-04')).toBe('2026-11-29')
    expect(endOfWeek('2026-12-04')).toBe('2026-12-05')
    expect(startOfWeek('2026-11-29')).toBe('2026-11-29')
  })

  it('monthGrid 固定 6 週 × 7 天，週日開始，標示是否本月', () => {
    const weeks = monthGrid({ year: 2026, month: 12 })
    expect(weeks).toHaveLength(6)
    expect(weeks.every((week) => week.length === 7)).toBe(true)
    expect(weeks[0]?.[0]).toEqual({ ymd: '2026-11-29', day: 29, inMonth: false })
    expect(weeks[0]?.[2]).toEqual({ ymd: '2026-12-01', day: 1, inMonth: true })
    expect(weeks[5]?.[6]).toEqual({ ymd: '2027-01-09', day: 9, inMonth: false })
  })

  it('S140-10 spokenDate 唸出完整日期與星期', () => {
    expect(spokenDate('2026-12-04')).toBe('2026 年 12 月 4 日 星期五')
    expect(spokenDate('2026-11-29')).toBe('2026 年 11 月 29 日 星期日')
  })

  it('monthTitle', () => {
    expect(monthTitle({ year: 2026, month: 12 })).toBe('2026 年 12 月')
  })

  it('S140-05 todayYmd 以台灣時間計算（UTC 12/03 16:30 已是台灣 12/04）', () => {
    expect(todayYmd(new Date('2026-12-03T16:30:00Z'))).toBe('2026-12-04')
    expect(todayYmd(new Date('2026-12-03T15:59:00Z'))).toBe('2026-12-03')
  })
})
