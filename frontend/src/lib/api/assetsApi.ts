import { baseApi } from './baseApi'
import { unwrapData, type ApiResponse } from './types'

// FE-066：型別本應由 openapi-typescript 對 backend /api/openapi.json codegen 產生，但本 repo
// 尚未接上該 pipeline（見 budgetsApi.ts / transactionsApi.ts 頂部同一備註）。這裡手寫對齊
// backend/app/schemas/financial_asset.py / liability.py / net_worth.py 的最小型別；codegen
// 接上後改成 `components['schemas']['FinancialAssetResponse']` 等型別。
export type AssetType = 'stock' | 'us_stock' | 'metal' | 'fund'

// backend/app/utils/unit_conversion.py：台股只收「張」「股」，美股只收「股」，貴金屬只收「兩」「錢」，
// 基金只收「單位」（→ ADR-0005）。
export type StockUnit = '張' | '股'
export type UsStockUnit = '股'
export type MetalUnit = '兩' | '錢'
export type FundUnit = '單位'

export interface FinancialAssetResponse {
  financial_asset_uid: string
  asset_type: AssetType
  name: string
  // Decimal 由後端 field_serializer 轉字串（DB-038），前端不解析成 number 以免精度誤差
  input_quantity: string
  input_unit: string
  base_quantity: string
  // 本金（原始購入成本），nullable：舊資產列可能沒有
  principal_amount: string | null
}

export interface FinancialAssetListResponse {
  items: FinancialAssetResponse[]
  total: number
}

export interface FinancialAssetCreateRequest {
  asset_type: AssetType
  name: string
  input_quantity: string
  input_unit: StockUnit | UsStockUnit | MetalUnit | FundUnit
  // backend FinancialAssetCreateRequest.principal_amount: Decimal = Field(gt=0, ...)，必填
  principal_amount: string
}

// asset_type 不可修改（後端不接受），故不含在 partial-update 欄位內（→ accountsApi.ts
// AccountUpdateRequest 同一 partial-update 慣例）。
export interface FinancialAssetUpdateRequest {
  financial_asset_uid: string
  name?: string
  input_quantity?: string
  input_unit?: StockUnit | UsStockUnit | MetalUnit | FundUnit
  principal_amount?: string
}

export interface LiabilityResponse {
  liability_uid: string
  name: string
  amount: string
  interest_rate: string | null
}

export interface LiabilityListResponse {
  items: LiabilityResponse[]
  total: number
}

export interface LiabilityCreateRequest {
  name: string
  amount: string
  interest_rate: string | null
}

export interface LiabilityUpdateRequest {
  liability_uid: string
  name?: string
  amount?: string
  interest_rate?: string | null
}

export interface LiabilityRepayRequest {
  liability_uid: string
  amount: string
  account_uid: string
  // 選填：未帶時後端記到使用者的「其他」分類、支付方式存空字串
  category_uid?: string
  payment_method?: string
}

export interface NetWorthAssetItem {
  financial_asset_uid: string
  asset_type: AssetType
  name: string
  market_value: string
  // 本金為 null（舊資產列）或後端算不出漲跌幅時，gain_percent 也是 null——
  // 不是「漲跌 0%」，前端顯示上要區分（→ backend/app/schemas/net_worth.py 註解）。
  principal_amount: string | null
  gain_percent: string | null
}

export interface NetWorthAccountItem {
  account_uid: string
  converted_balance: string
}

export interface NetWorthResponse {
  total_assets: string
  total_liabilities: string
  net_worth: string
  assets: NetWorthAssetItem[]
  // 外幣帳戶換算成 TWD 後的金額（使用者回報「帳戶總覽外幣要額外顯示換算 NT$」的需求）；
  // 只有非 TWD 帳戶會出現在這裡（→ backend/app/schemas/net_worth.py 註解），TWD 帳戶本身
  // 就是 TWD 金額，不需要換算。
  accounts: NetWorthAccountItem[]
  // v1.8.0：這次結果有沒有用到「上一次成功查到的舊價」，以及其中最舊一筆的查價時間（ISO 8601 UTC；
  // 沒用到舊價時為 null）。標為可省略：舊後端或 route mock 沒帶時視為不含舊價。
  prices_stale?: boolean
  prices_as_of?: string | null
}

