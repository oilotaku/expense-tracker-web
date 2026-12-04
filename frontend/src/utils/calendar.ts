// 月曆用的純日期運算（→ FE-047）：一律以 `YYYY-MM-DD` 字串進出，內部用 UTC 的 Date 運算，
// 結果不受執行環境時區影響；「今天」固定以台灣時間判斷，交易表單預設日期也用這裡的 `todayYmd`（→ FE-043、FE-044）。
// 顯示用文字（月份標題、讀屏完整日期）與時區常數都在 `utils/datetime.ts`（→ FE-040）。

import { APP_TIMEZONE } from './datetime'

export interface YearMonth {
  year: number
  month: number // 1–12
}

export interface CalendarDay {
  ymd: string
  day: number
  inMonth: boolean
}

const YMD_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'] as const
const DAY_MS = 86_400_000

export const WEEKDAY_LABELS: readonly string[] = WEEKDAY_NAMES

// Date.UTC 會把 0–99 年當成 1900–1999，年份另外用 setUTCFullYear 設定（打字途中會出現 0002、0020）
function utcDate(year: number, monthIndex: number, day: number): Date {
  const date = new Date(Date.UTC(2000, monthIndex, day))
  date.setUTCFullYear(year, monthIndex, day)
  return date
}

function toUtcDate(ymd: string): Date {
  return utcDate(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10)))
}

function fromUtcDate(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0')
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function daysInMonth({ year, month }: YearMonth): number {
  return utcDate(year, month, 0).getUTCDate()
}

export function isValidYmd(value: string): boolean {
  const match = YMD_PATTERN.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth({ year, month })
}

export function addDays(ymd: string, days: number): string {
  return fromUtcDate(new Date(toUtcDate(ymd).getTime() + days * DAY_MS))
}

export function addMonths({ year, month }: YearMonth, months: number): YearMonth {
  const index = year * 12 + (month - 1) + months
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}

/** 加減月份並保留日；目標月份較短時停在該月最後一天（3/31 的上個月是 2/28）。 */
export function addMonthsToYmd(ymd: string, months: number): string {
  const target = addMonths(monthOf(ymd), months)
  const day = Math.min(Number(ymd.slice(8, 10)), daysInMonth(target))
  return fromUtcDate(utcDate(target.year, target.month - 1, day))
}

export function monthOf(ymd: string): YearMonth {
  return { year: Number(ymd.slice(0, 4)), month: Number(ymd.slice(5, 7)) }
}

export function startOfWeek(ymd: string): string {
  return addDays(ymd, -toUtcDate(ymd).getUTCDay())
}

export function endOfWeek(ymd: string): string {
  return addDays(ymd, 6 - toUtcDate(ymd).getUTCDay())
}

/** 固定 6 週 × 7 天（週日開始），含前後月份的日子，讓每個月的月曆高度一致。 */
export function monthGrid(yearMonth: YearMonth): CalendarDay[][] {
  const first = fromUtcDate(utcDate(yearMonth.year, yearMonth.month - 1, 1))
  const start = startOfWeek(first)
  const weeks: CalendarDay[][] = []
  for (let w = 0; w < 6; w += 1) {
    const week: CalendarDay[] = []
    for (let d = 0; d < 7; d += 1) {
      const ymd = addDays(start, w * 7 + d)
      const { year, month } = monthOf(ymd)
      week.push({
        ymd,
        day: Number(ymd.slice(8, 10)),
        inMonth: year === yearMonth.year && month === yearMonth.month,
      })
    }
    weeks.push(week)
  }
  return weeks
}

export function todayYmd(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${p.year}-${p.month}-${p.day}`
}
