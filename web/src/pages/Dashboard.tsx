import { Link } from 'react-router'
import { api } from '../api'
import { useMonth } from '../components/Layout'
import { PaceChart, type PacePoint } from '../components/PaceChart'
import { Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '../components/ui'
import { currentMonth, formatMonth, formatYen } from '../format'
import { useT } from '../i18n'
import type { Expense, ReportLine } from '../types'
import { useLoad } from '../useLoad'

// The thresholds live in the Go API (internal/report); the screen only shows
// the status it receives. Colour never carries the meaning alone: every row
// says its status in words (status.OK / status.WARNING / status.OVER_BUDGET).
export function Dashboard() {
  const { month } = useMonth()
  const { t, tx, locale } = useT()
  // The report gives the totals; the month's entries give the day-by-day pace.
  const { data, error, loading } = useLoad(
    () => Promise.all([api.monthlyReport(month), api.listExpenses(month)]),
    [month],
  )
  const report = data?.[0]

  const lines = report?.categories ?? []
  const budgeted = lines.filter((l) => l.budget !== null)
  const budgetedSpent = budgeted.reduce((sum, l) => sum + l.spent, 0)
  const remaining = (report?.total_budget ?? 0) - budgetedSpent
  const alerts = budgeted.filter((l) => l.status !== 'OK').length

  return (
    <>
      <PageHeader title={t('dash.title')} subtitle={t('dash.subtitle', { month: formatMonth(month, locale) })} />
      <ErrorBanner message={error} />

      {loading && !report ? (
        <Spinner rows={5} columns={5} />
      ) : report ? (
        <div className="space-y-8">
          <Card>
            <dl className="stats">
              <div>
                <dt>{t('dash.totalSpent')}</dt>
                <dd>{formatYen(report.total_spent, locale)}</dd>
              </div>
              <div>
                <dt>{remaining >= 0 ? t('dash.remaining') : t('dash.overTotal')}</dt>
                <dd data-state={remaining < 0 ? 'over' : undefined}>{formatYen(Math.abs(remaining), locale)}</dd>
                <dd className="hint">{t('dash.ofBudgeted', { amount: formatYen(report.total_budget, locale) })}</dd>
              </div>
              <div>
                <dt>{t('dash.alerts')}</dt>
                <dd>{alerts}</dd>
                <dd className="hint">{alerts === 1 ? t('dash.alertsOne') : t('dash.alertsMany')}</dd>
              </div>
            </dl>
          </Card>

          {report.total_budget > 0 && data && (
            <section aria-labelledby="pace-head">
              <h2 id="pace-head">{t('chart.title')}</h2>
              <p className="mb-3 mt-1 text-sm text-muted">{t('chart.subtitle')}</p>
              <Card className="p-4 sm:p-6">
                <PaceChart
                  points={pacePoints(month, data[1], lines)}
                  daysInMonth={daysIn(month)}
                  budget={report.total_budget}
                  monthLabel={formatMonth(month, locale)}
                />
              </Card>
            </section>
          )}

          {lines.length === 0 ? (
            <EmptyState title={t('dash.emptyTitle')}>
              {tx('dash.emptyBody', {
                expense: <Link to="/expenses" className="link">{t('dash.emptyExpense')}</Link>,
                budget: <Link to="/budgets" className="link">{t('dash.emptyBudget')}</Link>,
              })}
            </EmptyState>
          ) : (
            <section aria-labelledby="ledger-head">
              <h2 id="ledger-head" className="mb-3">{t('dash.ledger')}</h2>
              <Card className={loading ? 'opacity-60' : ''}>
                <table className="ledger ledger--stack">
                  <thead>
                    <tr>
                      <th scope="col">{t('dash.colCategory')}</th>
                      <th scope="col" className="num">{t('dash.colSpent')}</th>
                      <th scope="col" className="num">{t('dash.colBudget')}</th>
                      <th scope="col" className="num">{t('dash.colLeft')}</th>
                      <th scope="col" className="w-2/7">{t('dash.colUsed')}</th>
                      <th scope="col">{t('dash.colStatus')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line, i) => (
                      <LedgerRow key={line.category} line={line} index={i} />
                    ))}
                  </tbody>
                </table>
              </Card>
              <p className="mt-2 text-sm text-muted">{t('dash.tickNote')}</p>
            </section>
          )}
        </div>
      ) : null}
    </>
  )
}

function LedgerRow({ line, index }: { line: ReportLine; index: number }) {
  const { t, tx, locale } = useT()

  if (line.budget === null || line.status === null || line.usage_percent === null) {
    return (
      <tr>
        <td className="font-medium text-ink">{line.category}</td>
        <td className="num" data-label={t('dash.colSpent')}>{formatYen(line.spent, locale)}</td>
        <td className="num text-muted" data-label={t('dash.colBudget')}><span className="font-body">{t('dash.noBudget')}</span></td>
        <td className="num" />
        <td className="wide" />
        <td className="wide">
          <Link to="/budgets" className="link text-sm">{t('dash.setBudget')}</Link>
        </td>
      </tr>
    )
  }

  const over = line.spent - line.budget
  const state = line.status === 'OVER_BUDGET' ? 'over' : line.status === 'WARNING' ? 'warning' : 'ok'
  const share = Math.min(line.usage_percent, 100) / 100

  return (
    <tr data-state={state}>
      <td className="font-medium text-ink">{line.category}</td>
      <td className="num" data-label={t('dash.colSpent')}>{formatYen(line.spent, locale)}</td>
      <td className="num" data-label={t('dash.colBudget')}>{formatYen(line.budget, locale)}</td>
      <td className="num left" data-label={t('dash.colLeft')}>
        {over > 0 ? (
          // The figure stays in mono; the word around it is body type, in the language's own order.
          <span className="font-body">{tx('dash.over', { amount: <span className="num">{formatYen(over, locale)}</span> })}</span>
        ) : over === 0 ? (
          <span className="font-body">{t('dash.limitReached')}</span>
        ) : (
          formatYen(Math.abs(over), locale)
        )}
      </td>
      <td className="wide">
        <div className="flex items-center gap-3">
          <div className="meter flex-1" data-state={state} role="img" aria-label={t('dash.usedAria', { pct: line.usage_percent })}>
            <span style={{ width: `${share * 100}%`, '--i': index } as React.CSSProperties} />
          </div>
          <span className="num w-12 text-right text-sm">{line.usage_percent}%</span>
        </div>
      </td>
      <td className="state wide text-sm font-medium">{t(`status.${line.status}`)}</td>
    </tr>
  )
}

function daysIn(month: string): number {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

// Cumulative spending per day, counting only categories that have a budget, so
// the line ends at the same figure the "Budget remaining" stat is based on.
// The current month stops at today; a future month has no points.
function pacePoints(month: string, expenses: Expense[], lines: ReportLine[]): PacePoint[] {
  const budgeted = new Set(lines.filter((l) => l.budget !== null).map((l) => l.category))
  const days = daysIn(month)
  const now = currentMonth()
  const lastDay = month < now ? days : month === now ? new Date().getDate() : 0

  const perDay = new Array<number>(days + 1).fill(0)
  for (const e of expenses) {
    if (e.type === 'EXPENSE' && budgeted.has(e.category)) perDay[Number(e.date.slice(8, 10))] += e.amount
  }
  const points: PacePoint[] = []
  let running = 0
  for (let day = 1; day <= lastDay; day++) {
    running += perDay[day]
    points.push({ day, spent: running })
  }
  return points
}
