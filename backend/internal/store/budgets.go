package store

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ErrCategoryTaken: renaming a budget onto a category that already has one.
var ErrCategoryTaken = errors.New("a budget with that category already exists")

// Budget maps to the budgets table; (user_id, category) is the primary key.
type Budget struct {
	UserID    uint64 `gorm:"primaryKey"`
	Category  string `gorm:"primaryKey"`
	Amount    int64  // monthly limit in yen
	UpdatedAt time.Time
}

func (s *Store) ListBudgets(ctx context.Context, userID uint64) ([]Budget, error) {
	out := []Budget{}
	err := s.db.WithContext(ctx).Where("user_id = ?", userID).Order("category").Find(&out).Error
	return out, err
}

// UpsertBudget creates or replaces the budget for one category:
// INSERT ... ON DUPLICATE KEY UPDATE amount = ..., updated_at = ...
func (s *Store) UpsertBudget(ctx context.Context, userID uint64, b Budget) error {
	b.UserID = userID
	return s.db.WithContext(ctx).Clauses(clause.OnConflict{
		DoUpdates: clause.AssignmentColumns([]string{"amount", "updated_at"}),
	}).Create(&b).Error
}

func (s *Store) DeleteBudget(ctx context.Context, userID uint64, category string) error {
	res := s.db.WithContext(ctx).Where("user_id = ? AND category = ?", userID, category).Delete(&Budget{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrNotFound
	}
	return nil
}

// RenameBudget renames a budget and sets its amount, and moves the user's
// EXPENSE entries in the old category to the new name, all in one transaction,
// so the dashboard never shows a half-renamed category.
// Returns how many expenses were moved.
//
// The column collation is utf8mb4_0900_ai_ci (case- and accent-insensitive),
// so "Food" -> "food" is the same row and is allowed; a different budget that
// already uses the new name is ErrCategoryTaken, never merged silently.
func (s *Store) RenameBudget(ctx context.Context, userID uint64, from, to string, amount int64) (int64, error) {
	var moved int64
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Lock the budget being renamed; it must exist.
		var cur Budget
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("user_id = ? AND category = ?", userID, from).Take(&cur).Error
		if err != nil {
			return notFound(err)
		}

		// Another budget already called `to`? (`<> from` excludes this row itself.)
		var taken int64
		if err := tx.Model(&Budget{}).
			Where("user_id = ? AND category = ? AND category <> ?", userID, to, from).
			Count(&taken).Error; err != nil {
			return err
		}
		if taken > 0 {
			return ErrCategoryTaken
		}

		res := tx.Model(&Budget{}).Where("user_id = ? AND category = ?", userID, from).
			Updates(map[string]any{"category": to, "amount": amount})
		if errors.Is(res.Error, gorm.ErrDuplicatedKey) { // lost a race with a concurrent insert
			return ErrCategoryTaken
		}
		if res.Error != nil {
			return res.Error
		}

		// Only expenses belong to budgets; income with the same name is left alone.
		res = tx.Model(&Expense{}).
			Where("user_id = ? AND type = ? AND category = ?", userID, TypeExpense, from).
			Update("category", to)
		moved = res.RowsAffected
		return res.Error
	})
	return moved, err
}
