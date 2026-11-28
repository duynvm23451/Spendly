import { Link } from 'react-router'
import { api } from '../api'
import { useMonth } from '../components/Layout'
import { Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '../components/ui'
import { formatMonth, formatYen } from '../format'
import type { BudgetStatus, ReportLine } from '../types'
import { useLoad } from '../useLoad'

// Colours per status. The thresholds themselves live in the Go API
// (internal/report); the frontend only displays the status it receives.
const statusStyle: Record<BudgetStatus, { bar: string; badge: string; label: string }> = {
  OK: { bar: 'from-emerald-400 to-teal-500', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200', label: 'On track' },
  WARNING: { bar: 'from-amber-400 to-orange-500', badge: 'bg-amber-50 text-amber-700 ring-amber-200', label: '80%+ used' },
  OVER_BUDGET: { bar: 'from-rose-500 to-pink-600', badge: 'bg-rose-50 text-rose-700 ring-rose-200', label: 'Over budget' },
}

export function Dashboard() {
  const { month } = useMonth()
  const { data: report, error, loading } = useLoad(() => api.monthlyReport(month), [month])

  const lines = report?.categories ?? []
  const budgeted = lines.filter((l) => l.budget !== null)
  const budgetedSpent = budgeted.reduce((sum, l) => sum + l.spent, 0)
  const remaining = (report?.total_budget ?? 0) - budgetedSpent
  const alerts = budgeted.filter((l) => l.status !== 'OK').length

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`Spending vs budget · ${formatMonth(month)}`} />
      <ErrorBanner message={error} />

      {loading && !report ? (
        <Spinner />
      ) : report ? (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat label="Total spent" value={formatYen(report.total_spent)} accent="from-indigo-500 to-violet-500" />
            <Stat
              label={remaining >= 0 ? 'Budget remaining' : 'Over total budget'}
              value={formatYen(Math.abs(remaining))}
              hint={`of ${formatYen(report.total_budget)} budgeted`}
              accent={remaining >= 0 ? 'from-emerald-500 to-teal-500' : 'from-rose-500 to-pink-600'}
            />
            <Stat
              label="Alerts"
              value={String(alerts)}
              hint={alerts === 1 ? 'category needs attention' : 'categories need attention'}
              accent={alerts > 0 ? 'from-amber-500 to-orange-500' : 'from-slate-400 to-slate-500'}
            />
          </div>

          {lines.length === 0 ? (
            <EmptyState title="Nothing here yet">
              Add an <Link to="/expenses" className="font-semibold text-indigo-600">expense</Link> or set a{' '}
              <Link to="/budgets" className="font-semibold text-indigo-600">budget</Link> for this month.
            </EmptyState>
          ) : (
            <div className={`grid gap-4 sm:grid-cols-2 lg:grid-cols-3 ${loading ? 'opacity-60' : ''}`}>
              {lines.map((line) => (
                <CategoryCard key={line.category} line={line} />
              ))}
            </div>
          )}
        </div>
      ) : null}
    </>
  )
}

function Stat({ label, value, hint, accent }: { label: string; value: string; hint?: string; accent: string }) {
  return (
    <Card className="relative overflow-hidden">
      <div className={`absolute inset-x-0 top-0 h-1 bg-linear-to-r ${accent}`} />
      <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{label}</p>
      <p className={`mt-2 bg-linear-to-r ${accent} bg-clip-text text-3xl font-extrabold tracking-tight text-transparent`}>
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </Card>
  )
}

function CategoryCard({ line }: { line: ReportLine }) {
  if (line.budget === null || line.status === null || line.usage_percent === null) {
    return (
      <Card>
        <div className="flex items-start justify-between">
          <h3 className="font-semibold text-slate-900">{line.category}</h3>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200">
            No budget
          </span>
        </div>
        <p className="mt-3 text-2xl font-bold text-slate-900">{formatYen(line.spent)}</p>
        <Link to="/budgets" className="mt-3 inline-block text-sm font-semibold text-indigo-600 hover:underline">
          Set a budget →
        </Link>
      </Card>
    )
  }

  const style = statusStyle[line.status]
  const over = line.spent - line.budget
  return (
    <Card>
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold text-slate-900">{line.category}</h3>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${style.badge}`}>{style.label}</span>
      </div>
      <p className="mt-3 text-2xl font-bold text-slate-900">
        {formatYen(line.spent)}
        <span className="ml-1 text-sm font-medium text-slate-400">/ {formatYen(line.budget)}</span>
      </p>
      <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-100">
        <div
          className={`h-full rounded-full bg-linear-to-r ${style.bar} transition-[width] duration-700`}
          style={{ width: `${Math.min(line.usage_percent, 100)}%` }}
        />
      </div>
      <div className="mt-2 flex justify-between text-xs text-slate-500">
        <span>{line.usage_percent}% used</span>
        <span className={over >= 0 ? 'font-semibold text-rose-600' : ''}>
          {over > 0 ? `${formatYen(over)} over` : over === 0 ? 'Limit reached' : `${formatYen(Math.abs(over))} left`}
        </span>
      </div>
    </Card>
  )
}
