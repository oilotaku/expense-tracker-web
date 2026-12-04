// 顯示層時區 = 後端 Settings.API_TZ 同值（Asia/Taipei）；API 已回帶 +08:00 的 ISO 字串，這裡只格式化不換算（harness rules/00-core/03-timezone.md）
const TZ = 'Asia/Taipei'

function toDate(input: string | Date): Date {
  return typeof input === 'string' ? new Date(input) : input
}

export function formatDate(input: string | Date): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(toDate(input))
}

export function formatDateTime(input: string | Date): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(toDate(input))
}

export function formatTime(input: string | Date): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(toDate(input))
}

// ---- 月曆用（v1.4.0）：純日期 `YYYY-MM-DD` 以台灣當天中午建立 Date 再交給 Intl，不會跨日、不自組字串 ----

function fromPlainDate(ymd: string): Date {
  return new Date(`${ymd}T12:00:00+08:00`)
}

/** 讀屏用完整日期：`2026年12月4日星期五`（實際空白依瀏覽器 ICU）。 */
export function formatFullDate(ymd: string): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: TZ,
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(fromPlainDate(ymd))
}

/** 月曆標題：`2026年12月`。 */
export function formatYearMonth({ year, month }: { year: number; month: number }): string {
  const ymd = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`
  return new Intl.DateTimeFormat('zh-TW', { timeZone: TZ, year: 'numeric', month: 'long' }).format(fromPlainDate(ymd))
}
