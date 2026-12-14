export interface ParseDcaDaysResult {
  days: number[] | null
  error: string | null
}

export function parseDcaDays(value: string): ParseDcaDaysResult {
  const tokens = value.split(/[，、,]/u).map((token) => token.trim())
  if (tokens.length === 1 && tokens[0] === '') return { days: null, error: '請輸入扣款日' }
  if (tokens.some((token) => token === '')) return { days: null, error: '扣款日不可留空' }
  if (tokens.some((token) => !/^\d+$/u.test(token))) return { days: null, error: '扣款日必須是數字' }
  const days = tokens.map(Number)
  if (days.some((day) => day < 1 || day > 28)) return { days: null, error: '扣款日必須介於 1 到 28' }
  if (new Set(days).size !== days.length) return { days: null, error: '扣款日不可重複' }
  return { days: days.sort((a, b) => a - b), error: null }
}

export function formatDcaDays(days: readonly number[]): string {
  return [...days].sort((a, b) => a - b).join('、')
}
