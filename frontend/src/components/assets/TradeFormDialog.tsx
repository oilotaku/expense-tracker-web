'use client'

import { useState, type FormEvent, type ReactNode } from 'react'
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query/react'
import type { SerializedError } from '@reduxjs/toolkit'
import { Dialog } from '@/components/common/Dialog'
import { useToast } from '@/hooks/useToast'
import type { AssetType, FinancialAssetResponse } from '@/lib/api/assetsApi'
import { useBuyAssetMutation, useSellAssetMutation } from '@/lib/api/assetTradesApi'
import { useListAccountOptionsQuery } from '@/lib/api/transactionsApi'
import { formatMoney } from '@/utils/format'

// ---- 預估成本／損益（平均成本，與後端同算法；全程 BigInt 整數運算，禁浮點數）----

const QTY_SCALE = 4
const MONEY_SCALE = 2

// 台股 1 張 = 1000 股、貴金屬 1 兩 = 10 錢（backend/app/utils/unit_conversion.py）
function unitFactor(assetType: AssetType, unit: string): bigint {
  if (assetType === 'stock' && unit === '張') return 1000n
  if (assetType === 'metal' && unit === '兩') return 10n
  return 1n
}

/** 十進位字串 → 放大 10^scale 的整數；格式不合或小數位超過 scale 回 null。 */
function parseScaled(text: string, scale: number): bigint | null {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(text.trim())
  if (!match) return null
  const fraction = match[2] ?? ''
  if (fraction.length > scale) return null
  return BigInt(match[1] + fraction.padEnd(scale, '0'))
}

function formatScaled(value: bigint, scale: number): string {
  const negative = value < 0n
  const digits = (negative ? -value : value).toString().padStart(scale + 1, '0')
  const body = `${digits.slice(0, -scale)}.${digits.slice(-scale)}`
  return negative ? `-${body}` : body
}

export interface SellEstimateInput {
  /** 持股目前的基本單位數量（股／錢），即 FinancialAssetResponse.base_quantity */
  baseQuantity: string
  /** 持股本金；null（舊持股）無法估算 */
  principal: string | null
  assetType: AssetType
  quantity: string
  unit: string
  /** 實收金額 */
  amount: string
}

export interface SellEstimate {
  cost: string
  gain: string
  soldAll: boolean
}

/**
 * 平均成本法：剩餘本金 = 本金 × 剩餘數量 ÷ 持有數量，四捨五入到 0.01（ROUND_HALF_UP），
 * 仍有剩餘時至少 0.01；成本 = 本金 − 剩餘本金，賣光時成本 = 全部本金。輸入不合法、
 * 本金為 null 或賣超過持有時回 null（顯示以送出後後端回傳值為準）。
 */
export function estimateSell(input: SellEstimateInput): SellEstimate | null {
  if (input.principal === null) return null
  const principal = parseScaled(input.principal, MONEY_SCALE)
  const held = parseScaled(input.baseQuantity, QTY_SCALE)
  const qty = parseScaled(input.quantity, QTY_SCALE)
  const amount = parseScaled(input.amount, MONEY_SCALE)
  if (principal === null || held === null || qty === null || amount === null) return null
  const sold = qty * unitFactor(input.assetType, input.unit)
  if (sold <= 0n || held <= 0n || sold > held) return null

  let cost: bigint
  const soldAll = sold === held
  if (soldAll) {
    cost = principal
  } else {
    const remaining = held - sold
    let remainingPrincipal = (principal * remaining * 2n + held) / (held * 2n)
    if (remainingPrincipal < 1n) remainingPrincipal = 1n
    cost = principal - remainingPrincipal
  }
  return {
    cost: formatScaled(cost, MONEY_SCALE),
    gain: formatScaled(amount - cost, MONEY_SCALE),
    soldAll,
  }
}

// ---- 共用小工具 ----

const ASSET_TYPE_OPTIONS: { value: AssetType; label: string }[] = [
  { value: 'stock', label: '台股' },
  { value: 'us_stock', label: '美股' },
  { value: 'metal', label: '貴金屬' },
  { value: 'fund', label: '基金' },
]

