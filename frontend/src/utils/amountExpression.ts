// 金額算式：記帳表單金額欄內建計算機的計算、編輯規則、實體鍵盤對應與貼上正規化。
// 畫面數字鍵與實體鍵盤共用這一套規則（→ docs/Tasks/v1.7.0/propose-v1.7.0.md）。

// 顯示用全形符號，避免「−」被誤認成負號、「×」被誤認成字母 x。
export const OPERATORS = ['+', '−', '×', '÷'] as const
export type Operator = (typeof OPERATORS)[number]

const OPERATOR_PATTERN = /[+−×÷]/

export function isOperator(ch: string): ch is Operator {
  return (OPERATORS as readonly string[]).includes(ch)
}

export function hasOperator(expr: string): boolean {
  return OPERATOR_PATTERN.test(expr)
}

/** 目前正在輸入的那個數字（最後一個運算子之後的部分）。 */
function currentNumber(expr: string): string {
  const parts = expr.split(OPERATOR_PATTERN)
  return parts[parts.length - 1] ?? ''
}

function formatResult(n: number): string {
  // 金額最多兩位小數，去掉尾端多餘的 0（15.50 → 15.5、16.00 → 16）
  return n.toFixed(2).replace(/\.?0+$/, '')
}

/**
 * 計算「120+35×2」這類算式，先乘除後加減。結尾多一個運算子（「120+」）視為還沒輸入下一個數，
 * 忽略它。結果不是正的有限數（除以 0、算出負數）回空字串，讓表單的「請輸入金額」驗證接手。
 */
export function evaluateAmountExpression(expr: string): string {
  const tokens = expr.match(/[0-9.]+|[+−×÷]/g) ?? []
  const last = tokens[tokens.length - 1]
  if (last !== undefined && isOperator(last)) tokens.pop()
  if (tokens.length === 0) return ''

  // 第一趟：把乘除先算掉，留下只有加減的序列
  const reduced: (number | Operator)[] = []
  for (const token of tokens) {
    if (isOperator(token)) {
      reduced.push(token)
      continue
    }
    const n = Number(token)
    const op = reduced[reduced.length - 1]
    if (op === '×' || op === '÷') {
      reduced.pop()
      const left = reduced.pop()
      if (typeof left !== 'number') return ''
      reduced.push(op === '×' ? left * n : left / n)
    } else {
      reduced.push(n)
    }
  }

  // 第二趟：由左到右加減
  let total = 0
  let sign = 1
  let first = true
  for (const item of reduced) {
    if (typeof item === 'number') {
      total = first ? item : total + sign * item
      first = false
    } else {
      sign = item === '−' ? -1 : 1
    }
  }
  if (!Number.isFinite(total) || total <= 0) return ''
  return formatResult(total)
}

export type AmountAction =
  | { kind: 'digit'; digit: string }
  | { kind: 'decimal' }
  | { kind: 'operator'; operator: Operator }
  | { kind: 'backspace' }
  | { kind: 'clear' }
  | { kind: 'equals' }

/** 對算式套用一個編輯動作，回傳新的算式；動作不適用時（例：第二個小數點）回傳原算式。 */
export function applyAmountAction(expr: string, action: AmountAction): string {
  switch (action.kind) {
    case 'digit':
      return expr + action.digit
    case 'decimal': {
      const current = currentNumber(expr)
      if (current.includes('.')) return expr
      return current === '' ? `${expr}0.` : `${expr}.`
    }
    case 'operator': {
      if (expr === '') return expr
      // 連按兩個運算子視為改用後者
      const last = expr[expr.length - 1] ?? ''
      return isOperator(last) ? expr.slice(0, -1) + action.operator : expr + action.operator
    }
    case 'backspace':
      return expr.slice(0, -1)
    case 'clear':
      return ''
    case 'equals': {
      if (!hasOperator(expr)) return expr
      const result = evaluateAmountExpression(expr)
      return result === '' ? expr : result
    }
  }
}

export type AmountKey = AmountAction | { kind: 'enter' }

const KEY_OPERATORS = new Map<string, Operator>([
  ['+', '+'],
  ['-', '−'],
  ['*', '×'],
  ['x', '×'],
  ['X', '×'],
  ['/', '÷'],
])

/** 實體鍵盤的 `KeyboardEvent.key` 對應到金額欄的動作；不處理的按鍵回 `null`。 */
export function keyToAmountAction(key: string): AmountKey | null {
  if (/^[0-9]$/.test(key)) return { kind: 'digit', digit: key }
  if (key === '.') return { kind: 'decimal' }
  const operator = KEY_OPERATORS.get(key)
  if (operator !== undefined) return { kind: 'operator', operator }
  if (key === 'Backspace') return { kind: 'backspace' }
  if (key === 'Delete') return { kind: 'clear' }
  if (key === '=') return { kind: 'equals' }
  if (key === 'Enter') return { kind: 'enter' }
  return null
}

const PURE_NUMBER_PATTERN = /^(?:\d+\.?\d*|\.\d+)$/
const EXPRESSION_PATTERN = /^\d+(?:\.\d*)?(?:[+−×÷]\d+(?:\.\d*)?)*[+−×÷]?$/

/**
 * 把貼上的文字整理成算式：全形轉半形、去空白與千分位逗號、去開頭的正負號與 NT$／$／TWD、去結尾的「元」，
 * `* x /  -` 轉成 × ÷ −。整理後不是數字或合法算式回 `null`（整段不貼）。純數字四捨五入到兩位小數。
 */
function normalizePastedAmount(text: string): string | null {
  const stripped = text
    .normalize('NFKC')
    .replace(/[\s,]/g, '')
    .replace(/^[+\-−]?(?:NT\$|NTD|TWD|\$)?[+\-−]?/i, '')
    .replace(/元$/, '')
  if (PURE_NUMBER_PATTERN.test(stripped)) {
    const formatted = formatResult(Number(stripped))
    return PURE_NUMBER_PATTERN.test(formatted) ? formatted : null
  }
  const expression = stripped.replace(/[*xX]/g, '×').replace(/\//g, '÷').replace(/-/g, '−')
  return EXPRESSION_PATTERN.test(expression) ? expression : null
}

/** 貼上後的新算式：欄位結尾是運算子時接在後面，其他情況取代整個欄位；內容不能用時回 `null`。 */
export function pasteIntoAmountExpression(expr: string, text: string): string | null {
  const pasted = normalizePastedAmount(text)
  if (pasted === null) return null
  const last = expr[expr.length - 1] ?? ''
  return isOperator(last) ? expr + pasted : pasted
}

/**
 * 去掉金額小數尾端的 0 與多餘的小數點（`500.00` → `500`、`12.50` → `12.5`）。編輯交易預帶 API 的兩位小數金額時用：
 * 金額欄只能從尾端刪，不去掉的話按 Backspace 會先刪到小數位。整數或不是純數字的內容原樣回傳。
 */
export function trimAmountZeros(amount: string): string {
  return /^\d+\.\d*$/.test(amount) ? amount.replace(/\.?0*$/, '') : amount
}