const assetsApi = baseApi
  .enhanceEndpoints({ addTagTypes: ['FinancialAsset', 'Liability', 'NetWorth', 'Transaction', 'AssetTrade'] })
  .injectEndpoints({
    endpoints: (build) => ({
      listFinancialAssets: build.query<FinancialAssetListResponse, void>({
        query: () => 'financial-assets',
        transformResponse: (res: ApiResponse<FinancialAssetListResponse>) => unwrapData(res),
        providesTags: (result) => [
          ...(result?.items ?? []).map((a) => ({
            type: 'FinancialAsset' as const,
            id: a.financial_asset_uid,
          })),
          { type: 'FinancialAsset' as const, id: 'LIST' },
        ],
      }),
      createFinancialAsset: build.mutation<FinancialAssetResponse, FinancialAssetCreateRequest>({
        query: (body) => ({ url: 'financial-assets', method: 'POST', body }),
        transformResponse: (res: ApiResponse<FinancialAssetResponse>) => unwrapData(res),
        invalidatesTags: [
          { type: 'FinancialAsset', id: 'LIST' },
          { type: 'NetWorth', id: 'SUMMARY' },
        ],
      }),
      updateFinancialAsset: build.mutation<FinancialAssetResponse, FinancialAssetUpdateRequest>({
        query: ({ financial_asset_uid, ...body }) => ({
          url: `financial-assets/${financial_asset_uid}`,
          method: 'PATCH',
          body,
        }),
        transformResponse: (res: ApiResponse<FinancialAssetResponse>) => unwrapData(res),
        // 數量／本金變動會影響淨資產彙總，同 createFinancialAsset 一併 invalidate NetWorth SUMMARY
        invalidatesTags: (_result, _error, { financial_asset_uid }) => [
          { type: 'FinancialAsset' as const, id: financial_asset_uid },
          { type: 'FinancialAsset' as const, id: 'LIST' },
          { type: 'NetWorth' as const, id: 'SUMMARY' },
        ],
      }),
      // 刪除持股（軟刪）：成交紀錄與已實現損益保留；data 恆為 null，不經 unwrapData。
      // 成交紀錄的 has_removed_holding／deletable 會變，故一併 invalidate AssetTrade LIST。
      deleteFinancialAsset: build.mutation<void, string>({
        query: (financial_asset_uid) => ({ url: `financial-assets/${financial_asset_uid}`, method: 'DELETE' }),
        transformResponse: () => undefined,
        invalidatesTags: (_result, _error, financial_asset_uid) => [
          { type: 'FinancialAsset' as const, id: financial_asset_uid },
          { type: 'FinancialAsset' as const, id: 'LIST' },
          { type: 'NetWorth' as const, id: 'SUMMARY' },
          { type: 'AssetTrade' as const, id: 'LIST' },
        ],
      }),
      listLiabilities: build.query<LiabilityListResponse, void>({
        query: () => 'liabilities',
        transformResponse: (res: ApiResponse<LiabilityListResponse>) => unwrapData(res),
        providesTags: (result) => [
          ...(result?.items ?? []).map((l) => ({
            type: 'Liability' as const,
            id: l.liability_uid,
          })),
          { type: 'Liability' as const, id: 'LIST' },
        ],
      }),
      createLiability: build.mutation<LiabilityResponse, LiabilityCreateRequest>({
        query: (body) => ({ url: 'liabilities', method: 'POST', body }),
        transformResponse: (res: ApiResponse<LiabilityResponse>) => unwrapData(res),
        invalidatesTags: [
          { type: 'Liability', id: 'LIST' },
          { type: 'NetWorth', id: 'SUMMARY' },
        ],
      }),
      updateLiability: build.mutation<LiabilityResponse, LiabilityUpdateRequest>({
        query: ({ liability_uid, ...body }) => ({
          url: `liabilities/${liability_uid}`,
          method: 'PATCH',
          body,
        }),
        transformResponse: (res: ApiResponse<LiabilityResponse>) => unwrapData(res),
        // 還款會改動 amount，影響淨資產彙總，同 createLiability 一併 invalidate NetWorth SUMMARY
        invalidatesTags: (_result, _error, { liability_uid }) => [
          { type: 'Liability' as const, id: liability_uid },
          { type: 'Liability' as const, id: 'LIST' },
          { type: 'NetWorth' as const, id: 'SUMMARY' },
        ],
      }),
      repayLiability: build.mutation<LiabilityResponse, LiabilityRepayRequest>({
        query: ({ liability_uid, ...body }) => ({
          url: `liabilities/${liability_uid}/repay`,
          method: 'POST',
          body,
        }),
        transformResponse: (res: ApiResponse<LiabilityResponse>) => unwrapData(res),
        // 還款會建立一筆交易並改動 amount，一併 invalidate Transaction LIST（讓交易頁/Dashboard
        // 反映這筆還款）與 NetWorth SUMMARY（同 updateLiability 既有慣例）
        invalidatesTags: (_result, _error, { liability_uid }) => [
          { type: 'Liability' as const, id: liability_uid },
          { type: 'Liability' as const, id: 'LIST' },
          { type: 'NetWorth' as const, id: 'SUMMARY' },
          { type: 'Transaction' as const, id: 'LIST' },
        ],
      }),
      // 刪除成功回應為 ApiResponse[None]（data 恆為 null），與「data 為 null 視為錯誤」的
      // unwrapData 語意衝突（→ accountsApi.ts deleteAccount 同寫法），不經 unwrapData。
      deleteLiability: build.mutation<void, string>({
        query: (liability_uid) => ({ url: `liabilities/${liability_uid}`, method: 'DELETE' }),
        transformResponse: () => undefined,
        invalidatesTags: (_result, _error, liability_uid) => [
          { type: 'Liability' as const, id: liability_uid },
          { type: 'Liability' as const, id: 'LIST' },
          { type: 'NetWorth' as const, id: 'SUMMARY' },
        ],
      }),
      // task-016 彙總 API：可回 424（上游報價來源暫時不可用，非 5xx），呼叫端需分開處理
      // 一般錯誤與 424，不可讓整頁崩潰（見 dashboard/page.tsx）。
      getNetWorth: build.query<NetWorthResponse, void>({
        query: () => 'net-worth',
        transformResponse: (res: ApiResponse<NetWorthResponse>) => unwrapData(res),
        providesTags: [{ type: 'NetWorth', id: 'SUMMARY' }],
      }),
    }),
    overrideExisting: false,
  })

export const {
  useListFinancialAssetsQuery,
  useCreateFinancialAssetMutation,
  useUpdateFinancialAssetMutation,
  useDeleteFinancialAssetMutation,
  useListLiabilitiesQuery,
  useCreateLiabilityMutation,
  useUpdateLiabilityMutation,
  useRepayLiabilityMutation,
  useDeleteLiabilityMutation,
  useGetNetWorthQuery,
} = assetsApi
