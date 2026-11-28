import { useState, type FormEvent } from 'react'
import { api, errorMessage } from '../api'
import { YenInput } from '../components/YenInput'
import {
  buttonClass, Card, EmptyState, ErrorBanner, Field, ghostButtonClass, inputClass, PageHeader, quietButtonClass, Spinner,
} from '../components/ui'
import { formatYen } from '../format'
import type { Budget } from '../types'
import { useT } from '../i18n'
import { useLoad } from '../useLoad'

export function Budgets() {
  const { data: budgets, error, loading, reload } = useLoad(() => api.listBudgets(), [])
  const { t, tx, locale } = useT()
  const [actionError, setActionError] = useState<string | null>(null)

  // PUT /api/budgets/:category is an upsert, so "add" and "edit" are the same call.
  async function save(category: string, amount: number) {
    setActionError(null)
    await api.putBudget(category, amount)
    reload()
  }

  async function remove(category: string) {
    if (!confirm(t('bud.confirmRemove', { category }))) return
    try {
      await api.deleteBudget(category)
      reload()
    } catch (err) {
      setActionError(errorMessage(err))
    }
  }

  const total = (budgets ?? []).reduce((s, b) => s + b.amount, 0)

  return (
    <>
      <PageHeader
        title={t('bud.title')}
        subtitle={t('bud.subtitle')}
        action={budgets && budgets.length > 0 && (
          <p className="text-sm text-muted">
            {tx('bud.total', { amount: <span className="num text-lg font-medium text-ink">{formatYen(total, locale)}</span> })}
          </p>
        )}
      />
      <div className="grid gap-8 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="lg:self-start">
          <NewBudgetForm onSave={save} />
        </div>
        <div className="min-w-0 space-y-4">
          <ErrorBanner message={error ?? actionError} />
          {loading && !budgets ? (
            <Spinner rows={5} columns={3} />
          ) : !budgets || budgets.length === 0 ? (
            <EmptyState title={t('bud.emptyTitle')}>{t('bud.emptyBody')}</EmptyState>
          ) : (
            <Card>
              <table className="ledger ledger--stack">
                <thead>
                  <tr>
                    <th scope="col">{t('bud.colCategory')}</th>
                    <th scope="col" className="num">{t('bud.colLimit')}</th>
                    <th scope="col"><span className="visually-hidden">{t('common.actions')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {budgets.map((b) => (
                    <BudgetRow key={b.category} budget={b} onSave={save} onDelete={remove} />
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      </div>
    </>
  )
}

function NewBudgetForm({ onSave }: { onSave: (category: string, amount: number) => Promise<void> }) {
  const [category, setCategory] = useState('')
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string | null>(null)
  const { t } = useT()

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const yen = Number(amount)
    if (!Number.isInteger(yen) || yen <= 0) return setError(t('common.amountError'))
    try {
      await onSave(category.trim(), yen)
      setCategory('')
      setAmount('')
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <form onSubmit={onSubmit} className="well space-y-4 p-5">
      <h2>{t('bud.formTitle')}</h2>
      <ErrorBanner message={error} />
      <Field label={t('bud.category')}>
        <input required maxLength={50} placeholder="Food" name="category" autoComplete="off" className={inputClass}
          value={category} onChange={(e) => setCategory(e.target.value)} />
      </Field>
      <Field label={t('bud.limit')}>
        <YenInput required placeholder="40,000" name="amount"
          className={`${inputClass} input--figure`} value={amount} onValueChange={setAmount} />
      </Field>
      <button type="submit" className={`${buttonClass} w-full`}>{t('bud.save')}</button>
    </form>
  )
}

interface RowProps {
  budget: Budget
  onSave: (category: string, amount: number) => Promise<void>
  onDelete: (category: string) => void
}

function BudgetRow({ budget, onSave, onDelete }: RowProps) {
  const [editing, setEditing] = useState(false)
  const [amount, setAmount] = useState(String(budget.amount))
  const [error, setError] = useState<string | null>(null)
  const { t, locale } = useT()

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const yen = Number(amount)
    if (!Number.isInteger(yen) || yen <= 0) return setError(t('bud.wholeYen'))
    try {
      await onSave(budget.category, yen)
      setEditing(false)
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <tr data-current={editing}>
      <td className="font-medium text-ink">{budget.category}</td>
      {editing ? (
        <td colSpan={2} className="wide">
          <form onSubmit={onSubmit} className="flex flex-wrap items-center justify-end gap-3">
            <YenInput autoFocus aria-label={t('bud.limitAria', { category: budget.category })}
              className={`${inputClass} input--figure w-36 text-right`}
              value={amount} onValueChange={setAmount} />
            <button type="submit" className={quietButtonClass}>{t('common.save')}</button>
            <button type="button" className={ghostButtonClass}
              onClick={() => { setEditing(false); setAmount(String(budget.amount)) }}>
              {t('common.cancel')}
            </button>
            {error && <span role="alert" className="w-full text-right text-sm text-accent">{error}</span>}
          </form>
        </td>
      ) : (
        <>
          <td className="num text-ink" data-label={t('bud.limitShort')}>{formatYen(budget.amount, locale)}</td>
          <td className="whitespace-nowrap text-right">
            <button type="button" className={ghostButtonClass} onClick={() => setEditing(true)}>{t('common.edit')}</button>
            <button type="button" className={`${ghostButtonClass} ml-3`} onClick={() => onDelete(budget.category)}>{t('bud.remove')}</button>
          </td>
        </>
      )}
    </tr>
  )
}