function unitOptionsFor(assetType: AssetType): readonly string[] {
  if (assetType === 'stock') return ['張', '股']
  if (assetType === 'us_stock') return ['股']
  if (assetType === 'fund') return ['單位']
  return ['兩', '錢']
}

function defaultUnitFor(assetType: AssetType): string {
  if (assetType === 'metal') return '錢'
  return unitOptionsFor(assetType)[0] ?? ''
}

/** 後端數量固定 4 位小數（"10.0000"），顯示時去掉多餘的 0。 */
function trimQuantity(text: string): string {
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text
}

function todayInTaipei(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date())
}

function getErrorMessage(error: FetchBaseQueryError | SerializedError | undefined): string {
  if (!error) return ''
  if ('status' in error) {
    const data = error.data
    if (data !== null && typeof data === 'object' && 'detail' in data && typeof data.detail === 'string') {
      return data.detail
    }
    return '發生錯誤，請稍後再試'
  }
  return error.message ?? '發生錯誤，請稍後再試'
}

const FIELD_CLASS = 'min-h-11 rounded-md border border-border bg-surface px-3 text-text-primary'

// ---- 對話框 ----

export interface TradeFormDialogProps {
  open: boolean
  mode: 'buy' | 'sell'
  /** 賣出模式必帶：要賣的持股 */
  asset?: FinancialAssetResponse
  onClose: () => void
}

export function TradeFormDialog({ open, mode, asset, onClose }: TradeFormDialogProps): ReactNode {
  const title = mode === 'buy' ? '買入' : `賣出 ${asset?.name ?? ''}`.trim()
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      description={mode === 'buy' ? '從帳戶付款買入，會扣帳戶餘額並記一筆買賣交易' : '賣出後把實收金額加回帳戶，並記錄損益'}
    >
      <TradeForm mode={mode} asset={asset} onClose={onClose} />
    </Dialog>
  )
}

interface TradeFormProps {
  mode: 'buy' | 'sell'
  asset?: FinancialAssetResponse
  onClose: () => void
}

