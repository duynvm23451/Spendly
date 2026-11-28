// Formatting follows the selected language's locale (see i18n.tsx):
// en-US "¥148,500" and "Nov 15", vi-VN "148.500 ¥" and "15 thg 11", ja-JP "￥148,500" and "11月15日".

export function formatYen(amount: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'JPY' }).format(amount)
}

const pad = (n: number) => String(n).padStart(2, '0')

// "Now" comes from the browser, i.e. the user's own time zone (JST for a
// user in Japan). That is why the API never guesses the current month.
export function currentMonth(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

export function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function formatMonth(month: string, locale: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(new Date(y, m - 1, 1))
}

export function formatDay(date: string, locale: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', weekday: 'short' }).format(
    new Date(y, m - 1, d),
  )
}
