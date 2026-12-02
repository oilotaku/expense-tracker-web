import { expect, test, type Locator, type Page } from '@playwright/test'
import type { AccountResponse } from '../src/lib/api/accountsApi'
import type { FinancialAssetResponse, NetWorthResponse } from '../src/lib/api/assetsApi'
import type {
  AssetTradeListResponse,
  AssetTradeResponse,
  AssetTradeResult,
  BuyAssetRequest,
  RealizedSummaryResponse,
  SellAssetRequest,
} from '../src/lib/api/assetTradesApi'
import type { TransactionResponse } from '../src/lib/api/transactionsApi'

// e2e：資產買賣流程（v1.3.0 task-008）。所有 /api/v1 請求在瀏覽器端以「記憶體狀態機」回應：
// 買入 → 持股出現；賣出 → 持股減少或消失、已實現損益出現；刪除持股 → 成交紀錄與損益保留。
// 不登入、不建立帳號、不寫入任何資料，可對任何環境執行（部署後以 E2E_BASE_URL 指向正式站）。
// 假資料型別從 src/lib/api 匯入（FE-066 精神）：回應形狀漂移時 typecheck 會擋下。
// 情境：S130-01（買入 → 持股出現 2330 100 股）、S130-05（全部賣出 → 持股消失、損益 −4,000）、
// S130-10（交易清單買入／賣出兩列，篩選「買賣」只剩兩列）、S130-13（全年損益 −9,000）、
// S130-19（刪除持股後損益區仍在）。

const ok = (data: unknown, code = 200): string =>
  JSON.stringify({ success: true, data, detail: null, response_code: code })
const fail = (status: number, detail: string): string =>
  JSON.stringify({ success: false, data: null, detail, response_code: status })

const uid = (prefix: number, n: number): string =>
  `00000000-0000-4000-${String(prefix).padStart(4, '0')}-${String(n).padStart(12, '0')}`

const BANK: AccountResponse = {
  account_uid: uid(9000, 1), name: '銀行', balance: '500000.00', currency: 'TWD', color: '#8B6ED6', icon: 'wallet',
}
const USD_ACCOUNT: AccountResponse = {
  account_uid: uid(9000, 2), name: '美金帳戶', balance: '500.00', currency: 'USD', color: '#8B6ED6', icon: 'wallet',
}

const THIS_YEAR = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date()).slice(0, 4))
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date())

// ---- 十進位字串運算（BigInt，不用浮點數）----

const cents = (text: string): bigint => {
  const [i = '0', f = ''] = text.split('.')
  const neg = i.startsWith('-')
  const value = BigInt(`${neg ? i.slice(1) : i}${f.padEnd(2, '0').slice(0, 2)}`)
  return neg ? -value : value
}
const fromScaled = (value: bigint, scale: number): string => {
  const neg = value < 0n
  const digits = (neg ? -value : value).toString().padStart(scale + 1, '0')
  return `${neg ? '-' : ''}${digits.slice(0, -scale)}.${digits.slice(-scale)}`
}
const money = (value: bigint): string => fromScaled(value, 2)
const scaled4 = (text: string): bigint => {
  const [i = '0', f = ''] = text.split('.')
  return BigInt(`${i}${f.padEnd(4, '0').slice(0, 4)}`)
}
const factor = (assetType: string, unit: string): bigint =>
  (assetType === 'stock' && unit === '張') ? 1000n : (assetType === 'metal' && unit === '兩') ? 10n : 1n

// ---- 記憶體狀態 ----

interface World {
  accounts: AccountResponse[]
  assets: FinancialAssetResponse[]
  trades: AssetTradeResponse[] // 新到舊
  transactions: TransactionResponse[] // 新到舊
  seq: number
}

function holding(name: string, quantity: string, principal: string): FinancialAssetResponse {
  return {
    financial_asset_uid: uid(7000, Number(name)),
    asset_type: 'stock',
    name,
    input_quantity: `${quantity}.0000`,
    input_unit: '股',
    base_quantity: `${quantity}.0000`,
    principal_amount: principal,
  }
}

