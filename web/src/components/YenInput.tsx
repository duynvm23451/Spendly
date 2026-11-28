// A yen amount field: raw digits while you type, grouped once you leave it.
//
//   focused:  40000      (exactly what you typed)
//   blurred:  40,000
//
// The parent keeps digits only ("40000"), so Number(value) and the API payload
// never see the commas.
//
// Why not regroup on every keystroke: Vietnamese input methods (Unikey, EVKey)
// remember the keys they have sent and fix words by sending Backspace and
// retyping. If the field rewrites its own text mid-typing (4000 -> 4,000), that
// memory no longer matches the field, and the IME deletes and retypes the wrong
// characters (40000 became 44000; deleting a 0 gave 44444). Leaving the text
// alone while the field has focus removes the conflict at its root.
import { useState, type InputHTMLAttributes } from 'react'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: string // digits only
  onValueChange: (digits: string) => void
}

// 1234567 -> "1,234,567". Yen has no decimals, so digits are all there is.
export const groupDigits = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

// 1 trillion yen is the API's upper limit: 13 digits.
const MAX_DIGITS = 13

export function YenInput({ value, onValueChange, onFocus, onBlur, ...rest }: Props) {
  const [focused, setFocused] = useState(false)

  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={focused ? value : groupDigits(value)}
      onFocus={(e) => {
        setFocused(true)
        onFocus?.(e)
      }}
      onBlur={(e) => {
        setFocused(false)
        // Tidy up once the user is done: drop leading zeros ("00450" -> "450").
        const tidy = value.replace(/^0+(?=\d)/, '')
        if (tidy !== value) onValueChange(tidy)
        onBlur?.(e)
      }}
      onChange={(e) => {
        // Pasted "¥40,000" or "40.000" keeps only its digits. Typed digits pass
        // through unchanged, so the text in the field is never rewritten mid-typing.
        onValueChange(e.target.value.replace(/\D/g, '').slice(0, MAX_DIGITS))
      }}
    />
  )
}
