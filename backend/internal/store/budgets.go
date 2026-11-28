package store

import "context"

type Budget struct {
	Category string
	Amount   int64 // monthly limit in yen
}

func (s *Store) ListBudgets(ctx context.Context, userID uint64) ([]Budget, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT category, amount FROM budgets WHERE user_id = ? ORDER BY category`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []Budget{}
	for rows.Next() {
		var b Budget
		if err := rows.Scan(&b.Category, &b.Amount); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// UpsertBudget creates or replaces the budget for one category.
func (s *Store) UpsertBudget(ctx context.Context, userID uint64, b Budget) error {
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO budgets (user_id, category, amount) VALUES (?, ?, ?) AS new
		 ON DUPLICATE KEY UPDATE amount = new.amount`, // row alias: MySQL 8.0.19+, VALUES() is deprecated
		userID, b.Category, b.Amount)
	return err
}

func (s *Store) DeleteBudget(ctx context.Context, userID uint64, category string) error {
	res, err := s.db.ExecContext(ctx,
		`DELETE FROM budgets WHERE user_id = ? AND category = ?`, userID, category)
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
