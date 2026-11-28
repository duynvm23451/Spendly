// The only place that calls fetch(). Every path is relative (/api/...), so
// the browser sends it to the same origin: Vite's proxy locally, CloudFront
// on AWS. Same origin means no CORS configuration anywhere.
import type { Budget, Expense, ExpenseInput, MonthlyReport, User } from './types'

const TOKEN_KEY = 'spendly.token'

// The JWT lives in localStorage (see docs/decisions.md for the XSS trade-off).
export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

// Fired when the API rejects our token (expired or invalid). AuthProvider
// listens for it and logs the user out.
export const UNAUTHORIZED_EVENT = 'spendly:unauthorized'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = tokenStore.get()
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (res.status === 401 && token) {
    tokenStore.clear()
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export const api = {
  register: (email: string, password: string) =>
    request<User>('POST', '/auth/register', { email, password }),
  login: (email: string, password: string) =>
    request<{ token: string }>('POST', '/auth/login', { email, password }),
  me: () => request<User>('GET', '/me'),

  listExpenses: (month: string) =>
    request<{ expenses: Expense[] }>('GET', `/expenses?month=${month}`).then((r) => r.expenses),
  createExpense: (input: ExpenseInput) => request<Expense>('POST', '/expenses', input),
  updateExpense: (id: number, input: ExpenseInput) =>
    request<Expense>('PUT', `/expenses/${id}`, input),
  deleteExpense: (id: number) => request<void>('DELETE', `/expenses/${id}`),

  listBudgets: () => request<{ budgets: Budget[] }>('GET', '/budgets').then((r) => r.budgets),
  putBudget: (category: string, amount: number) =>
    request<Budget>('PUT', `/budgets/${encodeURIComponent(category)}`, { amount }),
  // Rename and/or change the amount; expenses in the old category move with it.
  renameBudget: (from: string, to: string, amount: number) =>
    request<Budget & { moved_expenses: number }>('PATCH', `/budgets/${encodeURIComponent(from)}`, { category: to, amount }),
  deleteBudget: (category: string) =>
    request<void>('DELETE', `/budgets/${encodeURIComponent(category)}`),

  monthlyReport: (month: string) =>
    request<MonthlyReport>('GET', `/reports/monthly?month=${month}`),
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong'
}
