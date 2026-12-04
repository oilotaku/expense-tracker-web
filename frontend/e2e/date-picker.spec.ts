import { expect, test, type Page } from '@playwright/test'
import type { AccountResponse } from '../src/lib/api/accountsApi'
import type { TransactionResponse } from '../src/lib/api/transactionsApi'

// e2e：電腦版日期選擇框（v1.4.0 task-003）。所有 /api/v1 請求在瀏覽器端以假資料回應，
// 不登入、不建立帳號、不寫入任何資料，可對任何環境執行（部署後以 E2E_BASE_URL 指向正式站）。
// 時間固定在台灣 2026-12-04（page.clock.setFixedTime，只固定 Date，計時器照常）。
// 情境：S140-01、S140-02、S140-03、S140-04、S140-07、S140-08、S140-09、S140-12。

const ok = (data: unknown, code = 200): string =>
  JSON.stringify({ success: true, data, detail: null, response_code: code })
const fail = (status: number, detail: string): string =>
  JSON.stringify({ success: false, data: null, detail, response_code: status })

const uid = (prefix: number, n: number): string =>
  `00000000-0000-4000-${String(prefix).padStart(4, '0')}-${String(n).padStart(12, '0')}`

const CASH = uid(9000, 1)
const BANK = uid(9000, 2)
const FOOD = uid(5000, 1)
const LUNCH = uid(7000, 1)
const TRANSFER_GROUP = uid(8000, 1)

interface World {
  accounts: AccountResponse[]
  transactions: TransactionResponse[]
  patches: { path: string; body: Record<string, unknown> }[]
}

function baseTransaction(overrides: Partial<TransactionResponse>): TransactionResponse {
  return {
    transaction_uid: uid(7000, 99),
    account_uid: CASH,
    category_uid: null,
    transaction_date: '2026-12-04T00:00:00+08:00',
    description: '',
    amount: '0.00',
    transaction_type: 'expense',
    payment_method: '',
    tags: [],
    transfer_group_uid: null,
    transfer_direction: null,
    transfer_counterpart_account_uid: null,
    trade: null,
    ...overrides,
  }
}

function newWorld(): World {
  return {
    accounts: [
      { account_uid: CASH, name: '現金', balance: '1000.00', currency: 'TWD', color: '#8B6ED6', icon: 'wallet' },
      { account_uid: BANK, name: '銀行', balance: '50000.00', currency: 'TWD', color: '#3E8FD0', icon: 'wallet' },
    ],
    transactions: [
      baseTransaction({ transaction_uid: LUNCH, category_uid: FOOD, description: '午餐', amount: '120.00' }),
      baseTransaction({
        transaction_uid: uid(7000, 2), account_uid: CASH, description: '存錢', amount: '500.00', transaction_type: 'transfer',
        transfer_group_uid: TRANSFER_GROUP, transfer_direction: 'out', transfer_counterpart_account_uid: BANK,
      }),
      baseTransaction({
        transaction_uid: uid(7000, 3), account_uid: BANK, description: '存錢', amount: '500.00', transaction_type: 'transfer',
        transfer_group_uid: TRANSFER_GROUP, transfer_direction: 'in', transfer_counterpart_account_uid: CASH,
      }),
    ],
    patches: [],
  }
}

