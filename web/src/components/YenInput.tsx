// A yen amount field that groups digits as you type: 20000 → 20,000.
// The parent keeps digits only ("20000"), so Number(value) and the API
// payload never see the commas.
import { useLayoutEffect, useRef, type InputHTMLAttributes, type KeyboardEvent } from 'react'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: string // digits only
  onValueChange: (digits: string) => void
}

// 1234567 → "1,234,567". Yen has no decimals, so digits are all there is.
export const groupDigits = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

// 1 trillion yen is the API's upper limit: 13 digits.
const MAX_DIGITS = 13

export function YenInput({ value, onValueChange, onKeyDown, ...rest }: Props) {
  const ref = useRef<HTMLInputElement>(null)
  // How many digits sat left of the caret after the last edit. Commas move when
  // the text is regrouped, so the caret is restored by digit count, not position.
  const digitsBeforeCaret = useRef<number | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    const want = digitsBeforeCaret.current
    if (!el || want === null || document.activeElement !== el) return
    let seen = 0
    let pos = 0
    while (pos < el.value.length && seen < want) {
      if (/\d/.test(el.value[pos])) seen++
      pos++
    }
    el.setSelectionRange(pos, pos)
    digitsBeforeCaret.current = null
  })

  // Backspace right after a comma (or Delete right before one) should remove
  // the digit beside it, not do nothing: step the caret over the comma first.
  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const el = e.currentTarget
    const at = el.selectionStart ?? 0
    if (at === el.selectionEnd) {
      if (e.key === 'Backspace' && el.value[at - 1] === ',') el.setSelectionRange(at - 1, at - 1)
      if (e.key === 'Delete' && el.value[at] === ',') el.setSelectionRange(at + 1, at + 1)
    }
    onKeyDown?.(e)
  }

  return (
    <input
      {...rest}
      ref={ref}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={groupDigits(value)}
      onKeyDown={handleKeyDown}
      onChange={(e) => {
        const raw = e.target.value
        const caret = e.target.selectionStart ?? raw.length
        // Anything pasted or typed that isn't a digit (¥, commas, dots, spaces) is dropped.
        const digits = raw.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, MAX_DIGITS)
        digitsBeforeCaret.current = Math.min(raw.slice(0, caret).replace(/\D/g, '').length, digits.length)
        onValueChange(digits)
      }}
    />
  )
}
