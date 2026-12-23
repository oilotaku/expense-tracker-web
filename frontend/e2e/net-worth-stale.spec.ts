import { expect, test, type Page } from '@playwright/test'

// e2e：淨資產「先回舊值、背景更新」在真實瀏覽器 + 真實 RTK Query 下的行為（v1.8.0）。
// 所有 /api/v1 請求在瀏覽器端以假資料回應，不登入、不寫入任何資料，可對任何環境執行
// （手法同 dashboard-chart-layout.spec.ts）。情境：S180-12（含舊價 → 自動重查 → 換成新價）、
// S180-13（一直是舊價 → 只重查 3 次 → 顯示報價時間）。

const ok = (data: unknown): string => JSON.stringify({ success: true, data, detail: null, response_code: 200 })

const PRICES_AS_OF = '2026-12-23T06:05:00Z' // 台北時間 12/23 14:05

function netWorth(netWorthAmount: string, stale: boolean): string {
  return ok({
    total_assets: '1234567', total_liabilities: '300000', net_worth: netWorthAmount, accounts: [],
    assets: [{ financial_asset_uid: 'a1', asset_type: 'stock', name: '2330', market_value: '580000', principal_amount: '400000', gain_percent: '45.00' }],
    prices_stale: stale,
    prices_as_of: stale ? PRICES_AS_OF : null,
  })
}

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
  }
}

/** 攔下全部 API；`/net-worth` 第 n 次（從 1 起算）的回應由 `respond` 決定。回傳目前被呼叫幾次的讀取函式。 */
async function mockApi(page: Page, respond: (call: number) => string): Promise<() => number> {
  const responses = staticResponses()
  let netWorthCalls = 0
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1\//, '')
    if (path === 'net-worth') {
      netWorthCalls += 1
      return route.fulfill({ status: 200, contentType: 'application/json', body: respond(netWorthCalls) })
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: responses[path] ?? ok({ items: [], total: 0 }) })
  })
  return () => netWorthCalls
}

test('S180-12 含舊價時先顯示並標示更新中，自動重查後換成新價', async ({ page }) => {
  const calls = await mockApi(page, (call) => (call === 1 ? netWorth('934567', true) : netWorth('1000000', false)))
  await page.goto('/dashboard')

  await expect(page.getByText('報價更新中')).toBeVisible()
  await expect(page.getByText(/934,567/).first()).toBeVisible()

  // 2 秒後自動重查，數字換成新價、提示消失
  await expect(page.getByText(/1,000,000/).first()).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText('報價更新中')).toHaveCount(0)
  await expect(page.getByText(/報價時間/)).toHaveCount(0)

  // 拿到新價後不再重查
  await page.waitForTimeout(3000)
  expect(calls()).toBe(2)
})

test('S180-13 一直是舊價時只重查 3 次，之後顯示報價時間', async ({ page }) => {
  const calls = await mockApi(page, () => netWorth('934567', true))
  await page.goto('/dashboard')

  await expect(page.getByText('報價更新中')).toBeVisible()
  await expect(page.getByText(/報價時間：12\/23\s14:05/)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('報價更新中')).toHaveCount(0)
  await expect(page.getByText(/934,567/).first()).toBeVisible()

  // 第一次查詢 + 3 次重查，之後不再打
  await page.waitForTimeout(5000)
  expect(calls()).toBe(4)
})