async function mockBackend(page: Page, world: World): Promise<void> {
  const statics: Record<string, string> = {
    'auth/me': ok({ user_uid: 'u1', email: 'demo@example.com', has_pin: true, is_admin: false, must_change_password: false }),
    categories: ok({ items: [{ category_uid: FOOD, name: '餐飲', color: '#8B6ED6', icon: 'other' }], total: 1 }),
    'dashboard/exchange-rates': ok({ rates: {} }),
  }

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.replace(/^.*\/api\/v1\//, '').replace(/\/$/, '')
    const method = request.method()
    const json = (status: number, body: string) => route.fulfill({ status, contentType: 'application/json', body })

    if (method === 'GET') {
      if (path === 'accounts') return json(200, ok({ items: world.accounts, total: world.accounts.length }))
      if (path === 'transactions') {
        const items = [...world.transactions].sort((a, b) => b.transaction_date.localeCompare(a.transaction_date))
        return json(200, ok({ items, total: items.length }))
      }
      return json(200, statics[path] ?? ok({ items: [], total: 0 }))
    }

    if (method === 'PATCH' && path.startsWith('transactions/transfer/')) {
      const body = request.postDataJSON() as Record<string, unknown>
      world.patches.push({ path, body })
      const group = path.slice('transactions/transfer/'.length)
      const rows = world.transactions.filter((t) => t.transfer_group_uid === group)
      for (const row of rows) row.transaction_date = String(body.transaction_date)
      return json(200, ok({ outbound: rows.find((t) => t.transfer_direction === 'out'), inbound: rows.find((t) => t.transfer_direction === 'in') }))
    }
    if (method === 'PATCH' && path.startsWith('transactions/')) {
      const body = request.postDataJSON() as Record<string, unknown>
      world.patches.push({ path, body })
      const row = world.transactions.find((t) => t.transaction_uid === path.slice('transactions/'.length))
      if (!row) return json(404, fail(404, 'not found'))
      row.transaction_date = String(body.transaction_date)
      return json(200, ok(row))
    }
    // 其餘寫入一律拒絕，避免測試意外假裝成功
    return json(404, fail(404, `e2e mock 未處理 ${method} ${path}`))
  })
}

async function openTransactions(page: Page, world: World): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-12-04T12:00:00+08:00'))
  await mockBackend(page, world)
  await page.goto('/transactions')
  await expect(page.getByRole('heading', { name: '交易', exact: true })).toBeVisible()
}

/** 桌機表格列：滑到那一列，按「編輯」。 */
async function editDesktopRow(page: Page, rowText: RegExp): Promise<void> {
  const row = page.getByRole('row').filter({ hasText: rowText }).first()
  await row.hover()
  await row.getByRole('button', { name: '編輯' }).click()
  await expect(page.getByRole('dialog', { name: '編輯交易' })).toBeVisible()
}

const dialog = (page: Page) => page.getByRole('dialog', { name: '編輯交易' })
const dateInput = (page: Page) => dialog(page).getByLabel('日期', { exact: true })
const calendar = (page: Page) => dialog(page).getByRole('grid')

