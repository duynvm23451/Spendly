package store

import (
	"context"
	"time"

	"gorm.io/gorm"
)

const (
	TypeIncome  = "INCOME"
	TypeExpense = "EXPENSE"
)

// Expense maps to the expenses table.
type Expense struct {
	ID        uint64 `gorm:"primaryKey"`
	UserID    uint64
	Date      time.Time `gorm:"type:date"`
	Type      string
	Category  string
	Amount    int64 // yen
	Memo      string
	CreatedAt time.Time // set by GORM on Create
	UpdatedAt time.Time // set by GORM on Create and Updates
}

// ExpenseInput is what a client may set; ID, owner and timestamps are not.
type ExpenseInput struct {
	Date     time.Time
	Type     string
	Category string
	Amount   int64
	Memo     string
}

func (s *Store) CreateExpense(ctx context.Context, userID uint64, in ExpenseInput) (Expense, error) {
	e := Expense{
		UserID: userID, Date: in.Date, Type: in.Type,
		Category: in.Category, Amount: in.Amount, Memo: in.Memo,
	}
	// INSERT ... ; GORM fills e.ID from LAST_INSERT_ID().
	if err := s.db.WithContext(ctx).Create(&e).Error; err != nil {
		return Expense{}, err
	}
	return e, nil
}

// ownExpense scopes every expense query to one user: the IDOR guard.
func (s *Store) ownExpense(ctx context.Context, userID, id uint64) *gorm.DB {
	return s.db.WithContext(ctx).Model(&Expense{}).Where("id = ? AND user_id = ?", id, userID)
}

func (s *Store) GetExpense(ctx context.Context, userID, id uint64) (Expense, error) {
	var e Expense
	err := s.ownExpense(ctx, userID, id).Take(&e).Error
	return e, notFound(err)
}

// ListExpenses returns one user's expenses in [from, to), newest first.
func (s *Store) ListExpenses(ctx context.Context, userID uint64, from, to time.Time) ([]Expense, error) {
	out := []Expense{}
	err := s.db.WithContext(ctx).
		Where("user_id = ? AND date >= ? AND date < ?", userID, from, to).
		Order("date DESC, id DESC").
		Find(&out).Error
	return out, err
}

func (s *Store) UpdateExpense(ctx context.Context, userID, id uint64, in ExpenseInput) (Expense, error) {
	// A map (not a struct) so zero values are written too; GORM adds updated_at.
	res := s.ownExpense(ctx, userID, id).Updates(map[string]any{
		"date": in.Date, "type": in.Type, "category": in.Category, "amount": in.Amount, "memo": in.Memo,
	})
	if res.Error != nil {
		return Expense{}, res.Error
	}
	// ClientFoundRows=true in the DSN: this counts matched rows, not changed rows.
	if res.RowsAffected == 0 {
		return Expense{}, ErrNotFound
	}
	return s.GetExpense(ctx, userID, id)
}

func (s *Store) DeleteExpense(ctx context.Context, userID, id uint64) error {
	res := s.db.WithContext(ctx).Where("id = ? AND user_id = ?", id, userID).Delete(&Expense{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrNotFound
	}
	return nil
}

// MonthlySpending sums EXPENSE amounts per category in [from, to).
// GORM builds the same SQL as before, so idx_expenses_user_type_date_cat_amt
// still serves it (see docs/explain.md):
//
//	SELECT category, SUM(amount) AS total FROM expenses
//	WHERE user_id = ? AND type = 'EXPENSE' AND date >= ? AND date < ?
//	GROUP BY category
func (s *Store) MonthlySpending(ctx context.Context, userID uint64, from, to time.Time) (map[string]int64, error) {
	var rows []struct {
		Category string
		Total    int64
	}
	err := s.db.WithContext(ctx).Model(&Expense{}).
		Select("category, SUM(amount) AS total").
		Where("user_id = ? AND type = ? AND date >= ? AND date < ?", userID, TypeExpense, from, to).
		Group("category").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	out := make(map[string]int64, len(rows))
	for _, r := range rows {
		out[r.Category] = r.Total
	}
	return out, nil
}