function tradeRow(n: number, over: Partial<AssetTradeResponse>): AssetTradeResponse {
  return {
    asset_trade_uid: uid(8000, n),
    financial_asset_uid: uid(7000, 2330),
    account_uid: BANK.account_uid,
    asset_type: 'stock',
    asset_name: '2330',
    side: 'buy',
    trade_date: `${THIS_YEAR}-01-10`,
    input_quantity: '100.0000',
    input_unit: '股',
    amount: '102145.00',
    cost: null,
    realized_gain: null,
    has_removed_holding: false,
    deletable: false,
    ...over,
  }
}

function tradeTransaction(trade: AssetTradeResponse): TransactionResponse {
  return {
    transaction_uid: uid(6000, Number(trade.asset_trade_uid.slice(-4))),
    account_uid: trade.account_uid,
    category_uid: null,
    transaction_date: `${trade.trade_date}T12:00:00+08:00`,
    description: '',
    amount: trade.amount,
    transaction_type: 'trade',
    payment_method: '',
    tags: [],
    transfer_group_uid: null,
    transfer_direction: null,
    transfer_counterpart_account_uid: null,
    trade: {
      asset_trade_uid: trade.asset_trade_uid,
      side: trade.side,
      asset_name: trade.asset_name,
      asset_type: trade.asset_type,
      input_quantity: trade.input_quantity,
      input_unit: trade.input_unit,
    },
  }
}

const LUNCH: TransactionResponse = {
  transaction_uid: uid(6000, 9999),
  account_uid: BANK.account_uid,
  category_uid: uid(5000, 1),
  transaction_date: `${TODAY}T08:00:00+08:00`,
  description: '一般午餐',
  amount: '120.00',
  transaction_type: 'expense',
  payment_method: 'cash',
  tags: [],
  transfer_group_uid: null,
  transfer_direction: null,
  transfer_counterpart_account_uid: null,
  trade: null,
}

function newWorld(preset: 'empty' | 'holding' | 'trades' | 'two-sells' | 'partial-sold'): World {
  const world: World = { accounts: [{ ...BANK }, { ...USD_ACCOUNT }], assets: [], trades: [], transactions: [], seq: 100 }
  if (preset === 'holding') {
    world.assets = [holding('2330', '100', '102145.00')]
  }
  if (preset === 'trades') {
    // 買入 100 股花 102,145；賣出 50 股收 49,000（成本 51,072、損益 −2,072）
    const buy = tradeRow(1, { trade_date: `${THIS_YEAR}-01-10` })
    const sell = tradeRow(2, {
      side: 'sell', trade_date: `${THIS_YEAR}-01-20`, input_quantity: '50.0000', amount: '49000.00',
      cost: '51072.00', realized_gain: '-2072.00', deletable: true,
    })
    world.assets = [holding('2330', '50', '51073.00')]
    world.trades = [sell, buy]
    world.transactions = [LUNCH, tradeTransaction(sell), tradeTransaction(buy)]
  }
  if (preset === 'two-sells') {
    // 兩檔都賣光並已移除持股：−4,000（1 月）與 −5,000（2 月）合計 −9,000
    const sellA = tradeRow(3, {
      side: 'sell', trade_date: `${THIS_YEAR}-02-10`, amount: '98145.00', cost: '102145.00', realized_gain: '-4000.00',
      has_removed_holding: true,
    })
    const sellB = tradeRow(4, {
      side: 'sell', trade_date: `${THIS_YEAR}-01-15`, asset_name: '0050', financial_asset_uid: uid(7000, 50),
      amount: '45000.00', cost: '50000.00', realized_gain: '-5000.00', has_removed_holding: true,
    })
    world.trades = [sellA, sellB]
    world.transactions = [tradeTransaction(sellA), tradeTransaction(sellB)]
  }
  if (preset === 'partial-sold') {
    const buy = tradeRow(1, {})
    const sell = tradeRow(2, {
      side: 'sell', trade_date: `${THIS_YEAR}-01-20`, input_quantity: '50.0000', amount: '49000.00',
      cost: '51072.00', realized_gain: '-2072.00', deletable: true,
    })
    world.assets = [holding('2330', '50', '51073.00')]
    world.trades = [sell, buy]
    world.transactions = [tradeTransaction(sell), tradeTransaction(buy)]
  }
  return world
}

// ---- API 路由 ----

function sortNewestFirst<T>(items: T[], dateOf: (item: T) => string): T[] {
  return [...items].sort((a, b) => dateOf(b).localeCompare(dateOf(a)))
}

