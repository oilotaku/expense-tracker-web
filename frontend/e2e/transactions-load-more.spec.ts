import { expect, test, type Locator, type Page } from '@playwright/test'

// e2e：交易清單「載入更多」、帳戶篩選、金額格式，以及總覽最近交易的轉帳文字（v1.2.0 task-006）。
// 所有 /api/v1 請求在瀏覽器端以假資料回應，不登入、不建立帳號、不寫入任何資料，可對任何環境執行。
// 情境：S120-07（50 筆 + 載入更多 → 120 筆）、S120-08（帳戶篩選送 account_uid 且 offset=0）、
// S120-11（千分位 / 外幣兩位小數）、S120-10（最近交易「轉出 → 銀行」「轉入 ← 現金」）。
// 桌機（≥ lg）是表格、手機是卡片，兩棵樹同時存在、其中一棵被 CSS 隱藏，所以只對「可見的那一棵」取列。

const ok = (data: unknown): string => JSON.stringify({ success: true, data, detail: null, response_code: 200 })

const account = (n: number, name: string, currency: string, balance: string) => ({
  account_uid: `00000000-0000-4000-9000-00000000000${n}`,
  name,
  currency,
  balance,
  color: '#8B6ED6',
  icon: 'wallet',
})
const CASH = account(1, '現金', 'TWD', '10000.00')
const BANK = account(2, '銀行', 'TWD', '2000000.00')
const USD = account(3, '美金帳戶', 'USD', '500.00')
const ACCOUNTS = [CASH, BANK, USD]

const CATEGORY = {
  category_uid: '00000000-0000-4000-8000-000000000001',
  name: '餐飲',
  color: '#8B6ED6',
  icon: 'other',
}

interface FakeTransaction {
  transaction_uid: string
  account_uid: string
  category_uid: string | null
  transaction_date: string
  description: string
  amount: string
  transaction_type: 'income' | 'expense' | 'transfer'
  payment_method: string
  tags: never[]
  transfer_group_uid: string | null
  transfer_direction: 'out' | 'in' | null
  transfer_counterpart_account_uid: string | null
}

function buildTransactions(): FakeTransaction[] {
  const now = Date.now()
  const uid = (i: number): string => `00000000-0000-4000-a000-${String(i).padStart(12, '0')}`
  // 日期 +08:00 的 ISO 字串；每筆往前推 1 小時，確保新到舊排序穩定
  const date = (i: number): string => new Date(now - i * 3_600_000).toISOString().replace('Z', '+00:00')
  const base = (i: number): Omit<FakeTransaction, 'account_uid' | 'description' | 'amount' | 'transaction_type'> => ({
    transaction_uid: uid(i),
    category_uid: CATEGORY.category_uid,
    transaction_date: date(i),
    payment_method: 'cash',
    tags: [],
    transfer_group_uid: null,
    transfer_direction: null,
    transfer_counterpart_account_uid: null,
  })
  const items: FakeTransaction[] = [
    // 0、1：同一筆轉帳「現金 → 銀行」的兩列
    {
      ...base(0), category_uid: null, account_uid: CASH.account_uid, description: '轉帳001', amount: '1000.00',
      transaction_type: 'transfer', transfer_group_uid: uid(900), transfer_direction: 'out',
      transfer_counterpart_account_uid: BANK.account_uid,
    },
    {
      ...base(1), category_uid: null, account_uid: BANK.account_uid, description: '轉帳001', amount: '1000.00',
      transaction_type: 'transfer', transfer_group_uid: uid(900), transfer_direction: 'in',
      transfer_counterpart_account_uid: CASH.account_uid,
    },
    { ...base(2), account_uid: BANK.account_uid, description: '大額薪資', amount: '1234567.00', transaction_type: 'income' },
    { ...base(3), account_uid: USD.account_uid, description: '美金午餐', amount: '31.70', transaction_type: 'expense' },
  ]
  for (let i = 4; i < 120; i += 1) {
    items.push({
      ...base(i), account_uid: (ACCOUNTS[i % 3] ?? CASH).account_uid, description: `一般支出${String(i).padStart(3, '0')}`,
      amount: String(100 + i), transaction_type: 'expense',
    })
  }
  return items
}

const TRANSACTIONS = buildTransactions()

function staticResponses(): Record<string, string> {
  const today = new Date().toISOString().slice(0, 10)
  return {
    'auth/me': ok({ user_uid: 'u1', email: 'demo@example.com', has_pin: true, is_admin: false, must_change_password: false }),
    'dashboard/summary': ok({
      period: 'month', date_from: today, date_to: today,
      income: '52000.00', expense: '32010.00', balance: '19990.00', budget_remaining: '8000.00',
    }),
    'dashboard/category-breakdown': ok({ items: [] }),
    'dashboard/trend': ok({ items: [] }),
    'dashboard/exchange-rates': ok({ rates: {} }),
    categories: ok({ items: [CATEGORY], total: 1 }),
    accounts: ok({ items: ACCOUNTS, total: ACCOUNTS.length }),
    'net-worth': ok({ total_assets: '0', total_liabilities: '0', net_worth: '0', accounts: [], assets: [] }),
  }
}

