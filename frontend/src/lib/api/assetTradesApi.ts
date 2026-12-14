import { baseApi } from './baseApi'
import { unwrapData, type ApiResponse } from './types'
import type { AssetType, FinancialAssetResponse } from './assetsApi'

// FE-066：同 assetsApi.ts，型別手寫對齊 backend/app/schemas/asset_trade.py（task-002）。
// 數量與金額一律字串（DB-038），前端不轉 number。
export type TradeSide = 'buy' | 'sell'

export interface AssetTradeResponse {
  asset_trade_uid: string
  financial_asset_uid: string
  account_uid: string
  asset_type: AssetType
  asset_name: string
  side: TradeSide
  // YYYY-MM-DD 純日期
  trade_date: string
  input_quantity: string
  input_unit: string
  amount: string
  // 舊後端或既有交易可能沒有此欄位，缺少時依一般交易顯示。
  is_estimated?: boolean
  // 賣出才有；本金為 null 的舊持股為 null
  cost: string | null
  realized_gain: string | null
  has_removed_holding: boolean
  deletable: boolean
}

export interface AssetTradeResult {
  trade: AssetTradeResponse
  // 賣光時（removed=true）為移除前最後狀態
  asset: FinancialAssetResponse
  removed: boolean
}

export interface BuyAssetRequest {
  account_uid: string
  asset_type: AssetType
  name: string
  input_quantity: string
  input_unit: string
  amount: string
  trade_date?: string
}

export interface SellAssetRequest {
  account_uid: string
  financial_asset_uid: string
  input_quantity: string
  input_unit: string
  amount: string
  trade_date?: string
}

export interface AssetTradeListRequest {
  side?: TradeSide
  year?: number
}

export interface AssetTradeListResponse {
  items: AssetTradeResponse[]
  total: number
}

export interface RealizedSummaryMonth {
  month: number
  total: string
}

export interface RealizedSummaryResponse {
  year: number
  total: string
  months: RealizedSummaryMonth[]
}

// 買賣會動到持股、淨資產、帳戶餘額、交易清單（多一筆 trade 列）與總覽；tag 名稱沿用各 slice 既有的。
const assetTradesApi = baseApi
  .enhanceEndpoints({
    addTagTypes: ['AssetTrade', 'FinancialAsset', 'NetWorth', 'Account', 'Transaction', 'DashboardSummary'],
  })
  .injectEndpoints({
    endpoints: (build) => ({
      buyAsset: build.mutation<AssetTradeResult, BuyAssetRequest>({
        query: (body) => ({ url: 'asset-trades/buy', method: 'POST', body }),
        transformResponse: (res: ApiResponse<AssetTradeResult>) => unwrapData(res),
        invalidatesTags: [
          { type: 'AssetTrade', id: 'LIST' },
          { type: 'FinancialAsset', id: 'LIST' },
          { type: 'NetWorth', id: 'SUMMARY' },
          { type: 'Account', id: 'LIST' },
          { type: 'Transaction', id: 'LIST' },
          { type: 'DashboardSummary', id: 'SUMMARY' },
        ],
      }),
      sellAsset: build.mutation<AssetTradeResult, SellAssetRequest>({
        query: (body) => ({ url: 'asset-trades/sell', method: 'POST', body }),
        transformResponse: (res: ApiResponse<AssetTradeResult>) => unwrapData(res),
        invalidatesTags: [
          { type: 'AssetTrade', id: 'LIST' },
          { type: 'FinancialAsset', id: 'LIST' },
          { type: 'NetWorth', id: 'SUMMARY' },
          { type: 'Account', id: 'LIST' },
          { type: 'Transaction', id: 'LIST' },
          { type: 'DashboardSummary', id: 'SUMMARY' },
        ],
      }),
      listAssetTrades: build.query<AssetTradeListResponse, AssetTradeListRequest | void>({
        query: (params) => ({ url: 'asset-trades', params: params ?? undefined }),
        transformResponse: (res: ApiResponse<AssetTradeListResponse>) => unwrapData(res),
        providesTags: [{ type: 'AssetTrade', id: 'LIST' }],
      }),
      getRealizedSummary: build.query<RealizedSummaryResponse, number>({
        query: (year) => ({ url: 'asset-trades/realized-summary', params: { year } }),
        transformResponse: (res: ApiResponse<RealizedSummaryResponse>) => unwrapData(res),
        providesTags: [{ type: 'AssetTrade', id: 'LIST' }],
      }),
      // 刪除成功 data 恆為 null，不經 unwrapData（同 assetsApi.deleteLiability）。
      deleteAssetTrade: build.mutation<void, string>({
        query: (asset_trade_uid) => ({ url: `asset-trades/${asset_trade_uid}`, method: 'DELETE' }),
        transformResponse: () => undefined,
        invalidatesTags: [
          { type: 'AssetTrade', id: 'LIST' },
          { type: 'FinancialAsset', id: 'LIST' },
          { type: 'NetWorth', id: 'SUMMARY' },
          { type: 'Account', id: 'LIST' },
          { type: 'Transaction', id: 'LIST' },
          { type: 'DashboardSummary', id: 'SUMMARY' },
        ],
      }),
    }),
    overrideExisting: false,
  })

export const {
  useBuyAssetMutation,
  useSellAssetMutation,
  useListAssetTradesQuery,
  useGetRealizedSummaryQuery,
  useDeleteAssetTradeMutation,
} = assetTradesApi