function realizedSummary(world: World, year: number): RealizedSummaryResponse {
  const totals = new Array<bigint>(12).fill(0n)
  for (const t of world.trades) {
    if (t.side !== 'sell' || t.realized_gain === null || Number(t.trade_date.slice(0, 4)) !== year) continue
    const index = Number(t.trade_date.slice(5, 7)) - 1
    totals[index] = (totals[index] ?? 0n) + cents(t.realized_gain)
  }
  return {
    year,
    total: money(totals.reduce((sum, v) => sum + v, 0n)),
    months: totals.map((v, i) => ({ month: i + 1, total: money(v) })),
  }
}

function netWorth(world: World): NetWorthResponse {
  return {
    total_assets: '0', total_liabilities: '0', net_worth: '0', accounts: [],
    assets: world.assets.map((a) => ({
      financial_asset_uid: a.financial_asset_uid, asset_type: a.asset_type, name: a.name,
      market_value: a.principal_amount ?? '0.00', principal_amount: a.principal_amount, gain_percent: null,
    })),
  }
}

function applyBuy(world: World, req: BuyAssetRequest): AssetTradeResult {
  const baseAdded = scaled4(req.input_quantity) * factor(req.asset_type, req.input_unit)
  let asset = world.assets.find((a) => a.asset_type === req.asset_type && a.name === req.name)
  if (asset) {
    const base = scaled4(asset.base_quantity) + baseAdded
    asset.base_quantity = fromScaled(base, 4)
    asset.input_quantity = fromScaled(base / factor(asset.asset_type, asset.input_unit), 4)
    asset.principal_amount = money(cents(asset.principal_amount ?? '0') + cents(req.amount))
  } else {
    asset = {
      financial_asset_uid: uid(7000, world.seq++), asset_type: req.asset_type, name: req.name,
      input_quantity: fromScaled(scaled4(req.input_quantity), 4), input_unit: req.input_unit,
      base_quantity: fromScaled(baseAdded, 4), principal_amount: money(cents(req.amount)),
    }
    world.assets.push(asset)
  }
  const trade = tradeRow(world.seq++, {
    financial_asset_uid: asset.financial_asset_uid, account_uid: req.account_uid, asset_type: req.asset_type,
    asset_name: req.name, side: 'buy', trade_date: req.trade_date ?? TODAY,
    input_quantity: fromScaled(scaled4(req.input_quantity), 4), input_unit: req.input_unit,
    amount: money(cents(req.amount)), deletable: true,
  })
  world.trades.unshift(trade)
  world.transactions.unshift(tradeTransaction(trade))
  const account = world.accounts.find((a) => a.account_uid === req.account_uid)
  if (account) account.balance = money(cents(account.balance) - cents(req.amount))
  return { trade, asset: { ...asset }, removed: false }
}

function applySell(world: World, req: SellAssetRequest): AssetTradeResult | string {
  const asset = world.assets.find((a) => a.financial_asset_uid === req.financial_asset_uid)
  if (!asset) return '找不到持股'
  const held = scaled4(asset.base_quantity)
  const sold = scaled4(req.input_quantity) * factor(asset.asset_type, req.input_unit)
  if (sold <= 0n || sold > held) return '賣出數量超過持有數量'
  const principal = cents(asset.principal_amount ?? '0')
  const removed = sold === held
  let cost = principal
  if (!removed) {
    let remaining = (principal * (held - sold) * 2n + held) / (held * 2n)
    if (remaining < 1n) remaining = 1n
    cost = principal - remaining
  }
  const before: FinancialAssetResponse = { ...asset }
  if (removed) {
    world.assets = world.assets.filter((a) => a !== asset)
  } else {
    asset.base_quantity = fromScaled(held - sold, 4)
    asset.input_quantity = fromScaled((held - sold) / factor(asset.asset_type, asset.input_unit), 4)
    asset.principal_amount = money(principal - cost)
  }
  const amount = cents(req.amount)
  const trade = tradeRow(world.seq++, {
    financial_asset_uid: asset.financial_asset_uid, account_uid: req.account_uid, asset_type: asset.asset_type,
    asset_name: asset.name, side: 'sell', trade_date: req.trade_date ?? TODAY,
    input_quantity: fromScaled(scaled4(req.input_quantity), 4), input_unit: req.input_unit,
    amount: money(amount), cost: money(cost), realized_gain: money(amount - cost), deletable: true,
  })
  world.trades.unshift(trade)
  world.transactions.unshift(tradeTransaction(trade))
  const account = world.accounts.find((a) => a.account_uid === req.account_uid)
  if (account) account.balance = money(cents(account.balance) + amount)
  return { trade, asset: removed ? before : { ...asset }, removed }
}

