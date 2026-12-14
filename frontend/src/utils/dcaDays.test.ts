import { describe, expect, it } from 'vitest'
import { formatDcaDays, parseDcaDays } from './dcaDays'

describe('dcaDays', () => {
  it('S150-03 將半形逗號分隔的扣款日解析為遞增清單', () => {
    expect(parseDcaDays('5, 15, 25')).toEqual({ days: [5, 15, 25], error: null })
  })

  it('S150-03 接受全形逗號與頓號並排序，格式化為頓號', () => {
    expect(parseDcaDays('25，5、15')).toEqual({ days: [5, 15, 25], error: null })
    expect(formatDcaDays([5, 15, 25])).toBe('5、15、25')
  })

  it.each([
    ['', '請輸入扣款日'],
    ['0', '扣款日必須介於 1 到 28'],
    ['29', '扣款日必須介於 1 到 28'],
    ['5, 5', '扣款日不可重複'],
    ['abc', '扣款日必須是數字'],
  ])('S150-03 扣款日「%s」回傳錯誤訊息', (input, message) => {
    expect(parseDcaDays(input)).toEqual({ days: null, error: message })
  })
})
