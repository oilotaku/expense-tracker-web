// 顯示層時區 = 後端 Settings.API_TZ 同值（Asia/Taipei）；API 已回帶 +08:00 的 ISO 字串，這裡只格式化不換算（harness rules/00-core/03-timezone.md）
/** 顯示時區的唯一來源（→ FE-040）；其他 util 一律 import 這個常數。 */
export const APP_TIMEZONE = 'Asia/Taipei'

function toDate(input: string | Date): Date {
  return typeof input === 'string' ? new Date(input) : input
}

export function formatDate(input: string | Date): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(toDate(input))
}

export function formatDateTime(input: string | Date): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(toDate(input))
}

/** 不含年與秒的「月/日 時:分」（例：`12/23 14:05`），給「報價時間」這類近期時間的簡短提示用（v1.8.0）。 */
export function formatMonthDayTime(input: string | Date): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: APP_TIMEZONE,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(toDate(input))
}

export function formatTime(input: string | Date): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: APP_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(toDate(input))
}

// ---- 月曆用（v1.4.0）：純日期 `YYYY-MM-DD` 以 UTC 中午建立 Date 再交給 Intl，不自組字串 ----
// UTC 中午在 UTC−12～UTC+11 的顯示時區都還是同一天；ISO 字串解析也不會有 Date.UTC 的 0–99 年偏移。
// 格式器建在模組層：月曆每次重繪要格式化 42 個日格，不必每格重建。

const FULL_DATE_FORMAT = new Intl.DateTimeFormat('zh-TW', {
  timeZone: APP_TIMEZONE,
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'long',
})

const YEAR_MONTH_FORMAT = new Intl.DateTimeFormat('zh-TW', { timeZone: APP_TIMEZONE, year: 'numeric', month: 'long' })

function fromPlainDate(ymd: string): Date {
  return new Date(`${ymd}T12:00:00Z`)
}

/** 讀屏用完整日期：`2026年12月4日星期五`（實際空白依瀏覽器 ICU）。 */
export function formatFullDate(ymd: string): string {
  return FULL_DATE_FORMAT.format(fromPlainDate(ymd))
}

/** 月曆標題：`2026年12月`。 */
export function formatYearMonth({ year, month }: { year: number; month: number }): string {
  const ymd = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`
  return YEAR_MONTH_FORMAT.format(fromPlainDate(ymd))
}
