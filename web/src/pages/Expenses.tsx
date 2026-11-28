import { useState, type FormEvent } from 'react'
import { api, errorMessage } from '../api'
import { useMonth } from '../components/Layout'
import {
  buttonClass, Card, EmptyState, ErrorBanner, Field, ghostButtonClass, inputClass, PageHeader, Spinner,
} from '../components/ui'
import { currentMonth, formatDay, formatMonth, formatYen, today } from '../format'
import type { Expense, ExpenseInput, ExpenseType } from '../types'
import { useLoad } from '../useLoad'

export function Expenses() {
  const { month } = useMonth()
  const { data, error, loading, reload } = useLoad(
    () => Promise.all([api.listExpenses(month), api.listBudgets()]),
    [month],
  )
  const [editing, setEditing] = useState<Expense | null>(null)
  // Bumped after each save so the form remounts with empty fields.
  const [formVersion, setFormVersion] = useState(0)
  const [actionError, setActionError] = useState<string | null>(null)

  const [expenses, budgets] = data ?? [[], []]
  const income = sum(expenses.filter((e) => e.type === 'INCOME'))
  const spent = sum(expenses.filter((e) => e.type === 'EXPENSE'))
  // Suggest categories the user already uses, so "Food" and "food" don't split.
  const categories = [...new Set([...budgets.map((b) => b.category), ...expenses.map((e) => e.category)])].sort()

  async function onDelete(e: Expense) {
    if (!confirm(`Delete "${e.memo || e.category}" (${formatYen(e.amount)})?`)) return
    try {
      await api.deleteExpense(e.id)
      if (editing?.id === e.id) setEditing(null)
      reload()
    } catch (err) {
      setActionError(errorMessage(err))
    }
  }

  return (
    <>
      <PageHeader title="Expenses" subtitle={formatMonth(month)} />
      <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
        <div className="lg:sticky lg:top-24 lg:self-start">
          <ExpenseForm
            // A new key remounts the form, which resets all of its fields.
            key={editing ? `edit-${editing.id}` : `new-${month}-${formVersion}`}
            month={month}
            editing={editing}
            categories={categories}
            onDone={() => {
              setEditing(null)
              setFormVersion((v) => v + 1)
              reload()
            }}
            onCancel={() => setEditing(null)}
          />
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <Total label="Income" amount={income} className="text-emerald-600" />
            <Total label="Spent" amount={spent} className="text-rose-600" />
            <Total label="Net" amount={income - spent} className={income - spent >= 0 ? 'text-indigo-600' : 'text-rose-600'} />
          </div>
          <ErrorBanner message={error ?? actionError} />

          {loading && !data ? (
            <Spinner />
          ) : expenses.length === 0 ? (
            <EmptyState title="No entries this month">Use the form to add your first one.</EmptyState>
          ) : (
            <Card className={`divide-y divide-slate-100 p-0! ${loading ? 'opacity-60' : ''}`}>
              {expenses.map((e) => (
                <div
                  key={e.id}
                  className={`group flex items-center gap-4 px-5 py-3.5 transition hover:bg-indigo-50/40 ${
                    editing?.id === e.id ? 'bg-indigo-50/70' : ''
                  }`}
                >
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg font-bold ${
                      e.type === 'INCOME' ? 'bg-emerald-100 text-emerald-600' : 'bg-rose-100 text-rose-500'
                    }`}
                  >
                    {e.type === 'INCOME' ? '+' : '−'}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-slate-900">{e.memo || e.category}</p>
                    <p className="text-xs text-slate-500">
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">{e.category}</span>
                      <span className="ml-2">{formatDay(e.date)}</span>
                    </p>
                  </div>
                  <p className={`font-semibold tabular-nums ${e.type === 'INCOME' ? 'text-emerald-600' : 'text-slate-900'}`}>
                    {e.type === 'INCOME' ? '+' : '−'}
                    {formatYen(e.amount)}
                  </p>
                  <div className="flex opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100">
                    <button className={ghostButtonClass} onClick={() => setEditing(e)}>Edit</button>
                    <button className={`${ghostButtonClass} hover:text-rose-600`} onClick={() => onDelete(e)}>Delete</button>
                  </div>
                </div>
              ))}
            </Card>
          )}
        </div>
      </div>
    </>
  )
}

function sum(list: Expense[]) {
  return list.reduce((total, e) => total + e.amount, 0)
}

function Total({ label, amount, className }: { label: string; amount: number; className: string }) {
  return (
    <Card className="px-4! py-3!">
      <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{label}</p>
      <p className={`mt-1 text-lg font-bold tabular-nums ${className}`}>{formatYen(amount)}</p>
    </Card>
  )
}

interface FormProps {
  month: string
  editing: Expense | null
  categories: string[]
  onDone: () => void
  onCancel: () => void
}

function ExpenseForm({ month, editing, categories, onDone, onCancel }: FormProps) {
  const [type, setType] = useState<ExpenseType>(editing?.type ?? 'EXPENSE')
  // New entries default to today when viewing the current month, else the 1st.
  const [date, setDate] = useState(editing?.date ?? (month === currentMonth() ? today() : `${month}-01`))
  const [category, setCategory] = useState(editing?.category ?? '')
  const [amount, setAmount] = useState(editing ? String(editing.amount) : '')
  const [memo, setMemo] = useState(editing?.memo ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const yen = Number(amount)
    if (!Number.isInteger(yen) || yen <= 0) {
      setError('Amount must be a whole number of yen.')
      return
    }
    const input: ExpenseInput = { date, type, category: category.trim(), amount: yen, memo: memo.trim() }
    setBusy(true)
    setError(null)
    try {
      await (editing ? api.updateExpense(editing.id, input) : api.createExpense(input))
      onDone()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <Card>
      <form onSubmit={onSubmit} className="space-y-4">
        <h2 className="font-bold text-slate-900">{editing ? 'Edit entry' : 'New entry'}</h2>
        <ErrorBanner message={error} />

        <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
          {(['EXPENSE', 'INCOME'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              className={`rounded-lg py-2 text-sm font-semibold transition ${
                type === t
                  ? t === 'EXPENSE' ? 'bg-white text-rose-600 shadow-sm' : 'bg-white text-emerald-600 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {t === 'EXPENSE' ? 'Expense' : 'Income'}
            </button>
          ))}
        </div>

        <Field label="Amount (¥)">
          <input type="number" inputMode="numeric" min={1} step={1} required placeholder="1200"
            className={`${inputClass} text-lg font-semibold`} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Category">
          <input list="categories" required maxLength={50} placeholder="Food" className={inputClass}
            value={category} onChange={(e) => setCategory(e.target.value)} />
          <datalist id="categories">
            {categories.map((c) => <option key={c} value={c} />)}
          </datalist>
        </Field>
        <Field label="Date">
          <input type="date" required className={inputClass} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Memo">
          <input maxLength={255} placeholder="Optional" className={inputClass}
            value={memo} onChange={(e) => setMemo(e.target.value)} />
        </Field>

        <div className="flex gap-2">
          <button type="submit" disabled={busy} className={`${buttonClass} flex-1`}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Add entry'}
          </button>
          {editing && (
            <button type="button" onClick={onCancel} className={`${ghostButtonClass} px-4`}>Cancel</button>
          )}
        </div>
      </form>
    </Card>
  )
}
