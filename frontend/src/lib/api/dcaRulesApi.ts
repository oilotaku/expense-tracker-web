import { baseApi } from './baseApi'
import { unwrapData, type ApiResponse } from './types'

export interface DcaRuleResponse {
  recurring_rule_uid: string
  account_uid: string
  asset_name: string
  amount: string
  fee: string
  days_of_month: number[]
  anchor_date: string
  is_active: boolean
  last_generated_date: string | null
  next_due_date: string | null
}

export interface DcaRuleListResponse {
  items: DcaRuleResponse[]
  total: number
}

export interface DcaRuleCreateRequest {
  account_uid: string
  asset_name: string
  amount: string
  days_of_month: number[]
  fee: string
  anchor_date: string
}

export interface DcaRuleUpdateRequest extends Partial<DcaRuleCreateRequest> {
  recurring_rule_uid: string
  is_active?: boolean
}

const dcaRulesApi = baseApi
  .enhanceEndpoints({ addTagTypes: ['DcaRule'] })
  .injectEndpoints({
    endpoints: (build) => ({
      listDcaRules: build.query<DcaRuleListResponse, void>({
        query: () => 'dca-rules',
        transformResponse: (response: ApiResponse<DcaRuleListResponse>) => unwrapData(response),
        providesTags: (result) => [
          ...(result?.items ?? []).map((rule) => ({ type: 'DcaRule' as const, id: rule.recurring_rule_uid })),
          { type: 'DcaRule' as const, id: 'LIST' },
        ],
      }),
      createDcaRule: build.mutation<DcaRuleResponse, DcaRuleCreateRequest>({
        query: (body) => ({ url: 'dca-rules', method: 'POST', body }),
        transformResponse: (response: ApiResponse<DcaRuleResponse>) => unwrapData(response),
        invalidatesTags: [{ type: 'DcaRule', id: 'LIST' }],
      }),
      updateDcaRule: build.mutation<DcaRuleResponse, DcaRuleUpdateRequest>({
        query: ({ recurring_rule_uid, ...body }) => ({ url: `dca-rules/${recurring_rule_uid}`, method: 'PATCH', body }),
        transformResponse: (response: ApiResponse<DcaRuleResponse>) => unwrapData(response),
        invalidatesTags: (_result, _error, { recurring_rule_uid }) => [
          { type: 'DcaRule' as const, id: recurring_rule_uid },
          { type: 'DcaRule' as const, id: 'LIST' },
        ],
      }),
      deleteDcaRule: build.mutation<void, string>({
        query: (uid) => ({ url: `dca-rules/${uid}`, method: 'DELETE' }),
        transformResponse: () => undefined,
        invalidatesTags: (_result, _error, uid) => [
          { type: 'DcaRule' as const, id: uid },
          { type: 'DcaRule' as const, id: 'LIST' },
        ],
      }),
    }),
    overrideExisting: false,
  })

export const {
  useListDcaRulesQuery,
  useCreateDcaRuleMutation,
  useUpdateDcaRuleMutation,
  useDeleteDcaRuleMutation,
} = dcaRulesApi
