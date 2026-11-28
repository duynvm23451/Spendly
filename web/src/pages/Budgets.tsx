import { useState, type FormEvent } from 'react'
import { api, errorMessage } from '../api'
import {
  buttonClass, Card, EmptyState, ErrorBanner, Field, ghostButtonClass, inputClass, PageHeader, Spinner,
} from '../components/ui'
import { formatYen } from '../format'
import type { Budget } from '../types'
import { useLoad } from '../useLoad'

export function Budgets() {
  const { data: budgets, error, loading, reload } = useLoad(() => api.listBudgets(), [])
  const [actionError, setActionError] = useState<string | null>(null)

  // PUT /api/budgets/:category is an upsert, so "add" and "edit" are the same call.
  async function save(category: string, amount: number) {
    setActionError(null)
    await api.putBudget(category, amount)
    reload()
  }

  async function remove(category: string) {
    if (!confirm(`Remove the ${category} budget?`)) return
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
        title="Budgets"
        subtitle="Monthly limit per category. You get a warning at 80% and an alert at 100%."
        action={budgets && budgets.length > 0 && (
          <p className="text-sm text-slate-500">Total <span className="font-bold text-slate-900">{formatYen(total)}</span> / month</p>
        )}
      />
      <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
        <div className="lg:self-start">
          <NewBudgetForm onSave={save} />
        </div>
        <div className="space-y-4">
          <ErrorBanner message={error ?? actionError} />
          {loading && !budgets ? (
            <Spinner />
          ) : !budgets || budgets.length === 0 ? (
            <EmptyState title="No budgets yet">Add one to start tracking.</EmptyState>
          ) : (
            <Card className="divide-y divide-slate-100 p-0!">
              {budgets.map((b) => (
                <BudgetRow key={b.category} budget={b} onSave={save} onDelete={remove} />
              ))}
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

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const yen = Number(amount)
    if (!Number.isInteger(yen) || yen <= 0) return setError('Amount must be a whole number of yen.')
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
    <Card>
      <form onSubmit={onSubmit} className="space-y-4">
        <h2 className="font-bold text-slate-900">Set a budget</h2>
        <ErrorBanner message={error} />
        <Field label="Category">
          <input required maxLength={50} placeholder="Food" className={inputClass}
            value={category} onChange={(e) => setCategory(e.target.value)} />
        </Field>
        <Field label="Monthly limit (¥)">
          <input type="number" inputMode="numeric" min={1} step={1} required placeholder="40000" className={inputClass}
            value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <button type="submit" className={`${buttonClass} w-full`}>Save budget</button>
      </form>
    </Card>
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

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const yen = Number(amount)
    if (!Number.isInteger(yen) || yen <= 0) return setError('Whole yen only')
    try {
      await onSave(budget.category, yen)
      setEditing(false)
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3 px-5 py-4">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-linear-to-br from-indigo-100 to-pink-100 font-bold text-indigo-600">
        {budget.category.charAt(0).toUpperCase()}
      </div>
      <p className="min-w-0 flex-1 truncate font-semibold text-slate-900">{budget.category}</p>
      {editing ? (
        <form onSubmit={onSubmit} className="flex items-center gap-2">
          <input type="number" min={1} step={1} autoFocus className={`${inputClass} w-32 py-1.5!`}
            value={amount} onChange={(e) => setAmount(e.target.value)} />
          <button type="submit" className={`${buttonClass} py-1.5!`}>Save</button>
          <button type="button" className={ghostButtonClass} onClick={() => { setEditing(false); setAmount(String(budget.amount)) }}>
            Cancel
          </button>
          {error && <span className="text-xs text-rose-600">{error}</span>}
        </form>
      ) : (
        <>
          <p className="font-bold tabular-nums text-slate-900">{formatYen(budget.amount)}</p>
          <div className="flex">
            <button className={ghostButtonClass} onClick={() => setEditing(true)}>Edit</button>
            <button className={`${ghostButtonClass} hover:text-rose-600`} onClick={() => onDelete(budget.category)}>Remove</button>
          </div>
        </>
      )}
    </div>
  )
}
