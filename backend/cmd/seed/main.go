// Command seed inserts a demo user with realistic data for this month and
// last month. It is idempotent: if the demo user exists, it does nothing.
package main

import (
	"context"
	"database/sql"
	"log/slog"
	"os"
	"time"

	"spendly/internal/auth"
	"spendly/internal/config"
	"spendly/internal/database"
)

const (
	demoEmail    = "demo@spendly.local"
	demoPassword = "demo-password-123"
)

type entry struct {
	day      int
	typ      string
	category string
	amount   int64
	memo     string
}

// This month is tuned so the report shows all three states:
// Food 85% WARNING, Transport 112% OVER_BUDGET, Entertainment 40% OK,
// plus Books with spending but no budget.
var thisMonth = []entry{
	{1, "INCOME", "Salary", 320000, "給与"},
	{1, "EXPENSE", "Rent", 85000, "家賃"},
	{2, "EXPENSE", "Food", 4200, "スーパー (Life)"},
	{3, "EXPENSE", "Transport", 5000, "Suica チャージ"},
	{4, "EXPENSE", "Food", 1200, "ラーメン"},
	{5, "EXPENSE", "Entertainment", 2000, "映画"},
	{6, "EXPENSE", "Food", 6800, "まとめ買い"},
	{8, "EXPENSE", "Utilities", 9800, "電気・ガス"},
	{9, "EXPENSE", "Food", 3500, "居酒屋"},
	{10, "EXPENSE", "Transport", 6200, "新幹線 (片道)"},
	{11, "EXPENSE", "Books", 2500, "技術書"},
	{12, "EXPENSE", "Food", 8900, "週末の食材"},
	{14, "EXPENSE", "Entertainment", 4000, "ライブ"},
	{15, "EXPENSE", "Food", 9400, "外食"},
}

var lastMonth = []entry{
	{1, "INCOME", "Salary", 320000, "給与"},
	{1, "EXPENSE", "Rent", 85000, "家賃"},
	{3, "EXPENSE", "Food", 12000, "スーパー"},
	{7, "EXPENSE", "Transport", 7000, "定期外の移動"},
	{9, "EXPENSE", "Utilities", 10200, "電気・ガス"},
	{12, "EXPENSE", "Food", 9800, "外食"},
	{18, "EXPENSE", "Entertainment", 6000, "カラオケ"},
	{22, "EXPENSE", "Food", 11500, "まとめ買い"},
	{25, "INCOME", "Side job", 30000, "副業"},
}

var budgets = map[string]int64{
	"Food":          40000,
	"Transport":     10000,
	"Entertainment": 15000,
	"Utilities":     15000,
	"Rent":          85000,
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(logger); err != nil {
		logger.Error("seed failed", "error", err)
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	ctx := context.Background()
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	db, err := database.Open(ctx, cfg)
	if err != nil {
		return err
	}
	defer db.Close()

	var exists bool
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE email = ?)`, demoEmail).Scan(&exists); err != nil {
		return err
	}
	if exists {
		logger.Info("demo user already exists, skipping seed", "email", demoEmail)
		return nil
	}

	hash, err := auth.HashPassword(demoPassword)
	if err != nil {
		return err
	}

	// One transaction: a crash halfway leaves no half-seeded user.
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() // no-op after Commit

	res, err := tx.ExecContext(ctx, `INSERT INTO users (email, password_hash) VALUES (?, ?)`, demoEmail, hash)
	if err != nil {
		return err
	}
	userID, err := res.LastInsertId()
	if err != nil {
		return err
	}

	now := time.Now().UTC()
	thisStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	lastStart := thisStart.AddDate(0, -1, 0)

	// Dates in this month are capped at today, so the demo never shows the future.
	if err := insert(ctx, tx, userID, thisStart, thisMonth, now.Day()); err != nil {
		return err
	}
	if err := insert(ctx, tx, userID, lastStart, lastMonth, 28); err != nil {
		return err
	}
	for category, amount := range budgets {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO budgets (user_id, category, amount) VALUES (?, ?, ?)`, userID, category, amount); err != nil {
			return err
		}
	}

	if err := tx.Commit(); err != nil {
		return err
	}
	logger.Info("seeded demo data", "email", demoEmail, "password", demoPassword,
		"expenses", len(thisMonth)+len(lastMonth), "budgets", len(budgets))
	return nil
}

func insert(ctx context.Context, tx *sql.Tx, userID int64, monthStart time.Time, entries []entry, maxDay int) error {
	for _, e := range entries {
		day := min(e.day, maxDay)
		date := monthStart.AddDate(0, 0, day-1)
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO expenses (user_id, date, type, category, amount, memo) VALUES (?, ?, ?, ?, ?, ?)`,
			userID, date, e.typ, e.category, e.amount, e.memo); err != nil {
			return err
		}
	}
	return nil
}
