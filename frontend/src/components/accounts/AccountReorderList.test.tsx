import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { AccountResponse } from '@/lib/api/accountsApi'
import { AccountReorderList } from './AccountReorderList'

// jsdom 沒有指標拖移，改把 Reorder.Group 換成會記下 onReorder 的薄殼，測試直接以
// 「拖完的新陣列」呼叫它，模擬 motion 拖移結束時的回呼（拖移手感留給 e2e／實機，S160-20）。
let lastOnReorder: ((next: AccountResponse[]) => void) | undefined
vi.mock('motion/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('motion/react')>()
  return {
    ...actual,
    Reorder: {
      Group: ({
        children,
        onReorder,
        as: Tag = 'ul',
        className,
      }: {
        children: ReactNode
        onReorder: (next: AccountResponse[]) => void
        as?: 'ul' | 'ol'
        className?: string
      }) => {
        lastOnReorder = onReorder
        return <Tag className={className}>{children}</Tag>
      },
      Item: ({ children, className }: { children: ReactNode; className?: string }) => (
        <li className={className}>{children}</li>
      ),
    },
  }
})

function account(uid: string, name: string, currency: AccountResponse['currency'] = 'TWD'): AccountResponse {
  return { account_uid: uid, name, balance: '0.00', currency, color: '#8B6ED6', icon: 'bank' }
}

const ACCOUNTS: AccountResponse[] = [
  account('a-ctbc', '中信'),
  account('a-taishin', '台新'),
  account('a-jpy', '日幣', 'JPY'),
  account('a-smart', 'SmartMoney 歷史'),
]

function rowNames(): string[] {
  return screen.getAllByRole('listitem').map((row) => within(row).getByTestId('reorder-name').textContent ?? '')
}

describe('AccountReorderList', () => {
  it('每列顯示名稱與幣別，依傳入順序排列', () => {
    render(<AccountReorderList accounts={ACCOUNTS} isSaving={false} onSave={vi.fn()} onCancel={vi.fn()} />)
    expect(rowNames()).toEqual(['中信', '台新', '日幣', 'SmartMoney 歷史'])
    expect(within(screen.getAllByRole('listitem')[2]!).getByText('JPY')).toBeInTheDocument()
  })

  it('S160-11 點「上移 台新」後台新排到中信前面，live region 宣告「台新，第 1 個，共 4 個」', () => {
    render(<AccountReorderList accounts={ACCOUNTS} isSaving={false} onSave={vi.fn()} onCancel={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: '上移 台新' }))

    expect(rowNames()).toEqual(['台新', '中信', '日幣', 'SmartMoney 歷史'])
    expect(screen.getByTestId('reorder-announcement')).toHaveTextContent('台新，第 1 個，共 4 個')
    expect(screen.getByTestId('reorder-announcement')).toHaveAttribute('aria-live', 'polite')
  })

  it('S160-11 下移後宣告新位置；首列不能上移、末列不能下移', () => {
    render(<AccountReorderList accounts={ACCOUNTS} isSaving={false} onSave={vi.fn()} onCancel={vi.fn()} />)

    expect(screen.getByRole('button', { name: '上移 中信' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '下移 SmartMoney 歷史' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '下移 中信' }))
    expect(rowNames()).toEqual(['台新', '中信', '日幣', 'SmartMoney 歷史'])
    expect(screen.getByTestId('reorder-announcement')).toHaveTextContent('中信，第 2 個，共 4 個')
    expect(screen.getByRole('button', { name: '上移 台新' })).toBeDisabled()
  })

  it('S160-11 只用按鈕調整後按「儲存」，onSave 收到新 uid 順序', () => {
    const onSave = vi.fn()
    render(<AccountReorderList accounts={ACCOUNTS} isSaving={false} onSave={onSave} onCancel={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: '上移 台新' }))
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))

    expect(onSave).toHaveBeenCalledExactlyOnceWith(['a-taishin', 'a-ctbc', 'a-jpy', 'a-smart'])
  })

  it('S160-10 拖移結束（Reorder onReorder 新陣列）後按「儲存」，onSave 收到新 uid 順序', () => {
    const onSave = vi.fn()
    render(<AccountReorderList accounts={ACCOUNTS} isSaving={false} onSave={onSave} onCancel={vi.fn()} />)

    act(() => {
      lastOnReorder?.([ACCOUNTS[1]!, ACCOUNTS[0]!, ACCOUNTS[2]!, ACCOUNTS[3]!])
    })
    expect(rowNames()).toEqual(['台新', '中信', '日幣', 'SmartMoney 歷史'])

    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    expect(onSave).toHaveBeenCalledExactlyOnceWith(['a-taishin', 'a-ctbc', 'a-jpy', 'a-smart'])
  })

  it('S160-12 按「取消」呼叫 onCancel，不呼叫 onSave', () => {
    const onSave = vi.fn()
    const onCancel = vi.fn()
    render(<AccountReorderList accounts={ACCOUNTS} isSaving={false} onSave={onSave} onCancel={onCancel} />)

    fireEvent.click(screen.getByRole('button', { name: '上移 台新' }))
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    expect(onCancel).toHaveBeenCalledOnce()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('儲存中「儲存」按鈕 disabled 並顯示「儲存中…」', () => {
    render(<AccountReorderList accounts={ACCOUNTS} isSaving onSave={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole('button', { name: '儲存中…' })).toBeDisabled()
  })
})
