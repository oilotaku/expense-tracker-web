import { expect, test, type Page } from '@playwright/test'
import type { AccountResponse } from '../src/lib/api/accountsApi'

// e2e：帳戶自訂順序（v1.6.0 task-004）。所有 /api/v1 請求在瀏覽器端以假資料回應，
// 不登入、不建立帳號、不寫入任何資料，可對任何環境執行（部署後以 E2E_BASE_URL 指向正式站）。
// 情境：S160-10、S160-11、S160-12、S160-13。

const ok = (data: unknown, code = 200): string =>
  JSON.stringify({ success: true, data, detail: null, response_code: code })
const fail = (status: number, detail: string): string =>
  JSON.stringify({ success: false, data: null, detail, response_code: status })

const uid = (n: number): string => `00000000-0000-4000-9160-${String(n).padStart(12, '0')}`
const NAMES = ['中信', '台新', '日幣', 'SmartMoney 歷史']

interface World {
  accounts: AccountResponse[]
  puts: string[][]
  failNextPut: boolean
}

function newWorld(): World {
  return {
    accounts: NAMES.map((name, i) => ({
      account_uid: uid(i + 1),
      name,
      balance: '1000.00',
      currency: name === '日幣' ? 'JPY' : 'TWD',
      color: '#8B6ED6',
      icon: 'wallet',
      sort_order: i,
    })),
    puts: [],
    failNextPut: false,
  }
}

async function mockBackend(page: Page, world: World): Promise<void> {
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/v1\//, '').replace(/\/$/, '')
    const method = request.method()
    const json = (status: number, body: string) => route.fulfill({ status, contentType: 'application/json', body })

    if (method === 'GET') {
      if (path === 'auth/me')
        return json(200, ok({ user_uid: 'u1', email: 'demo@example.com', has_pin: true, is_admin: false, must_change_password: false }))
      if (path === 'accounts') return json(200, ok({ items: world.accounts, total: world.accounts.length }))
      if (path === 'dashboard/exchange-rates') return json(200, ok({ rates: {} }))
      return json(200, ok({ items: [], total: 0 }))
    }
    if (method === 'PUT' && path === 'accounts/order') {
      const { account_uids } = request.postDataJSON() as { account_uids: string[] }
      world.puts.push(account_uids)
      if (world.failNextPut) {
        world.failNextPut = false
        return json(422, fail(422, '帳戶清單已變更，請重新整理後再排序'))
      }
      const byId = new Map(world.accounts.map((a) => [a.account_uid, a]))
      world.accounts = account_uids.map((id, i) => ({ ...byId.get(id)!, sort_order: i }))
      return json(200, ok({ items: world.accounts, total: world.accounts.length }))
    }
    return json(404, fail(404, `e2e mock 未處理 ${method} ${path}`))
  })
}

async function openAccounts(page: Page, world: World): Promise<void> {
  await mockBackend(page, world)
  await page.goto('/accounts')
  await expect(page.getByRole('button', { name: '編輯 中信' })).toBeVisible()
}

const cardOrder = async (page: Page): Promise<string[]> =>
  (
    await page
      .getByRole('button', { name: /^編輯 / })
      .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))
  ).map((label) => label.replace(/^編輯 /, ''))
const listOrder = (page: Page) => page.getByTestId('reorder-name').allTextContents()

for (const viewport of [
  { name: '桌面', size: { width: 1280, height: 800 }, touch: false },
  { name: '手機', size: { width: 390, height: 844 }, touch: true },
]) {
  test.describe(`帳戶排序（${viewport.name}）`, () => {
    test.use({ viewport: viewport.size, hasTouch: viewport.touch })

    test('S160-10 拖移「台新」到最上面並儲存', async ({ page }) => {
      const world = newWorld()
      await openAccounts(page, world)
      await page.getByRole('button', { name: '調整順序' }).click()
      await expect.poll(() => listOrder(page)).toEqual(NAMES)

      const handle = page.locator('li', { hasText: '台新' }).getByText('⠿')
      const target = page.locator('li', { hasText: '中信' })
      const from = (await handle.boundingBox())!
      const to = (await target.boundingBox())!
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
      await page.mouse.down()
      for (let step = 1; step <= 10; step++) {
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - ((from.y - to.y + 10) * step) / 10)
      }
      await page.mouse.up()
      await expect.poll(() => listOrder(page)).toEqual(['台新', '中信', '日幣', 'SmartMoney 歷史'])

      await page.getByRole('button', { name: '儲存', exact: true }).click()
      await expect.poll(() => cardOrder(page)).toEqual(['台新', '中信', '日幣', 'SmartMoney 歷史'])
      expect(world.puts).toEqual([[uid(2), uid(1), uid(3), uid(4)]])

      await page.reload()
      await expect.poll(() => cardOrder(page)).toEqual(['台新', '中信', '日幣', 'SmartMoney 歷史'])
    })

    test('S160-11 只用鍵盤：上移「台新」後儲存，並宣告新位置', async ({ page }) => {
      const world = newWorld()
      await openAccounts(page, world)
      await page.getByRole('button', { name: '調整順序' }).click()
      const up = page.getByRole('button', { name: '上移 台新' })
      await up.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('reorder-announcement')).toHaveText('台新，第 1 個，共 4 個')
      await expect(page.getByRole('button', { name: '上移 台新' })).toBeDisabled()
      await page.getByRole('button', { name: '儲存', exact: true }).focus()
      await page.keyboard.press('Enter')
      await expect.poll(() => cardOrder(page)).toEqual(['台新', '中信', '日幣', 'SmartMoney 歷史'])
      expect(world.puts).toHaveLength(1)
    })

    test('S160-12 取消：回到原順序且沒有送出', async ({ page }) => {
      const world = newWorld()
      await openAccounts(page, world)
      await page.getByRole('button', { name: '調整順序' }).click()
      await page.getByRole('button', { name: '下移 中信' }).click()
      await expect.poll(() => listOrder(page)).toEqual(['台新', '中信', '日幣', 'SmartMoney 歷史'])
      await page.getByRole('button', { name: '取消' }).click()
      await expect.poll(() => cardOrder(page)).toEqual(NAMES)
      expect(world.puts).toHaveLength(0)
    })

    test('S160-13 儲存失敗：回到原順序並顯示錯誤', async ({ page }) => {
      const world = newWorld()
      world.failNextPut = true
      await openAccounts(page, world)
      await page.getByRole('button', { name: '調整順序' }).click()
      await page.getByRole('button', { name: '上移 SmartMoney 歷史' }).click()
      await page.getByRole('button', { name: '儲存', exact: true }).click()
      await expect(page.getByRole('alert').filter({ hasText: '帳戶清單已變更，請重新整理後再排序' })).toBeVisible()
      await expect.poll(() => cardOrder(page)).toEqual(NAMES)
      expect(world.puts).toHaveLength(1)
    })
  })
}
