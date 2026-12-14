import { createElement, type ReactNode } from 'react'
import { renderHook, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { Provider } from 'react-redux'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { makeStore } from '@/store/store'
import { useCreateDcaRuleMutation, useDeleteDcaRuleMutation, useListDcaRulesQuery, useUpdateDcaRuleMutation } from './dcaRulesApi'

const URL = 'http://localhost:8000/api/v1/dca-rules'
const RULE = { recurring_rule_uid: 'r1', account_uid: 'a1', asset_name: '0056', amount: '3000.00', fee: '1.00', days_of_month: [5, 15, 25], anchor_date: '2027-01-01', is_active: true, last_generated_date: null, next_due_date: '2027-01-15' }
const server = setupServer()

function renderWithStore<T>(useHook: () => T) {
  const store = makeStore()
  // eslint-disable-next-line react/no-children-prop
  const wrapper = ({ children }: { children: ReactNode }) => createElement(Provider, { store, children })
  return renderHook(useHook, { wrapper })
}

function ok(data: unknown) {
  return HttpResponse.json({ success: true, data, detail: null, response_code: 200 })
}

describe('dcaRulesApi', () => {
  beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
  afterEach(() => server.resetHandlers())
  afterAll(() => server.close())

  it('S150-01 讀取定期定額清單並解開 API data', async () => {
    server.use(http.get(URL, () => ok({ items: [RULE], total: 1 })))
    const { result } = renderWithStore(() => useListDcaRulesQuery())
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.items).toEqual([RULE])
  })

  it('S150-01 建立定期定額並送出預算字串與扣款日', async () => {
    let body: unknown
    server.use(http.post(URL, async ({ request }) => { body = await request.json(); return ok(RULE) }))
    const { result } = renderWithStore(() => useCreateDcaRuleMutation())
    const request = { account_uid: 'a1', asset_name: '0056', amount: '3000', days_of_month: [5, 15, 25], fee: '1', anchor_date: '2027-01-01' }
    await result.current[0](request).unwrap()
    expect(body).toEqual(request)
  })

  it('S150-01 修改規則、暫停或恢復都使用 PATCH', async () => {
    let body: unknown
    server.use(http.patch(`${URL}/:uid`, async ({ request }) => { body = await request.json(); return ok(RULE) }))
    const { result } = renderWithStore(() => useUpdateDcaRuleMutation())
    await result.current[0]({ recurring_rule_uid: 'r1', is_active: false }).unwrap()
    expect(body).toEqual({ is_active: false })
  })

  it('S150-01 刪除規則使用 DELETE', async () => {
    let deletedUid = ''
    server.use(http.delete(`${URL}/:uid`, ({ params }) => { deletedUid = String(params.uid); return ok(null) }))
    const { result } = renderWithStore(() => useDeleteDcaRuleMutation())
    await result.current[0]('r1').unwrap()
    expect(deletedUid).toBe('r1')
  })
})
