import { expect, test, type Page } from '@playwright/test'
import type { AccountResponse } from '../src/lib/api/accountsApi'
import type { DcaRuleResponse } from '../src/lib/api/dcaRulesApi'
import type { TransactionResponse } from '../src/lib/api/transactionsApi'

// e2e：定期定額（v1.5.0 task-005）。所有 /api/v1 請求在瀏覽器端以假資料回應，
// 不登入、不建立帳號、不寫入任何資料，可對任何環境執行（部署後以 E2E_BASE_URL 指向正式站）。
// 時間固定在台灣 2027-01-02。情境：S150-01、S150-03、S150-26。

const ok = (data: unknown, code = 200): string =>
  JSON.stringify({ success: true, data, detail: null, response_code: code })
const fail = (status: number, detail: string): string =>
  JSON.stringify({ success: false, data: null, detail, response_code: status })

const uid = (prefix: number, n: number): string =>
  `00000000-0000-4000-${String(prefix).padStart(4, '0')}-${String(n).padStart(12, '0')}`

const MAIN = uid(9000, 1)
const JPY = uid(9000, 2)

interface World {
  accounts: AccountResponse[]
  rules: DcaRuleResponse[]
  transactions: TransactionResponse[]
  posts: Record<string, unknown>[]
}

function newWorld(): World {
  return {
    accounts: [
      { account_uid: MAIN, name: '主帳戶', balance: '50000.00', currency: 'TWD', color: '#8B6ED6', icon: 'wallet' },
      { account_uid: JPY, name: '日幣帳戶', balance: '10000.00', currency: 'JPY', color: '#3E8FD0', icon: 'wallet' },
    ],
    rules: [],
    transactions: [],
    posts: [],
  }
}

async function mockBackend(page: Page, world: World): Promise<void> {
  const statics: Record<string, string> = {
    'auth/me': ok({ user_uid: 'u1', email: 'demo@example.com', has_pin: true, is_admin: false, must_change_password: false }),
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
      if (path === 'dca-rules') return json(200, ok({ items: world.rules, total: world.rules.length }))
      if (path === 'transactions') return json(200, ok({ items: world.transactions, total: world.transactions.length }))
      return json(200, statics[path] ?? ok({ items: [], total: 0 }))
    }

    if (method === 'POST' && path === 'dca-rules') {
      const body = request.postDataJSON() as Record<string, unknown>
      world.posts.push(body)
      const rule: DcaRuleResponse = {
        recurring_rule_uid: uid(6000, world.rules.length + 1),
        account_uid: String(body.account_uid),
        asset_name: String(body.asset_name),
        amount: `${String(body.amount)}.00`,
        fee: '1.00',
        days_of_month: body.days_of_month as number[],
        anchor_date: String(body.anchor_date),
        is_active: true,
        last_generated_date: null,
        next_due_date: '2027-01-05',
      }
      world.rules.push(rule)
      return json(201, ok(rule, 201))
    }
    // 其餘寫入一律拒絕，避免測試意外假裝成功
    return json(404, fail(404, `e2e mock 未處理 ${method} ${path}`))
  })
}

async function openRecurring(page: Page, world: World): Promise<void> {
  await page.clock.setFixedTime(new Date('2027-01-02T12:00:00+08:00'))
  await mockBackend(page, world)
  await page.goto('/recurring')
  await expect(page.getByRole('heading', { name: '定期定額', exact: true })).toBeVisible()
}

const dialog = (page: Page) => page.getByRole('dialog', { name: '新增定期定額' })

async function fillForm(page: Page, days: string): Promise<void> {
  await page.getByRole('button', { name: '新增定期定額' }).click()
  await expect(dialog(page)).toBeVisible()
  await dialog(page).getByLabel('標的（台股代號）').fill('0056')
  await dialog(page).getByLabel('扣款帳戶').selectOption({ label: '主帳戶' })
  await dialog(page).getByLabel('每次預算').fill('3000')
  await dialog(page).getByLabel('扣款日', { exact: true }).fill(days)
}

test.describe('定期定額', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('S150-01 新增定期定額：送出後清單出現「定期定額 0056｜每月 5、15、25 日」與下一個扣款日', async ({ page }) => {
    const world = newWorld()
    await openRecurring(page, world)
    await expect(page.getByText('還沒有定期定額')).toBeVisible()
    await expect(dialog(page)).toBeHidden()

    await fillForm(page, '5, 15, 25')
    await expect(dialog(page).getByLabel('扣款帳戶').getByRole('option', { name: '日幣帳戶' })).toHaveCount(0)
    await dialog(page).getByRole('button', { name: '新增定期定額' }).click()

    await expect(page.getByText(/定期定額 0056｜每月 5、15、25 日｜每次/)).toBeVisible()
    await expect(page.getByText('下一個扣款日 2027/01/05')).toBeVisible()
    expect(world.posts).toHaveLength(1)
    expect(world.posts[0]).toMatchObject({ account_uid: MAIN, asset_name: '0056', days_of_month: [5, 15, 25] })
  })

  test('S150-03 扣款日填 29：顯示錯誤且沒有送出請求', async ({ page }) => {
    const world = newWorld()
    await openRecurring(page, world)

    await fillForm(page, '29')
    await dialog(page).getByRole('button', { name: '新增定期定額' }).click()

    await expect(dialog(page).getByRole('alert')).toHaveText('扣款日必須介於 1 到 28')
    await expect(dialog(page).getByLabel('扣款日', { exact: true })).toHaveAttribute('aria-invalid', 'true')
    expect(world.posts).toHaveLength(0)
  })

  test('S150-26 交易清單：定期定額產生的買入顯示「定期定額（估算）」', async ({ page }) => {
    const world = newWorld()
    world.transactions = [
      {
        transaction_uid: uid(7000, 1),
        account_uid: MAIN,
        category_uid: null,
        transaction_date: '2027-01-05T00:00:00+08:00',
        description: '買入 0056 79股',
        amount: '2877.00',
        transaction_type: 'trade',
        payment_method: '',
        tags: [],
        transfer_group_uid: null,
        transfer_direction: null,
        transfer_counterpart_account_uid: null,
        trade: {
          asset_trade_uid: uid(8000, 1),
          side: 'buy',
          asset_name: '0056',
          asset_type: 'stock',
          input_quantity: '79.0000',
          input_unit: '股',
          is_estimated: true,
        },
      },
    ]
    await page.clock.setFixedTime(new Date('2027-01-06T12:00:00+08:00'))
    await mockBackend(page, world)
    await page.goto('/transactions')
    await expect(page.getByRole('heading', { name: '交易', exact: true })).toBeVisible()

    await expect(page.getByText('定期定額（估算）').first()).toBeVisible()
  })
})
