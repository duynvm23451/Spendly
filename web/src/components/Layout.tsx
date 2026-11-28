import { useState } from 'react'
import { NavLink, Outlet, useLocation, useOutletContext } from 'react-router'
import { useAuth } from '../auth'
import { currentMonth } from '../format'

interface MonthContext {
  month: string
  setMonth: (m: string) => void
}

// The selected month is shared by Dashboard and Expenses via the Outlet
// context, so switching pages keeps the same month.
export function useMonth() {
  return useOutletContext<MonthContext>()
}

const links = [
  { to: '/', label: 'Dashboard' },
  { to: '/expenses', label: 'Expenses' },
  { to: '/budgets', label: 'Budgets' },
]

export function Layout() {
  const { user, logout } = useAuth()
  const [month, setMonth] = useState(currentMonth)
  const showMonth = useLocation().pathname !== '/budgets'

  return (
    <div className="min-h-screen bg-linear-to-br from-indigo-50 via-slate-50 to-pink-50">
      <header className="sticky top-0 z-10 border-b border-white/60 bg-white/70 backdrop-blur-lg">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3">
          <Logo />
          <nav className="flex gap-1">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end
                className={({ isActive }) =>
                  `rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    isActive ? 'bg-indigo-500 text-white shadow-sm' : 'text-slate-600 hover:bg-white hover:text-slate-900'
                  }`
                }
              >
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            {showMonth && (
              <input
                type="month"
                value={month}
                onChange={(e) => e.target.value && setMonth(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm shadow-sm outline-none focus:border-indigo-400"
                aria-label="Month"
              />
            )}
            <span className="hidden text-sm text-slate-500 sm:inline">{user?.email}</span>
            <button onClick={logout} className="rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-500 hover:bg-white hover:text-rose-600">
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8">
        <Outlet context={{ month, setMonth } satisfies MonthContext} />
      </main>
    </div>
  )
}

export function Logo() {
  return (
    <div className="flex items-center gap-2">
      <img src="/favicon.svg" alt="" className="h-8 w-8" />
      <span className="bg-linear-to-r from-indigo-600 to-pink-500 bg-clip-text text-lg font-extrabold tracking-tight text-transparent">
        Spendly
      </span>
    </div>
  )
}
