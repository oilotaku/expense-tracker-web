import { expect, test, type Locator, type Page } from '@playwright/test'
import type { AccountResponse } from '../src/lib/api/accountsApi'
import type { TransactionResponse } from '../src/lib/api/transactionsApi'

// e2e：記帳表單的實體鍵盤流程（v1.7.0 task-003）。所有 /api/v1 請求在瀏覽器端以假資料回應，
// 不登入、不建立帳號、不寫入任何資料，可對任何環境執行（部署後以 E2E_BASE_URL 指向正式站）。
// 情境：S170-01～S170-07、S170-09～S170-14（S170-08 的組合鍵與 S170-15 的讀屏屬性由元件測試涵蓋）。

const ok = (data: unknown, code = 200): string =>
  JSON.stringify({ success: true, data, detail: null, response_code: code })
const fail = (status: number, detail: string): string =>
  JSON.stringify({ success: false, data: null, detail, response_code: status })

const uid = (prefix: number, n: number): string =>
  `00000000-0000-4000-${String(prefix).padStart(4, '0')}-${String(n).padStart(12, '0')}`

const CASH = uid(9000, 1)
const FOOD = uid(5000, 1)
const TRANSPORT = uid(5000, 2)
const OTHER = uid(5000, 3)
const LUNCH = uid(7000, 1)

interface World {
  accounts: AccountResponse[]
  transactions: TransactionResponse[]
  posts: Record<string, unknown>[]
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
    accounts: [{ account_uid: CASH, name: '現金', balance: '1000.00', currency: 'TWD', color: '#8B6ED6', icon: 'wallet' }],
    transactions: [baseTransaction({ transaction_uid: LUNCH, category_uid: FOOD, description: '午餐', amount: '500.00' })],
    posts: [],
    patches: [],
  }
}

