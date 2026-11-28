import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useOutletContext } from 'react-router'
import { useAuth } from '../auth'
import { currentMonth, formatMonth, shiftMonth } from '../format'
import { useT } from '../i18n'
import type { MessageKey } from '../messages'
import { LanguageSwitcher } from './ui'

interface MonthContext {
  month: string
  setMonth: (m: string) => void
}

// The selected month is shared by Dashboard and Expenses via the Outlet
// context, so switching pages keeps the same month.
export function useMonth() {
  return useOutletContext<MonthContext>()
}

const links: { to: string; label: MessageKey }[] = [
  { to: '/', label: 'nav.dashboard' },
  { to: '/expenses', label: 'nav.expenses' },
  { to: '/budgets', label: 'nav.budgets' },
]

export function Layout() {
  const { user, logout } = useAuth()
  const { t } = useT()
  const [month, setMonth] = useState(currentMonth)
  const showMonth = useLocation().pathname !== '/budgets'

  return (
    <div className="stage">
      <header>
        {/* Phone: wordmark + account on row 1, tabs on row 2, month on row 3.
            From lg up everything sits on one line. */}
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2 sm:px-6">
          <Logo />
          <nav aria-label={t('nav.main')} className="order-3 flex w-full gap-4 lg:order-0 lg:w-auto">
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} end className="tab">
                {t(l.label)}
              </NavLink>
            ))}
          </nav>
          {showMonth && (
            <div className="order-4 flex w-full justify-center pb-2 lg:order-0 lg:ml-auto lg:w-auto lg:pb-0">
              <MonthPicker month={month} onChange={setMonth} />
            </div>
          )}
          <div className={`order-2 ml-auto flex items-center gap-4 lg:order-0 ${showMonth ? 'lg:ml-0' : ''}`}>
            <LanguageSwitcher />
            <span className="hidden text-sm text-muted xl:inline">{user?.email}</span>
            <button type="button" onClick={logout} className="btn-text">
              {t('nav.logout')}
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <Outlet context={{ month, setMonth } satisfies MonthContext} />
      </main>
    </div>
  )
}

// Previous / month / next, plus a month grid that opens from the label.
// A native <input type="month"> would render in the browser's language, not the
// app's, so the label and the grid are formatted here with Intl.
function MonthPicker({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  const { t, locale } = useT()
  const [open, setOpen] = useState(false)
  const [year, setYear] = useState(() => Number(month.slice(0, 4)))
  const wrapRef = useRef<HTMLDivElement>(null)
  const labelRef = useRef<HTMLButtonElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)

  function close(returnFocus: boolean) {
    setOpen(false)
    if (returnFocus) labelRef.current?.focus()
  }

  // Opening: show the selected month's year and focus that month.
  useEffect(() => {
    if (!open) return
    setYear(Number(month.slice(0, 4)))
    requestAnimationFrame(() => {
      const grid = gridRef.current
      // The selected month first; a selector list would return the first match in document order.
      ;(grid?.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? grid?.querySelector('button'))?.focus()
    })
  }, [open, month])

  // While open: a click outside or Escape closes it.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(true)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const monthName = (m: number) => new Intl.DateTimeFormat(locale, { month: 'short' }).format(new Date(year, m - 1, 1))
  const yearLabel = new Intl.DateTimeFormat(locale, { year: 'numeric' }).format(new Date(year, 0, 1))
  const now = currentMonth()

  return (
    <div ref={wrapRef} className="relative flex items-center" role="group" aria-label={t('month.label')}>
      <button type="button" className="btn px-3" aria-label={t('month.prev')} onClick={() => onChange(shiftMonth(month, -1))}>
        ‹
      </button>
      <button
        ref={labelRef}
        type="button"
        className="month-label"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="2" y="3" width="12" height="11" rx="2" />
          <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" strokeLinecap="round" />
        </svg>
        <span aria-live="polite">{formatMonth(month, locale)}</span>
      </button>
      <button type="button" className="btn px-3" aria-label={t('month.next')} onClick={() => onChange(shiftMonth(month, 1))}>
        ›
      </button>

      {open && (
        <div role="dialog" aria-label={t('month.pick')} className="month-pop">
          <div className="mb-3 flex items-center justify-between">
            <button type="button" className="btn px-3" aria-label={t('month.prevYear')} onClick={() => setYear((y) => y - 1)}>
              ‹
            </button>
            <span className="font-display text-lg font-semibold text-ink">{yearLabel}</span>
            <button type="button" className="btn px-3" aria-label={t('month.nextYear')} onClick={() => setYear((y) => y + 1)}>
              ›
            </button>
          </div>
          <div ref={gridRef} className="grid grid-cols-3 gap-2">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
              const value = `${year}-${String(m).padStart(2, '0')}`
              return (
                <button
                  key={value}
                  type="button"
                  className="month-cell"
                  aria-pressed={value === month}
                  data-current={value === now || undefined}
                  onClick={() => {
                    onChange(value)
                    close(true)
                  }}
                >
                  {monthName(m)}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

// The wordmark: lowercase and heavy; CSS adds the candy-yellow full stop.
export function Logo() {
  const { t } = useT()
  return (
    <Link to="/" aria-label={t('nav.home')} className="wordmark">
      spendly
    </Link>
  )
}