async function mockBackend(page: Page, world: World): Promise<URLSearchParams[]> {
  const today = TODAY
  const statics: Record<string, string> = {
    'auth/me': ok({ user_uid: 'u1', email: 'demo@example.com', has_pin: true, is_admin: false, must_change_password: false }),
    'dashboard/summary': ok({
      period: 'month', date_from: today, date_to: today, income: '0.00', expense: '0.00', balance: '0.00', budget_remaining: '0.00',
    }),
    'dashboard/category-breakdown': ok({ items: [] }),
    'dashboard/trend': ok({ items: [] }),
    'dashboard/exchange-rates': ok({ rates: {} }),
    categories: ok({
      items: [{ category_uid: uid(5000, 1), name: '餐飲', color: '#8B6ED6', icon: 'other' }], total: 1,
    }),
  }
  const transactionQueries: URLSearchParams[] = []

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.replace(/^.*\/api\/v1\//, '').replace(/\/$/, '')
    const method = request.method()
    const json = (status: number, body: string) => route.fulfill({ status, contentType: 'application/json', body })

    if (method === 'GET') {
      if (path === 'accounts') return json(200, ok({ items: world.accounts, total: world.accounts.length }))
      if (path === 'financial-assets') return json(200, ok({ items: world.assets, total: world.assets.length }))
      if (path === 'liabilities') return json(200, ok({ items: [], total: 0 }))
      if (path === 'net-worth') return json(200, ok(netWorth(world)))
      if (path === 'asset-trades/realized-summary') {
        return json(200, ok(realizedSummary(world, Number(url.searchParams.get('year') ?? THIS_YEAR))))
      }
      if (path === 'asset-trades') {
        const side = url.searchParams.get('side')
        const year = url.searchParams.get('year')
        const items = sortNewestFirst(world.trades, (t) => t.trade_date).filter(
          (t) => (!side || t.side === side) && (!year || t.trade_date.startsWith(`${year}-`)),
        )
        const body: AssetTradeListResponse = { items, total: items.length }
        return json(200, ok(body))
      }
      if (path === 'transactions') {
        transactionQueries.push(url.searchParams)
        const type = url.searchParams.get('transaction_type')
        const limit = Number(url.searchParams.get('limit') ?? 50)
        const offset = Number(url.searchParams.get('offset') ?? 0)
        const items = sortNewestFirst(world.transactions, (t) => t.transaction_date).filter(
          (t) => !type || t.transaction_type === type,
        )
        return json(200, ok({ items: items.slice(offset, offset + limit), total: items.length }))
      }
      return json(200, statics[path] ?? ok({ items: [], total: 0 }))
    }

    if (method === 'POST' && path === 'asset-trades/buy') {
      return json(201, ok(applyBuy(world, request.postDataJSON() as BuyAssetRequest), 201))
    }
    if (method === 'POST' && path === 'asset-trades/sell') {
      const result = applySell(world, request.postDataJSON() as SellAssetRequest)
      return typeof result === 'string' ? json(422, fail(422, result)) : json(201, ok(result, 201))
    }
    if (method === 'DELETE' && path.startsWith('financial-assets/')) {
      const assetUid = path.slice('financial-assets/'.length)
      world.assets = world.assets.filter((a) => a.financial_asset_uid !== assetUid)
      // 成交紀錄與已實現損益保留；持股已刪除 → 不可再還原
      for (const t of world.trades) {
        if (t.financial_asset_uid === assetUid) {
          t.has_removed_holding = true
          t.deletable = false
        }
      }
      return json(200, ok(null))
    }
    // 其餘寫入一律拒絕，避免測試意外假裝成功
    return json(404, fail(404, `e2e mock 未處理 ${method} ${path}`))
  })
  return transactionQueries
}

// ---- 頁面小工具 ----

