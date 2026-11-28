import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api, errorMessage } from '../api'
import { useMonth } from '../components/Layout'
import { CategoryInput } from '../components/CategoryInput'
import { SelectInput } from '../components/SelectInput'
import { YenInput } from '../components/YenInput'
import {
  buttonClass, Card, EmptyState, ErrorBanner, Field, ghostButtonClass, inputClass, PageHeader, quietButtonClass, Spinner,
} from '../components/ui'
import { currentMonth, formatDay, formatMonth, formatYen, today } from '../format'
import type { Expense, ExpenseInput, ExpenseType } from '../types'
import { useT } from '../i18n'
import { useLoad } from '../useLoad'

export function Expenses() {
  const { month } = useMonth()
  const { t, locale } = useT()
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
  // An expense must belong to a budget, so its category is picked from the budgets.
  // Income has no budget, so it stays free text, suggested from past income.
  const budgetCategories = budgets.map((b) => b.category).sort()
  const incomeCategories = [...new Set(expenses.filter((e) => e.type === 'INCOME').map((e) => e.category))].sort()

  async function onDelete(e: Expense) {
    if (!confirm(t('exp.confirmDelete', { name: e.memo || e.category, amount: formatYen(e.amount, locale) }))) return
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
      <PageHeader title={t('exp.title')} subtitle={formatMonth(month, locale)} />
      <div className="grid gap-8 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="lg:sticky lg:top-24 lg:self-start">
          <ExpenseForm
            // A new key remounts the form, which resets all of its fields.
            key={editing ? `edit-${editing.id}` : `new-${month}-${formVersion}`}
            month={month}
            editing={editing}
            budgetCategories={budgetCategories}
            incomeCategories={incomeCategories}
            onDone={() => {
              setEditing(null)
              setFormVersion((v) => v + 1)
              reload()
            }}
            onCancel={() => setEditing(null)}
          />
        </div>

        <div className="min-w-0 space-y-6">
          <Card>
            <dl className="stats">
              <div>
                <dt>{t('exp.income')}</dt>
                <dd>{formatYen(income, locale)}</dd>
              </div>
              <div>
                <dt>{t('exp.spent')}</dt>
                <dd>{formatYen(spent, locale)}</dd>
              </div>
              <div>
                <dt>{t('exp.net')}</dt>
                <dd data-state={income - spent < 0 ? 'over' : undefined}>{formatYen(income - spent, locale)}</dd>
              </div>
            </dl>
          </Card>
          <ErrorBanner message={error ?? actionError} />

          {loading && !data ? (
            <Spinner rows={6} columns={4} />
          ) : expenses.length === 0 ? (
            <EmptyState title={t('exp.emptyTitle')}>{t('exp.emptyBody')}</EmptyState>
          ) : (
            <Card className={loading ? 'opacity-60' : ''}>
              <table className="ledger ledger--stack">
                <thead>
                  <tr>
                    <th scope="col">{t('exp.colDate')}</th>
                    <th scope="col">{t('exp.colEntry')}</th>
                    <th scope="col" className="num">{t('exp.colAmount')}</th>
                    <th scope="col"><span className="visually-hidden">{t('common.actions')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {expenses.map((e) => (
                    <tr key={e.id} data-current={editing?.id === e.id}>
                      <td className="whitespace-nowrap text-sm text-muted">{formatDay(e.date, locale)}</td>
                      <td className="wide">
                        <span className="block font-medium text-ink">{e.memo || e.category}</span>
                        <span className="block text-sm text-muted">
                          {t('exp.rowMeta', { type: e.type === 'INCOME' ? t('exp.typeIncome') : t('exp.typeExpense'), category: e.category })}
                        </span>
                      </td>
                      <td className="num whitespace-nowrap text-ink" data-label={t('exp.colAmount')}>
                        {e.type === 'INCOME' ? '+' : '−'}
                        {formatYen(e.amount, locale)}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <button type="button" className={ghostButtonClass} onClick={() => setEditing(e)}>{t('common.edit')}</button>
                        <button type="button" className={`${ghostButtonClass} ml-3`} onClick={() => onDelete(e)}>{t('common.delete')}</button>
                      </td>
                    </tr>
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

function sum(list: Expense[]) {
  return list.reduce((total, e) => total + e.amount, 0)
}

interface FormProps {
  month: string
  editing: Expense | null
  budgetCategories: string[]
  incomeCategories: string[]
  onDone: () => void
  onCancel: () => void
}

function ExpenseForm({ month, editing, budgetCategories, incomeCategories, onDone, onCancel }: FormProps) {
  const [type, setType] = useState<ExpenseType>(editing?.type ?? 'EXPENSE')
  // New entries default to today when viewing the current month, else the 1st.
  const [date, setDate] = useState(editing?.date ?? (month === currentMonth() ? today() : `${month}-01`))
  const [category, setCategory] = useState(editing?.category ?? '')
  const [amount, setAmount] = useState(editing ? String(editing.amount) : '')
  const [memo, setMemo] = useState(editing?.memo ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { t } = useT()

  // Switching Expense <-> Income clears the category: the two lists differ.
  // Switching back to the entry's own type while editing restores its category.
  function changeType(next: ExpenseType) {
    if (next === type) return
    setType(next)
    setCategory(editing && editing.type === next ? editing.category : '')
  }

  // Editing an old expense whose category has no budget (e.g. seed "Books"):
  // keep it selectable so the form still works, labelled "(no budget)".
  const orphan = type === 'EXPENSE' && category !== '' && !budgetCategories.includes(category)
  const needsBudget = type === 'EXPENSE' && budgetCategories.length === 0 && !orphan

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    const yen = Number(amount)
    if (!Number.isInteger(yen) || yen <= 0) {
      setError(t('common.amountError'))
      return
    }
    if (!category.trim()) {
      setError(t('exp.pickCategory'))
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
    <form onSubmit={onSubmit} className="well space-y-4 p-5">
      <h2>{editing ? t('exp.editEntry') : t('exp.newEntry')}</h2>
      <ErrorBanner message={error} />

      <div className="segmented" role="group" aria-label={t('exp.entryType')}>
        {(['EXPENSE', 'INCOME'] as const).map((kind) => (
          <button key={kind} type="button" aria-pressed={type === kind} onClick={() => changeType(kind)}>
            {kind === 'EXPENSE' ? t('exp.typeExpense') : t('exp.typeIncome')}
          </button>
        ))}
      </div>

      <Field label={t('exp.amount')}>
        <YenInput required placeholder="1,200" name="amount"
          className={`${inputClass} input--figure`} value={amount} onValueChange={setAmount} />
      </Field>
      <Field label={t('exp.category')}>
        {type === 'EXPENSE' ? (
          <SelectInput
            className={inputClass}
            value={category}
            onChange={setCategory}
            disabled={needsBudget}
            placeholder={t('exp.pickCategory')}
            options={[
              ...budgetCategories.map((c) => ({ value: c, label: c })),
              ...(orphan ? [{ value: category, label: t('exp.noBudgetSuffix', { name: category }) }] : []),
            ]}
          />
        ) : (
          <CategoryInput name="category" required className={inputClass} value={category} onChange={setCategory} known={incomeCategories} />
        )}
      </Field>
      {needsBudget && (
        <p className="hint-box">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="8" cy="8" r="6.5" />
            <path d="M8 7.2v4M8 4.8v.1" strokeLinecap="round" />
          </svg>
          <span>
            {t('exp.needBudget').split('{link}')[0]}
            <Link to="/budgets" className="link font-semibold">{t('exp.needBudgetLink')}</Link>
            {t('exp.needBudget').split('{link}')[1]}
          </span>
        </p>
      )}
      <Field label={t('exp.date')}>
        <input type="date" required name="date" className={`${inputClass} input--figure`} value={date}
          onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label={t('exp.memo')}>
        <input maxLength={255} placeholder={t('exp.memoPlaceholder')} name="memo" className={inputClass}
          value={memo} onChange={(e) => setMemo(e.target.value)} />
      </Field>

      <div className="flex gap-3">
        <button type="submit" disabled={busy || needsBudget} aria-busy={busy} className={`${buttonClass} flex-1`}>
          {busy ? t('exp.saving') : editing ? t('exp.saveChanges') : t('exp.add')}
        </button>
        {editing && (
          <button type="button" onClick={onCancel} className={quietButtonClass}>{t('common.cancel')}</button>
        )}
      </div>
    </form>
  )
}
