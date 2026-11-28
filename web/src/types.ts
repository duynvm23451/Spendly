// Mirrors the JSON returned by the Go API. Amounts are integer yen.

export type ExpenseType = 'INCOME' | 'EXPENSE'

export interface Expense {
  id: number
  date: string // YYYY-MM-DD
  type: ExpenseType
  category: string
  amount: number
  memo: string
  created_at: string
  updated_at: string
}

export type ExpenseInput = Pick<Expense, 'date' | 'type' | 'category' | 'amount' | 'memo'>

export interface Budget {
  category: string
  amount: number
}

export type BudgetStatus = 'OK' | 'WARNING' | 'OVER_BUDGET'

export interface ReportLine {
  category: string
  spent: number
  budget: number | null // null = spending in a category without a budget
  usage_percent: number | null
  status: BudgetStatus | null
}

export interface MonthlyReport {
  month: string
  total_spent: number
  total_budget: number
  categories: ReportLine[]
}

export interface User {
  id: number
  email: string
  created_at: string
}