test.describe('桌機 1280（有滑鼠）', () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false })

  test('S140-01 點日期欄跳出月曆，4 號標示已選', async ({ page }) => {
    await openTransactions(page, newWorld())
    await editDesktopRow(page, /午餐/)

    await dateInput(page).click()
    await expect(dialog(page).getByRole('grid', { name: '2026 年 12 月' })).toBeVisible()
    const selected = dialog(page).getByRole('gridcell', { selected: true })
    await expect(selected).toHaveCount(1)
    await expect(selected.getByRole('button')).toHaveAccessibleName('2026 年 12 月 4 日 星期五，今天')
  })

  test('S140-02 點 1 號並儲存：清單上午餐變成 2026/12/01，送出的日期是 12/01', async ({ page }) => {
    const world = newWorld()
    await openTransactions(page, world)
    await editDesktopRow(page, /午餐/)

    await dateInput(page).click()
    await dialog(page).getByRole('button', { name: '2026 年 12 月 1 日 星期二' }).click()
    await expect(calendar(page)).toHaveCount(0)
    await expect(dateInput(page)).toHaveValue('2026-12-01')
    await dialog(page).getByRole('button', { name: '儲存' }).click()

    await expect(dialog(page)).toHaveCount(0)
    await expect(page.getByRole('row').filter({ hasText: /午餐/ }).first()).toContainText('2026/12/01')
    expect(world.patches).toEqual([
      expect.objectContaining({ path: `transactions/${LUNCH}`, body: expect.objectContaining({ transaction_date: '2026-12-01T00:00:00+08:00' }) }),
    ])
  })

  test('S140-03 轉帳改成 11/30：送出一次轉帳更新，轉出、轉入兩列都是 2026/11/30', async ({ page }) => {
    const world = newWorld()
    await openTransactions(page, world)
    await editDesktopRow(page, /存錢/)

    await dialog(page).getByRole('button', { name: '選擇日期' }).click()
    await dialog(page).getByRole('button', { name: '上個月' }).click()
    await dialog(page).getByRole('button', { name: '2026 年 11 月 30 日 星期一' }).click()
    await dialog(page).getByRole('button', { name: '儲存' }).click()

    await expect(dialog(page)).toHaveCount(0)
    expect(world.patches).toEqual([
      expect.objectContaining({ path: `transactions/transfer/${TRANSFER_GROUP}`, body: expect.objectContaining({ transaction_date: '2026-11-30T00:00:00+08:00' }) }),
    ])
    const rows = page.getByRole('row').filter({ hasText: /存錢/ })
    await expect(rows).toHaveCount(2)
    for (const row of await rows.all()) await expect(row).toContainText('2026/11/30')
  })

  test('S140-04 2027 年 1 月按「上個月」點 31 號，欄位是 2026-12-31', async ({ page }) => {
    await openTransactions(page, newWorld())
    await editDesktopRow(page, /午餐/)

    await dateInput(page).click()
    await dialog(page).getByRole('button', { name: '下個月' }).click()
    await expect(dialog(page).getByRole('grid', { name: '2027 年 1 月' })).toBeVisible()
    await dialog(page).getByRole('button', { name: '上個月' }).click()
    await dialog(page).getByRole('button', { name: '2026 年 12 月 31 日 星期四' }).click()
    await expect(dateInput(page)).toHaveValue('2026-12-31')
  })

  test('S140-07 鍵盤：Alt+↓ 打開、→ 兩下、Enter，焦點回日期欄', async ({ page }) => {
    await openTransactions(page, newWorld())
    await editDesktopRow(page, /午餐/)

    await dateInput(page).focus()
    await page.keyboard.press('Alt+ArrowDown')
    await expect(dialog(page).getByRole('button', { name: '2026 年 12 月 4 日 星期五，今天' })).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')

    await expect(calendar(page)).toHaveCount(0)
    await expect(dateInput(page)).toHaveValue('2026-12-06')
    await expect(dateInput(page)).toBeFocused()
  })

  test('S140-08 Esc 只關月曆：對話框還在、日期不變；再按一次 Esc 才關對話框', async ({ page }) => {
    await openTransactions(page, newWorld())
    await editDesktopRow(page, /午餐/)

    await dialog(page).getByRole('button', { name: '選擇日期' }).click()
    await expect(calendar(page)).toBeVisible()
    await page.keyboard.press('Escape')

    await expect(calendar(page)).toHaveCount(0)
    await expect(dialog(page)).toBeVisible()
    await expect(dateInput(page)).toHaveValue('2026-12-04')

    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
  })

  test('S140-09 點對話框其他地方：月曆關閉、日期不變', async ({ page }) => {
    await openTransactions(page, newWorld())
    await editDesktopRow(page, /午餐/)

    await dateInput(page).click()
    await expect(calendar(page)).toBeVisible()
    await dialog(page).getByRole('heading', { name: '編輯交易' }).click()

    await expect(calendar(page)).toHaveCount(0)
    await expect(dialog(page)).toBeVisible()
    await expect(dateInput(page)).toHaveValue('2026-12-04')
  })
})

test.describe('手機 390（觸控）', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('S140-12 點日期欄不出現網站月曆，也沒有「選擇日期」按鈕', async ({ page }) => {
    await openTransactions(page, newWorld())
    await page.getByRole('button', { name: /^(?!刪除).*午餐/ }).click()
    await expect(dialog(page)).toBeVisible()

    await expect(dialog(page).getByRole('button', { name: '選擇日期' })).toHaveCount(0)
    await dateInput(page).click()
    await expect(calendar(page)).toHaveCount(0)
  })
})