/** 攔截 /api/v1：transactions 依查詢參數切片，其餘回靜態假資料；回傳所有 transactions 請求的查詢參數供斷言。 */
async function mockBackend(page: Page): Promise<URLSearchParams[]> {
  const responses = staticResponses()
  const transactionQueries: URLSearchParams[] = []
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace(/^.*\/api\/v1\//, '')
    if (route.request().method() !== 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: ok({}) })
    }
    if (path === 'transactions') {
      const params = url.searchParams
      transactionQueries.push(params)
      const limit = Number(params.get('limit') ?? 50)
      const offset = Number(params.get('offset') ?? 0)
      const accountUid = params.get('account_uid')
      const type = params.get('transaction_type')
      const filtered = TRANSACTIONS.filter(
        (t) => (!accountUid || t.account_uid === accountUid) && (!type || t.transaction_type === type),
      )
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: ok({ items: filtered.slice(offset, offset + limit), total: filtered.length }),
      })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: responses[path] ?? ok({ items: [], total: 0 }) })
  })
  return transactionQueries
}

/** 目前可見那棵樹的交易列：桌機取表格列、手機取卡片（以「刪除 …」按鈕辨識卡片）。 */
function visibleRows(page: Page, isMobile: boolean): Locator {
  if (isMobile) {
    return page
      .locator('div.lg\\:hidden > *')
      .filter({ has: page.locator('button[aria-label^="刪除 "]') })
  }
  return page.locator('tbody tr')
}

async function openTransactions(page: Page, isMobile: boolean): Promise<Locator> {
  await page.goto('/transactions')
  const rows = visibleRows(page, isMobile)
  await expect(rows.first()).toBeVisible()
  return rows
}

const VIEWPORTS = [
  { label: '手機 390', width: 390, height: 844, isMobile: true },
  { label: '桌機 1280', width: 1280, height: 900, isMobile: false },
]

for (const { label, width, height, isMobile } of VIEWPORTS) {
  test.describe(label, () => {
    test.use({ viewport: { width, height } })

    test(`S120-07 ${label}：先 50 筆與「載入更多」，按兩次後 120 筆、按鈕消失`, async ({ page }) => {
      await mockBackend(page)
      const rows = await openTransactions(page, isMobile)
      const loadMore = page.getByRole('button', { name: '載入更多' })
      await expect(rows).toHaveCount(50)
      await expect(loadMore).toBeVisible()

      await loadMore.click()
      await expect(rows).toHaveCount(100)
      await expect(loadMore).toBeVisible()

      await loadMore.click()
      await expect(rows).toHaveCount(120)
      await expect(loadMore).toHaveCount(0)
    })

    test(`S120-08 ${label}：帳戶篩選請求帶 account_uid 且 offset=0，只剩該帳戶的列`, async ({ page }) => {
      const queries = await mockBackend(page)
      const rows = await openTransactions(page, isMobile)
      await expect(rows).toHaveCount(50)

      // 手機的篩選欄位在「篩選」對話框內；桌機直接在頁面上
      let scope: Page | Locator = page
      if (isMobile) {
        await page.getByRole('button', { name: '篩選', exact: true }).click()
        scope = page.getByRole('dialog')
      }
      // 篩選欄位是 <label><span>帳戶</span><select/></label>：label 的文字包含所有 option，
      // getByLabel 的 exact 比對不到，改用 span 文字定位到同一個 label 內的 select。
      await scope
        .locator('label', { has: page.locator('span', { hasText: /^帳戶$/ }) })
        .locator('select')
        .selectOption({ label: CASH.name })
      if (isMobile) {
        await page.getByRole('button', { name: '關閉' }).click()
        await expect(page.getByRole('dialog')).toHaveCount(0)
      }

      const expected = TRANSACTIONS.filter((t) => t.account_uid === CASH.account_uid).length
      expect(expected).toBeLessThanOrEqual(50)
      await expect(rows).toHaveCount(expected)
      await expect(rows.filter({ hasNotText: CASH.name })).toHaveCount(0)

      const filteredQuery = queries.filter((q) => q.get('account_uid') === CASH.account_uid)
      expect(filteredQuery.length).toBeGreaterThan(0)
      expect(filteredQuery.every((q) => q.get('offset') === '0')).toBe(true)
    })

    test(`S120-11 ${label}：1234567.00 TWD 顯示千分位，外幣 31.70 顯示兩位小數`, async ({ page }) => {
      await mockBackend(page)
      const rows = await openTransactions(page, isMobile)
      await expect(rows.filter({ hasText: '大額薪資' })).toContainText('1,234,567')
      await expect(rows.filter({ hasText: '大額薪資' })).not.toContainText('1234567')
      await expect(rows.filter({ hasText: '美金午餐' })).toContainText('31.70')
    })

    test(`S120-10 ${label}：總覽最近交易出現「轉出 → 銀行」與「轉入 ← 現金」`, async ({ page }) => {
      await mockBackend(page)
      await page.goto('/dashboard')
      const recent = page.locator('h2', { hasText: '最近交易' }).locator('xpath=../..')
      await expect(recent.getByText('轉出 → 銀行')).toBeVisible()
      await expect(recent.getByText('轉入 ← 現金')).toBeVisible()
    })
  })
}