/** 欄位是 <label><span>名稱</span><input|select/></label>：以 span 文字定位同一個 label 內的控制項。 */
function field(scope: Page | Locator, label: string): Locator {
  // `has` 的內層 locator 以外層的 label 為根比對，必須從 page 起頭；scope 是 Locator（對話框、區塊）時
  // 若用 scope.locator 會把 scope 自己的選擇器串進去，變成「label 裡面找對話框」而永遠找不到（fixed §15）
  const root = 'goto' in scope ? scope : scope.page()
  return scope
    .locator('label', { has: root.locator('span', { hasText: new RegExp(`^${label}$`) }) })
    .locator('input, select')
}

function holdingsSection(page: Page): Locator {
  return page.locator('section', { has: page.getByRole('heading', { name: '金融資產清單' }) })
}
function realizedSection(page: Page): Locator {
  return page.locator('section', { has: page.getByRole('heading', { name: '已實現損益' }) })
}
function historySection(page: Page): Locator {
  return page.locator('section', { has: page.getByRole('heading', { name: '成交紀錄' }) })
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(0)
}

async function openAssets(page: Page): Promise<void> {
  await page.goto('/assets')
  await expect(page.getByRole('heading', { name: '金融資產清單' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '已實現損益' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '成交紀錄' })).toBeVisible()
}

const VIEWPORTS = [
  { label: '手機 390', width: 390, height: 844, isMobile: true },
  { label: '桌機 1280', width: 1280, height: 900, isMobile: false },
]

