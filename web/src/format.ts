const yen = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' })

export const formatYen = (amount: number) => yen.format(amount)

const pad = (n: number) => String(n).padStart(2, '0')

// "Now" comes from the browser, i.e. the user's own time zone (JST for a
// user in Japan). That is why the API never guesses the current month.
export function currentMonth(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

export function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function formatMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Intl.DateTimeFormat('en', { year: 'numeric', month: 'long' }).format(new Date(y, m - 1, 1))
}

export function formatDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', weekday: 'short' }).format(
    new Date(y, m - 1, d),
  )
}