function TradeForm({ mode, asset, onClose }: TradeFormProps): ReactNode {
  const toast = useToast()
  const { data: accountOptions } = useListAccountOptionsQuery()
  const [buyAsset, buyState] = useBuyAssetMutation()
  const [sellAsset, sellState] = useSellAssetMutation()

  const twdAccounts = (accountOptions ?? []).filter((account) => account.currency === 'TWD')
  const [accountUid, setAccountUid] = useState('')
  const effectiveAccountUid = twdAccounts.some((a) => a.account_uid === accountUid)
    ? accountUid
    : (twdAccounts[0]?.account_uid ?? '')

  const [assetType, setAssetType] = useState<AssetType>(asset?.asset_type ?? 'stock')
  const [name, setName] = useState('')
  const [quantity, setQuantity] = useState('')
  const [unit, setUnit] = useState(asset?.input_unit ?? defaultUnitFor('stock'))
  const [amount, setAmount] = useState('')
  const [tradeDate, setTradeDate] = useState(todayInTaipei)

  const isBuy = mode === 'buy'
  const effectiveType = isBuy ? assetType : (asset?.asset_type ?? assetType)
  const isLoading = isBuy ? buyState.isLoading : sellState.isLoading
  const error = isBuy ? buyState.error : sellState.error

  const estimate =
    !isBuy && asset
      ? estimateSell({
          baseQuantity: asset.base_quantity,
          principal: asset.principal_amount,
          assetType: asset.asset_type,
          quantity,
          unit,
          amount,
        })
      : null

  function handleTypeChange(next: AssetType): void {
    setAssetType(next)
    setUnit(defaultUnitFor(next))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    const common = {
      account_uid: effectiveAccountUid,
      input_quantity: quantity,
      input_unit: unit,
      amount,
      trade_date: tradeDate,
    }
    try {
      if (isBuy) {
        const result = await buyAsset({
          ...common,
          asset_type: assetType,
          // 美股代號一律大寫（同新增持股表單）；基金代號區分大小寫，原樣送出
          name: assetType === 'us_stock' ? name.trim().toUpperCase() : name.trim(),
        }).unwrap()
        const { trade } = result
        toast.success(`已買入${trade.asset_name} ${trimQuantity(trade.input_quantity)} ${trade.input_unit}`)
      } else {
        if (!asset) return
        const result = await sellAsset({ ...common, financial_asset_uid: asset.financial_asset_uid }).unwrap()
        const { trade } = result
        // 顯示一律以後端回傳的 realized_gain 為準（畫面上的預估只是送出前參考）
        const gainText =
          trade.realized_gain === null
            ? '（此持股無本金資料，未計損益）'
            : `，損益 ${formatMoney(trade.realized_gain, 'TWD', { signed: true })}`
        const removedText = result.removed ? '，持股已移除' : ''
        toast.success(
          `已賣出${trade.asset_name} ${trimQuantity(trade.input_quantity)} ${trade.input_unit}${gainText}${removedText}`,
        )
      }
      onClose()
    } catch {
      // 後端 422／409 的 detail 由下方 error 區塊顯示，對話框保持開啟
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      {!isBuy && asset && (
        <p className="text-sm text-text-secondary">
          目前持有 {trimQuantity(asset.input_quantity)} {asset.input_unit}，本金{' '}
          {asset.principal_amount === null ? '—' : formatMoney(asset.principal_amount, 'TWD')}
        </p>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-sm text-text-secondary">帳戶</span>
        <select
          value={effectiveAccountUid}
          onChange={(event) => setAccountUid(event.target.value)}
          className={FIELD_CLASS}
        >
          {twdAccounts.map((account) => (
            <option key={account.account_uid} value={account.account_uid}>
              {account.name}（{formatMoney(account.balance, 'TWD')}）
            </option>
          ))}
        </select>
      </label>
      {isBuy && (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-sm text-text-secondary">資產類型</span>
            <select
              value={assetType}
              onChange={(event) => handleTypeChange(event.target.value as AssetType)}
              className={FIELD_CLASS}
            >
              {ASSET_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm text-text-secondary">代號 / 名稱</span>
            <input
              type="text"
              required
              maxLength={100}
              placeholder="證券代號，例：2330"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={FIELD_CLASS}
            />
          </label>
        </>
      )}
      <div className="flex gap-2">
        <label className="flex flex-1 flex-col gap-1">
          <span className="text-sm text-text-secondary">{isBuy ? '數量' : '賣出數量'}</span>
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            required
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            className={`${FIELD_CLASS} w-full`}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-text-secondary">單位</span>
          <select value={unit} onChange={(event) => setUnit(event.target.value)} className={FIELD_CLASS}>
            {unitOptionsFor(effectiveType).map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-text-secondary">{isBuy ? '實付金額' : '實收金額'}</span>
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          required
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          className={FIELD_CLASS}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm text-text-secondary">成交日期</span>
        <input
          type="date"
          required
          max={todayInTaipei()}
          value={tradeDate}
          onChange={(event) => setTradeDate(event.target.value)}
          className={FIELD_CLASS}
        />
      </label>
      {!isBuy && estimate && (
        <div className="flex flex-col gap-1 rounded-md bg-surface-sunken p-3 text-sm text-text-secondary" aria-live="polite">
          <p>
            預估成本（平均成本）<span data-testid="estimate-cost" className="tabular-nums text-text-primary">{formatMoney(estimate.cost, 'TWD')}</span>
          </p>
          <p>
            預估損益<span data-testid="estimate-gain" className="tabular-nums text-text-primary">{formatMoney(estimate.gain, 'TWD', { signed: true })}</span>
          </p>
          {estimate.soldAll && <p>這次會賣出全部持股，成交後此持股會從清單移除</p>}
          <p className="text-xs">實際損益以送出後的結果為準</p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger-700">
          {getErrorMessage(error)}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 min-w-11 rounded-md border border-border px-4 text-text-secondary can-hover:min-h-8"
        >
          取消
        </button>
        <button
          type="submit"
          disabled={isLoading || effectiveAccountUid === ''}
          className="min-h-11 min-w-11 rounded-md bg-primary-600 px-4 font-medium text-text-inverse hover:bg-primary-700 disabled:pointer-events-none disabled:opacity-50 can-hover:min-h-8"
        >
          {isLoading ? '送出中…' : isBuy ? '確認買入' : '確認賣出'}
        </button>
      </div>
    </form>
  )
}
