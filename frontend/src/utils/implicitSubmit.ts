/**
 * 比照瀏覽器「在欄位上按 Enter」的預設送出（implicit submission）：找元素所在的表單與它的預設送出鈕，
 * 送出鈕停用中（例：儲存中）就不送，避免重複送出；不在表單內時不做事。
 * 給自己接手按鍵、瀏覽器不會幫忙送出的控制項用（唯讀的金額欄、以按鈕做成的單選）。
 */
export function submitEnclosingForm(element: Element): void {
  const form = element.closest('form')
  if (form === null) return
  const submitter = form.querySelector<HTMLButtonElement | HTMLInputElement>(
    'button[type="submit"], button:not([type]), input[type="submit"]',
  )
  if (submitter === null) {
    form.requestSubmit()
    return
  }
  if (submitter.disabled) return
  form.requestSubmit(submitter)
}