async function mockBackend(page: Page, world: World): Promise<void> {
  const categories = [
    { category_uid: FOOD, name: '餐飲', color: '#8B6ED6', icon: 'other' },
    { category_uid: TRANSPORT, name: '交通', color: '#3E8FD0', icon: 'other' },
    { category_uid: OTHER, name: '其他', color: '#888888', icon: 'other' },
  ]
  const statics: Record<string, string> = {
    'auth/me': ok({ user_uid: 'u1', email: 'demo@example.com', has_pin: true, is_admin: false, must_change_password: false }),
    categories: ok({ items: categories, total: categories.length }),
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

    if (method === 'POST' && path === 'transactions') {
      const body = request.postDataJSON() as Record<string, unknown>
      world.posts.push(body)
      const created = baseTransaction({
        transaction_uid: uid(7001, world.posts.length),
        account_uid: String(body.account_uid),
        category_uid: typeof body.category_uid === 'string' ? body.category_uid : null,
        transaction_date: String(body.transaction_date),
        description: String(body.description ?? ''),
        amount: Number(body.amount).toFixed(2),
        transaction_type: body.transaction_type as TransactionResponse['transaction_type'],
      })
      world.transactions.push(created)
      return json(201, ok(created, 201))
    }
    if (method === 'PATCH' && path.startsWith('transactions/')) {
      const body = request.postDataJSON() as Record<string, unknown>
      world.patches.push({ path, body })
      const row = world.transactions.find((t) => t.transaction_uid === path.slice('transactions/'.length))
      if (!row) return json(404, fail(404, 'not found'))
      row.amount = Number(body.amount).toFixed(2)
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

const createDialog = (page: Page): Locator => page.getByRole('dialog', { name: '新增交易' })
const editDialog = (page: Page): Locator => page.getByRole('dialog', { name: '編輯交易' })
const amount = (dialog: Locator): Locator => dialog.getByLabel('金額', { exact: true })
const radio = (dialog: Locator, name: string): Locator => dialog.getByRole('radio', { name, exact: true })

/** 桌機：按「＋ 新增交易」打開新增表單。 */
async function openCreate(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: '＋ 新增交易' }).click()
  const dialog = createDialog(page)
  await expect(dialog).toBeVisible()
  return dialog
}

// WebKit（Safari 系列）不會把貼上事件送到唯讀欄位：同一份剪貼簿貼到一般輸入框有內容，貼到 readOnly 的金額欄
// 連 beforepaste／paste 都不觸發（2026-12-22 以 Playwright 1.62.1 的 WebKit 最小頁面比對，Chromium、Firefox 都會送）。
// 金額欄維持唯讀是既定做法（→ propose-v1.7.0「做法」），貼上在 WebKit 記為已知限制，兩個貼上情境略過。
const WEBKIT_NO_PASTE = 'WebKit 不會把貼上事件送到唯讀欄位（已知限制，見檔頭說明）'

/**
 * 把文字放進剪貼簿：在頁面上暫時放一個輸入框，全選後用真的 Ctrl+C 複製（不需要剪貼簿權限，三種瀏覽器都能用）。
 * 要在對話框打開之前呼叫（對話框開著時焦點出不去）。
 */
async function copyText(page: Page, text: string): Promise<void> {
  await page.evaluate((value) => {
    const box = document.createElement('textarea')
    box.id = 'e2e-clipboard-source'
    box.value = value
    document.body.appendChild(box)
    box.focus()
    box.select()
  }, text)
  await page.keyboard.press('ControlOrMeta+C')
  await page.evaluate(() => document.getElementById('e2e-clipboard-source')?.remove())
}

test.describe('桌機 1280（有滑鼠與實體鍵盤）', () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false })

  test('S170-01 打開新增交易不點任何地方直接打 120：焦點在金額欄，欄位顯示 120，並有鍵盤提示', async ({ page }) => {
    await openTransactions(page, newWorld())
    const dialog = await openCreate(page)

    await expect(amount(dialog)).toBeFocused()
    await page.keyboard.type('120')
    await expect(amount(dialog)).toHaveValue('120')
    await expect(dialog.getByText('可直接用鍵盤輸入，Enter 儲存')).toBeVisible()
  })

  test('S170-02 12.5 再打小數點仍是 12.5；Backspace 變成 12.', async ({ page }) => {
    await openTransactions(page, newWorld())
    const dialog = await openCreate(page)

    await page.keyboard.type('12.5')
    await page.keyboard.type('.')
    await expect(amount(dialog)).toHaveValue('12.5')
    await page.keyboard.press('Backspace')
    await expect(amount(dialog)).toHaveValue('12.')
  })

  test('S170-03 S170-04 打 120+35*2：顯示 120+35×2 與「= 190」；Enter 先算成 190 不送出，再按 Enter 儲存 190', async ({ page }) => {
    const world = newWorld()
    await openTransactions(page, world)
    const dialog = await openCreate(page)

    await page.keyboard.type('120+35*2')
    await expect(amount(dialog)).toHaveValue('120+35×2')
    await expect(dialog.getByText('= 190')).toBeVisible()

    await page.keyboard.press('Enter')
    await expect(amount(dialog)).toHaveValue('190')
    await expect(dialog).toBeVisible()
    expect(world.posts).toHaveLength(0)

    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    expect(world.posts).toEqual([expect.objectContaining({ amount: '190', transaction_type: 'expense' })])
  })

  test('S170-04 數字鍵盤的 - / 與字母 x：100-10/2x3 顯示成 100−10÷2×3，按 = 得 85', async ({ page }) => {
    await openTransactions(page, newWorld())
    const dialog = await openCreate(page)

    await page.keyboard.type('100-10/2x3')
    await expect(amount(dialog)).toHaveValue('100−10÷2×3')
    await page.keyboard.press('=')
    await expect(amount(dialog)).toHaveValue('85')
  })

  test('S170-03 主鍵盤區按住 Shift 打運算子：120、Shift+=、35、Shift+8、2 顯示成 120+35×2', async ({ page }) => {
    await openTransactions(page, newWorld())
    const dialog = await openCreate(page)

    await page.keyboard.type('120')
    await page.keyboard.press('Shift+Equal')
    await page.keyboard.type('35')
    await page.keyboard.press('Shift+Digit8')
    await page.keyboard.type('2')
    await expect(amount(dialog)).toHaveValue('120+35×2')
    await expect(dialog.getByText('= 190')).toBeVisible()
  })

  test('S170-05 金額空白按 Enter：顯示「請輸入金額」，沒有送出', async ({ page }) => {
    const world = newWorld()
    await openTransactions(page, world)
    const dialog = await openCreate(page)

    await page.keyboard.press('Enter')
    await expect(dialog.getByText('請輸入金額')).toBeVisible()
    await expect(dialog).toBeVisible()
    expect(world.posts).toHaveLength(0)
  })

  test('S170-06 Delete 清空金額；Esc 照舊關閉對話框', async ({ page }) => {
    await openTransactions(page, newWorld())
    const dialog = await openCreate(page)

    await page.keyboard.type('120')
    await expect(amount(dialog)).toHaveValue('120')
    await page.keyboard.press('Delete')
    await expect(amount(dialog)).toHaveValue('')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })

  test('S170-07 貼上「NT$1,234.50」變成 1234.5', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', WEBKIT_NO_PASTE)
    await openTransactions(page, newWorld())
    await copyText(page, 'NT$1,234.50')
    const dialog = await openCreate(page)

    await page.keyboard.press('ControlOrMeta+V')
    await expect(amount(dialog)).toHaveValue('1234.5')
  })

  test('S170-07 貼上「abc」欄位不變；欄位結尾是運算子時貼上的數字接在後面', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', WEBKIT_NO_PASTE)
    await openTransactions(page, newWorld())
    await copyText(page, 'abc')
    let dialog = await openCreate(page)
    await page.keyboard.type('77')
    await page.keyboard.press('ControlOrMeta+V')
    await expect(amount(dialog)).toHaveValue('77')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    await copyText(page, '35')
    dialog = await openCreate(page)
    await page.keyboard.type('120+')
    await page.keyboard.press('ControlOrMeta+V')
    await expect(amount(dialog)).toHaveValue('120+35')
  })

  test('S170-09 鍵盤打 12、點畫面「數字 3」、再用鍵盤打 4：欄位是 1234', async ({ page }) => {
    await openTransactions(page, newWorld())
    const dialog = await openCreate(page)

    await page.keyboard.type('12')
    await dialog.getByRole('button', { name: '數字 3' }).click()
    await page.keyboard.type('4')
    await expect(amount(dialog)).toHaveValue('1234')
  })

  test('S170-10 「儲存並再記一筆」後金額清空、焦點在金額欄，直接打字就是下一筆', async ({ page }) => {
    const world = newWorld()
    await openTransactions(page, world)
    const dialog = await openCreate(page)

    await page.keyboard.type('50')
    await dialog.getByRole('button', { name: '儲存並再記一筆' }).click()
    await expect(amount(dialog)).toHaveValue('')
    await expect(amount(dialog)).toBeFocused()
    expect(world.posts).toEqual([expect.objectContaining({ amount: '50' })])

    await page.keyboard.type('70')
    await expect(amount(dialog)).toHaveValue('70')
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    expect(world.posts).toHaveLength(2)
    expect(world.posts[1]).toEqual(expect.objectContaining({ amount: '70' }))
  })

  test('S170-11 從金額欄按一次 Tab 到分類，→ 選下一個，空白鍵取消，再一次 Tab 到明細', async ({ page }) => {
    await openTransactions(page, newWorld())
    const dialog = await openCreate(page)
    await page.keyboard.type('80')

    await page.keyboard.press('Tab')
    await expect(radio(dialog, '餐飲')).toBeFocused()
    await expect(radio(dialog, '餐飲')).toHaveAttribute('aria-checked', 'false')

    await page.keyboard.press('ArrowRight')
    await expect(radio(dialog, '交通')).toBeFocused()
    await expect(radio(dialog, '交通')).toHaveAttribute('aria-checked', 'true')

    await page.keyboard.press('Space')
    await expect(radio(dialog, '交通')).toHaveAttribute('aria-checked', 'false')

    await page.keyboard.press('Tab')
    await expect(dialog.getByLabel('明細')).toBeFocused()
  })

  test('S170-11 全程鍵盤記一筆：金額、Tab、→ 選分類、Enter 儲存，送出的分類是選到的那個', async ({ page }) => {
    const world = newWorld()
    await openTransactions(page, world)
    const dialog = await openCreate(page)

    await page.keyboard.type('80')
    await page.keyboard.press('Tab')
    await page.keyboard.press('ArrowRight')
    await expect(radio(dialog, '交通')).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Enter')

    await expect(dialog).toHaveCount(0)
    expect(world.posts).toEqual([expect.objectContaining({ amount: '80', category_uid: TRANSPORT })])
  })

  test('S170-12 收支類型：「支出」按 → 選到「收入」，「轉帳」按 → 繞回「支出」；整組只佔一個 Tab 停駐點', async ({ page }) => {
    await openTransactions(page, newWorld())
    const dialog = await openCreate(page)

    await radio(dialog, '支出').focus()
    await page.keyboard.press('ArrowRight')
    await expect(radio(dialog, '收入')).toBeFocused()
    await expect(radio(dialog, '收入')).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('ArrowRight')
    await expect(radio(dialog, '轉帳')).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('ArrowRight')
    await expect(radio(dialog, '支出')).toBeFocused()
    await expect(radio(dialog, '支出')).toHaveAttribute('aria-checked', 'true')

    await page.keyboard.press('Tab')
    await expect(dialog.getByLabel('日期', { exact: true })).toBeFocused()
  })

  test('S170-13 編輯 500 的交易：金額預帶 500、開啟時焦點不在金額欄；Backspace 再打 5 變成 505 並送出', async ({ page }) => {
    const world = newWorld()
    await openTransactions(page, world)
    const row = page.getByRole('row').filter({ hasText: /午餐/ }).first()
    await row.hover()
    await row.getByRole('button', { name: '編輯' }).click()
    const dialog = editDialog(page)
    await expect(dialog).toBeVisible()

    await expect(amount(dialog)).toHaveValue('500')
    await expect(amount(dialog)).not.toBeFocused()

    await amount(dialog).focus()
    await page.keyboard.press('Backspace')
    await page.keyboard.type('5')
    await expect(amount(dialog)).toHaveValue('505')
    await page.keyboard.press('Enter')

    await expect(dialog).toHaveCount(0)
    expect(world.patches).toEqual([
      expect.objectContaining({ path: `transactions/${LUNCH}`, body: expect.objectContaining({ amount: '505' }) }),
    ])
  })
})

test.describe('手機 390（觸控）', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('S170-14 開新增交易：焦點不在金額欄、沒有鍵盤提示、金額欄不叫出系統鍵盤，畫面數字鍵照舊可用', async ({ page }) => {
    await openTransactions(page, newWorld())
    await page.getByRole('button', { name: '新增交易', exact: true }).click()
    const dialog = createDialog(page)
    await expect(dialog).toBeVisible()

    await expect(amount(dialog)).not.toBeFocused()
    await expect(dialog.getByText('可直接用鍵盤輸入，Enter 儲存')).toHaveCount(0)
    await expect(amount(dialog)).toHaveAttribute('readonly', '')
    await expect(amount(dialog)).toHaveAttribute('inputmode', 'none')

    await dialog.getByRole('button', { name: '數字 5' }).tap()
    await dialog.getByRole('button', { name: '數字 0' }).tap()
    await expect(amount(dialog)).toHaveValue('50')
  })
})
