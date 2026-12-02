import type { TransactionType } from '@/lib/api/transactionsApi'

export interface FormatMoneyOptions {
  /** 正值加 `+`（負值一律有 `-`，0 不加號）。 */
  signed?: boolean
  /** 加幣別前綴：TWD 為 `NT$`，其他幣別為 `<代碼> `。預設不加（呼叫端自行在後面接幣別代碼）。 */
  symbol?: boolean
}

const MONEY_FORMATTERS = new Map<number, Intl.NumberFormat>()

function moneyFormatter(fractionDigits: number): Intl.NumberFormat {
  let formatter = MONEY_FORMATTERS.get(fractionDigits)
  if (!formatter) {
    formatter = new Intl.NumberFormat('zh-Hant-TW', {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    })
    MONEY_FORMATTERS.set(fractionDigits, formatter)
  }
  return formatter
}

/**
 * 金額顯示的唯一入口（PROJ-001）：千分位；TWD 不顯示小數（四捨五入），其他幣別固定 2 位小數。
 *
 * 後端 Decimal 一律以字串傳遞（DB-038），這裡的 `Number()` **只**用於顯示層，不回寫任何請求；
 * 無法解析（含空字串）時原樣輸出，避免出現 `NaN`。
 */
export function formatMoney(value: string, currency: string, options: FormatMoneyOptions = {}): string {
  const amount = value.trim() === '' ? Number.NaN : Number(value)
  if (!Number.isFinite(amount)) return value
  const isTwd = currency === 'TWD'
  const digits = isTwd ? 0 : 2
  const text = moneyFormatter(digits).format(Math.abs(amount))
  // 四捨五入後為 0 的值（如 -0.4 TWD）不顯示正負號。
  const isZero = Number(text.replace(/,/g, '')) === 0
  const sign = isZero ? '' : amount < 0 ? '-' : options.signed ? '+' : ''
  const prefix = options.symbol ? (isTwd ? 'NT$' : `${currency} `) : ''
  return `${sign}${prefix}${text}`
}

/** TWD 金額帶 `NT$` 前綴（design-spec §9.2 `NT$45,000` / `+NT$17,000`）；規則全在 `formatMoney`。 */
export function formatAmount(value: string, signed = false): string {
  return formatMoney(value, 'TWD', { signed, symbol: true })
}

const TRANSACTION_AMOUNT_SIGN: Record<TransactionType, string> = {
  income: '+',
  expense: '-',
  transfer: '',
}

/** 交易金額的顯示正負號：收入 `+`、支出 `-`、轉帳不分方向不加號（design-spec §9.3，fixed.md §27）。 */
export function transactionAmountSign(type: TransactionType): string {
  return TRANSACTION_AMOUNT_SIGN[type]
}