for (const { label, width, height, isMobile } of VIEWPORTS) {
  test.describe(label, () => {
    test.use({ viewport: { width, height } })

    test(`S130-01 ${label}：資產頁買入 2330 100 股 → 持股清單出現`, async ({ page }) => {
      const world = newWorld('empty')
      await mockBackend(page, world)
      await openAssets(page)
      await expect(holdingsSection(page).getByText('尚未新增任何金融資產')).toBeVisible()
      await expect(page.getByRole('button', { name: '登錄已持有的部位' })).toBeVisible()

      await holdingsSection(page).getByRole('button', { name: '買入', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      // 帳戶只列 TWD
      await expect(field(dialog, '帳戶').locator('option')).toHaveCount(1)
      await expect(field(dialog, '帳戶')).toContainText('銀行')
      await expect(field(dialog, '帳戶')).not.toContainText('美金帳戶')
      await field(dialog, '資產類型').selectOption({ label: '台股' })
      await field(dialog, '代號 / 名稱').fill('2330')
      await field(dialog, '數量').fill('100')
      await field(dialog, '單位').selectOption('股')
      await field(dialog, '實付金額').fill('102145')
      await dialog.getByRole('button', { name: '確認買入' }).click()

      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('status').filter({ hasText: '已買入2330' })).toBeVisible()
      await expect(page.getByRole('button', { name: '賣出 2330' })).toBeVisible()
      await expect(holdingsSection(page)).toContainText(/2330[\s\S]*100(\.0+)? 股/)
      await expect(historySection(page).getByRole('listitem', { name: `${TODAY} 2330 買入` })).toBeVisible()
      expect(world.accounts[0]?.balance).toBe('397855.00')
      await expectNoHorizontalOverflow(page)
    })

    test(`S130-05 ${label}：全部賣出 → 持股消失、已實現損益出現 −4,000`, async ({ page }) => {
      const world = newWorld('holding')
      await mockBackend(page, world)
      await openAssets(page)
      await expect(holdingsSection(page)).toContainText(/2330[\s\S]*100(\.0+)? 股/)
      await expect(realizedSection(page).getByText('這一年沒有賣出紀錄')).toBeVisible()

      await page.getByRole('button', { name: '賣出 2330' }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading', { name: '賣出 2330' })).toBeVisible()
      await field(dialog, '賣出數量').fill('100')
      await field(dialog, '單位').selectOption('股')
      await field(dialog, '實收金額').fill('98145')
      await dialog.getByRole('button', { name: '確認賣出' }).click()

      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('status').filter({ hasText: '持股已移除' })).toBeVisible()
      await expect(page.getByRole('button', { name: '賣出 2330' })).toHaveCount(0)
      await expect(holdingsSection(page)).not.toContainText('2330')
      await expect(page.getByTestId('realized-year-total')).toContainText(/-NT\$4,000/)
      await expect(realizedSection(page).getByRole('list', { name: '賣出明細' })).toContainText('2330')
      await expectNoHorizontalOverflow(page)
    })

    test(`S130-10 ${label}：交易清單出現買入與賣出兩列，篩選「買賣」只剩兩列`, async ({ page }) => {
      const world = newWorld('trades')
      const queries = await mockBackend(page, world)
      await page.goto('/transactions')
      const visible = (text: string | RegExp): Locator => page.getByText(text).filter({ visible: true })
      await expect(visible('買入 2330 100 股')).toHaveCount(1)
      await expect(visible('賣出 2330 50 股')).toHaveCount(1)
      await expect(visible('一般午餐')).toHaveCount(1)
      await expect(visible(/-102,145\s*TWD/)).toHaveCount(1)
      await expect(visible(/\+49,000\s*TWD/)).toHaveCount(1)
      if (!isMobile) await expect(page.locator('tbody tr', { hasText: '買入 2330 100 股' })).toContainText('買賣')

      // 手機的篩選欄位在「篩選」對話框內；桌機直接在頁面上
      let scope: Page | Locator = page
      if (isMobile) {
        await page.getByRole('button', { name: '篩選', exact: true }).click()
        scope = page.getByRole('dialog')
      }
      await expect(field(scope, '類型').locator('option[value="trade"]')).toHaveText('買賣')
      await field(scope, '類型').selectOption('trade')
      if (isMobile) {
        await page.getByRole('button', { name: '關閉' }).click()
        await expect(page.getByRole('dialog')).toHaveCount(0)
      }

      await expect(visible('一般午餐')).toHaveCount(0)
      await expect(visible('買入 2330 100 股')).toHaveCount(1)
      await expect(visible('賣出 2330 50 股')).toHaveCount(1)
      // 兩列都只有「在資產頁管理」，沒有編輯／刪除
      await expect(page.getByRole('link', { name: /在資產頁管理/ }).filter({ visible: true })).toHaveCount(2)
      await expect(page.getByRole('button', { name: /^(編輯|刪除)/ }).filter({ visible: true })).toHaveCount(0)
      expect(queries.some((q) => q.get('transaction_type') === 'trade')).toBe(true)
      await expectNoHorizontalOverflow(page)
    })

    test(`S130-13 ${label}：已實現損益全年合計 −9,000，列出兩筆賣出與月份合計`, async ({ page }) => {
      const world = newWorld('two-sells')
      await mockBackend(page, world)
      await openAssets(page)
      const section = realizedSection(page)
      await expect(section.getByText(`${THIS_YEAR} 全年合計`)).toBeVisible()
      await expect(page.getByTestId('realized-year-total')).toContainText(/-NT\$9,000/)
      await expect(section.getByRole('list', { name: '賣出明細' }).getByRole('listitem')).toHaveCount(2)
      const months = section.getByRole('list', { name: '每月已實現損益' })
      await expect(months.getByRole('listitem')).toHaveCount(2)
      await expect(months).toContainText(/1 月[\s\S]*-NT\$5,000/)
      await expect(months).toContainText(/2 月[\s\S]*-NT\$4,000/)
      // 「年度」是 label 內的文字節點（不在 span 裡），用 label 關聯定位
      await expect(section.getByLabel('年度')).toHaveValue(String(THIS_YEAR))
      await expectNoHorizontalOverflow(page)
    })

    test(`S130-19 ${label}：刪除持股後，已實現損益與成交紀錄仍在`, async ({ page }) => {
      const world = newWorld('partial-sold')
      await mockBackend(page, world)
      await openAssets(page)
      await expect(page.getByTestId('realized-year-total')).toContainText(/-NT\$2,072/)
      await expect(holdingsSection(page)).toContainText('2330')

      await page.getByRole('button', { name: '刪除 2330', exact: true }).click()
      const confirm = page.getByRole('dialog')
      await expect(confirm).toContainText('成交紀錄與已實現損益會保留')
      await confirm.getByRole('button', { name: '刪除', exact: true }).click()

      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('button', { name: '賣出 2330' })).toHaveCount(0)
      await expect(holdingsSection(page)).not.toContainText('2330')
      await expect(page.getByTestId('realized-year-total')).toContainText(/-NT\$2,072/)
      await expect(realizedSection(page).getByRole('list', { name: '賣出明細' })).toContainText('2330')
      await expect(historySection(page).getByText('（持股已刪除）')).toHaveCount(2)
      await expect(historySection(page).getByRole('listitem', { name: `${THIS_YEAR}-01-20 2330 賣出` })).toBeVisible()
      await expectNoHorizontalOverflow(page)
    })
  })
}
