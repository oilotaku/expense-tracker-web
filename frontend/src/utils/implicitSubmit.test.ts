import { afterEach, describe, expect, it, vi } from 'vitest'
import { submitEnclosingForm } from './implicitSubmit'

function mount(html: string): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = html
  document.body.appendChild(host)
  return host
}

function listenSubmit(form: HTMLFormElement): ReturnType<typeof vi.fn> {
  const onSubmit = vi.fn((event: Event) => event.preventDefault())
  form.addEventListener('submit', onSubmit)
  return onSubmit
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('submitEnclosingForm', () => {
  it('以表單的預設送出鈕送出一次', () => {
    const host = mount('<form><input id="a" /><button type="button">其他</button><button type="submit" id="save">儲存</button></form>')
    const form = host.querySelector('form') as HTMLFormElement
    const onSubmit = listenSubmit(form)
    submitEnclosingForm(host.querySelector('#a') as HTMLElement)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect((onSubmit.mock.calls[0]?.[0] as SubmitEvent).submitter).toBe(host.querySelector('#save'))
  })

  it('預設送出鈕停用中（儲存中）不送出', () => {
    const host = mount('<form><input id="a" /><button type="submit" disabled>儲存中…</button></form>')
    const onSubmit = listenSubmit(host.querySelector('form') as HTMLFormElement)
    submitEnclosingForm(host.querySelector('#a') as HTMLElement)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('表單沒有送出鈕時直接送出', () => {
    const host = mount('<form><input id="a" /></form>')
    const onSubmit = listenSubmit(host.querySelector('form') as HTMLFormElement)
    submitEnclosingForm(host.querySelector('#a') as HTMLElement)
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('不在表單內時不做事', () => {
    const host = mount('<div><input id="a" /></div>')
    expect(() => submitEnclosingForm(host.querySelector('#a') as HTMLElement)).not.toThrow()
  })
})
