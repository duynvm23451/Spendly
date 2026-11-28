package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

const (
	TypeIncome  = "INCOME"
	TypeExpense = "EXPENSE"
)

type Expense struct {
	ID        uint64
	UserID    uint64
	Date      time.Time
	Type      string
	Category  string
	Amount    int64 // yen
	Memo      string
	CreatedAt time.Time
	UpdatedAt time.Time
}

// ExpenseInput is what a client may set; ID, owner and timestamps are not.
type ExpenseInput struct {
	Date     time.Time
	Type     string
	Category string
	Amount   int64
	Memo     string
}

const expenseColumns = `id, user_id, date, type, category, amount, memo, created_at, updated_at`

func scanExpense(row interface{ Scan(...any) error }) (Expense, error) {
	var e Expense
	err := row.Scan(&e.ID, &e.UserID, &e.Date, &e.Type, &e.Category, &e.Amount, &e.Memo, &e.CreatedAt, &e.UpdatedAt)
	return e, err
}

func (s *Store) CreateExpense(ctx context.Context, userID uint64, in ExpenseInput) (Expense, error) {
	res, err := s.db.ExecContext(ctx,
		`INSERT INTO expenses (user_id, date, type, category, amount, memo) VALUES (?, ?, ?, ?, ?, ?)`,
		userID, in.Date, in.Type, in.Category, in.Amount, in.Memo)
	if err != nil {
		return Expense{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return Expense{}, err
	}
	return s.GetExpense(ctx, userID, uint64(id))
}

func (s *Store) GetExpense(ctx context.Context, userID, id uint64) (Expense, error) {
	e, err := scanExpense(s.db.QueryRowContext(ctx,
		`SELECT `+expenseColumns+` FROM expenses WHERE id = ? AND user_id = ?`, id, userID))
	if errors.Is(err, sql.ErrNoRows) {
		return Expense{}, ErrNotFound
	}
	return e, err
}

// ListExpenses returns one user's expenses in [from, to), newest first.
func (s *Store) ListExpenses(ctx context.Context, userID uint64, from, to time.Time) ([]Expense, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT `+expenseColumns+` FROM expenses
		 WHERE user_id = ? AND date >= ? AND date < ?
		 ORDER BY date DESC, id DESC`, userID, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []Expense{}
	for rows.Next() {
		e, err := scanExpense(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func (s *Store) UpdateExpense(ctx context.Context, userID, id uint64, in ExpenseInput) (Expense, error) {
	res, err := s.db.ExecContext(ctx,
		`UPDATE expenses SET date = ?, type = ?, category = ?, amount = ?, memo = ?
		 WHERE id = ? AND user_id = ?`,
		in.Date, in.Type, in.Category, in.Amount, in.Memo, id, userID)
	if err != nil {
		return Expense{}, err
	}
	// ClientFoundRows=true in the DSN: this counts matched rows, not changed rows.
	if n, err := res.RowsAffected(); err != nil {
		return Expense{}, err
	} else if n == 0 {
		return Expense{}, ErrNotFound
	}
	return s.GetExpense(ctx, userID, id)
}

func (s *Store) DeleteExpense(ctx context.Context, userID, id uint64) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM expenses WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrNotFound
	}
	return nil
}

// MonthlySpending sums EXPENSE amounts per category in [from, to).
// This is the query idx_expenses_user_type_date_cat_amt is built for.
func (s *Store) MonthlySpending(ctx context.Context, userID uint64, from, to time.Time) (map[string]int64, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT category, SUM(amount) FROM expenses
		 WHERE user_id = ? AND type = 'EXPENSE' AND date >= ? AND date < ?
		 GROUP BY category`, userID, from, to)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := map[string]int64{}
	for rows.Next() {
		var category string
		var total int64
		if err := rows.Scan(&category, &total); err != nil {
			return nil, err
		}
		out[category] = total
	}
	return out, rows.Err()
}
