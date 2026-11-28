//go:build integration

// Integration tests: the GORM store against a real MySQL (the docker compose one).
//
//	DB_HOST=localhost DB_PORT=3307 DB_USER=spendly DB_PASSWORD=spendly-local DB_NAME=spendly \
//	  go test -tags integration ./internal/store/
//
// Each run creates its own user and deletes it at the end (ON DELETE CASCADE
// removes its expenses and budgets), so the demo data is never touched.
package store

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"spendly/internal/config"
	"spendly/internal/database"
)

func openTestStore(t *testing.T) *Store {
	t.Helper()
	cfg, err := config.Load()
	if err != nil {
		t.Skipf("DB env not set, skipping integration test: %v", err)
	}
	db, err := database.Open(context.Background(), cfg)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	s, err := New(db)
	if err != nil {
		t.Fatalf("gorm: %v", err)
	}
	return s
}

func day(s string) time.Time {
	d, _ := time.Parse(time.DateOnly, s)
	return d
}

func TestStoreAgainstMySQL(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t)

	email := fmt.Sprintf("it-%d@example.com", time.Now().UnixNano())
	u, err := s.CreateUser(ctx, email, "$2a$10$hash")
	if err != nil || u.ID == 0 {
		t.Fatalf("CreateUser: %+v %v", u, err)
	}
	t.Cleanup(func() { s.db.Exec("DELETE FROM users WHERE id = ?", u.ID) })

	if _, err := s.CreateUser(ctx, email, "x"); !errors.Is(err, ErrEmailTaken) {
		t.Errorf("duplicate email: got %v, want ErrEmailTaken", err)
	}
	if got, err := s.GetUserByEmail(ctx, email); err != nil || got.ID != u.ID {
		t.Errorf("GetUserByEmail: %+v %v", got, err)
	}
	if _, err := s.GetUserByEmail(ctx, "nobody-"+email); !errors.Is(err, ErrNotFound) {
		t.Errorf("missing user: got %v, want ErrNotFound", err)
	}

	// Expenses: create, read, update (same values too), list by month, delete.
	e, err := s.CreateExpense(ctx, u.ID, ExpenseInput{Date: day("2026-11-03"), Type: TypeExpense, Category: "Food", Amount: 1200, Memo: "ラーメン"})
	if err != nil || e.ID == 0 || e.CreatedAt.IsZero() {
		t.Fatalf("CreateExpense: %+v %v", e, err)
	}
	got, err := s.GetExpense(ctx, u.ID, e.ID)
	if err != nil || got.Memo != "ラーメン" || got.Date.Format(time.DateOnly) != "2026-11-03" {
		t.Errorf("GetExpense: %+v %v", got, err)
	}
	if _, err := s.GetExpense(ctx, u.ID+999999, e.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("another user's expense: got %v, want ErrNotFound (IDOR guard)", err)
	}
	same := ExpenseInput{Date: day("2026-11-03"), Type: TypeExpense, Category: "Food", Amount: 1200, Memo: "ラーメン"}
	if _, err := s.UpdateExpense(ctx, u.ID, e.ID, same); err != nil {
		t.Errorf("update with identical values must not be 'not found' (ClientFoundRows): %v", err)
	}
	upd, err := s.UpdateExpense(ctx, u.ID, e.ID, ExpenseInput{Date: day("2026-11-04"), Type: TypeExpense, Category: "Food", Amount: 1500, Memo: ""})
	if err != nil || upd.Amount != 1500 || upd.Memo != "" {
		t.Errorf("UpdateExpense (zero memo must be written): %+v %v", upd, err)
	}
	s.CreateExpense(ctx, u.ID, ExpenseInput{Date: day("2026-11-20"), Type: TypeExpense, Category: "Transport", Amount: 6000})
	s.CreateExpense(ctx, u.ID, ExpenseInput{Date: day("2026-11-25"), Type: TypeIncome, Category: "Salary", Amount: 300000})
	s.CreateExpense(ctx, u.ID, ExpenseInput{Date: day("2026-10-31"), Type: TypeExpense, Category: "Food", Amount: 9999})

	list, err := s.ListExpenses(ctx, u.ID, day("2026-11-01"), day("2026-12-01"))
	if err != nil || len(list) != 3 || list[0].Category != "Salary" {
		t.Errorf("ListExpenses (3 in Nov, newest first): %d %v", len(list), err)
	}

	spent, err := s.MonthlySpending(ctx, u.ID, day("2026-11-01"), day("2026-12-01"))
	if err != nil || spent["Food"] != 1500 || spent["Transport"] != 6000 || len(spent) != 2 {
		t.Errorf("MonthlySpending (income and October excluded): %v %v", spent, err)
	}

	if err := s.DeleteExpense(ctx, u.ID, e.ID); err != nil {
		t.Errorf("DeleteExpense: %v", err)
	}
	if err := s.DeleteExpense(ctx, u.ID, e.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("delete twice: got %v, want ErrNotFound", err)
	}

	// Budgets: insert, upsert, list, delete.
	if err := s.UpsertBudget(ctx, u.ID, Budget{Category: "Food", Amount: 40000}); err != nil {
		t.Fatalf("UpsertBudget insert: %v", err)
	}
	if err := s.UpsertBudget(ctx, u.ID, Budget{Category: "Food", Amount: 45000}); err != nil {
		t.Fatalf("UpsertBudget update: %v", err)
	}
	budgets, err := s.ListBudgets(ctx, u.ID)
	if err != nil || len(budgets) != 1 || budgets[0].Amount != 45000 {
		t.Errorf("ListBudgets after upsert: %+v %v", budgets, err)
	}
	if err := s.DeleteBudget(ctx, u.ID, "Food"); err != nil {
		t.Errorf("DeleteBudget: %v", err)
	}
	if err := s.DeleteBudget(ctx, u.ID, "Food"); !errors.Is(err, ErrNotFound) {
		t.Errorf("delete budget twice: got %v, want ErrNotFound", err)
	}
}

func TestRenameBudgetAgainstMySQL(t *testing.T) {
	ctx := context.Background()
	s := openTestStore(t)
	u, err := s.CreateUser(ctx, fmt.Sprintf("rn-%d@example.com", time.Now().UnixNano()), "x")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.db.Exec("DELETE FROM users WHERE id = ?", u.ID) })

	s.UpsertBudget(ctx, u.ID, Budget{Category: "Food", Amount: 40000})
	s.UpsertBudget(ctx, u.ID, Budget{Category: "Rent", Amount: 85000})
	s.CreateExpense(ctx, u.ID, ExpenseInput{Date: day("2026-11-03"), Type: TypeExpense, Category: "Food", Amount: 1200})
	s.CreateExpense(ctx, u.ID, ExpenseInput{Date: day("2026-10-03"), Type: TypeExpense, Category: "Food", Amount: 800})
	s.CreateExpense(ctx, u.ID, ExpenseInput{Date: day("2026-11-25"), Type: TypeIncome, Category: "Food", Amount: 5000})

	moved, err := s.RenameBudget(ctx, u.ID, "Food", "Ăn uống", 45000)
	if err != nil || moved != 2 {
		t.Fatalf("rename: moved=%d err=%v (want 2 expenses, income untouched)", moved, err)
	}
	spent, _ := s.MonthlySpending(ctx, u.ID, day("2026-11-01"), day("2026-12-01"))
	if spent["Ăn uống"] != 1200 || spent["Food"] != 0 {
		t.Errorf("spending follows the rename: %v", spent)
	}
	if _, err := s.RenameBudget(ctx, u.ID, "Rent", "Ăn uống", 1); !errors.Is(err, ErrCategoryTaken) {
		t.Errorf("onto an existing budget: %v, want ErrCategoryTaken", err)
	}
	// The collation is case-insensitive: changing only the case is the same row, not a conflict.
	if _, err := s.RenameBudget(ctx, u.ID, "Rent", "rent", 90000); err != nil {
		t.Errorf("case-only rename: %v", err)
	}
	if _, err := s.RenameBudget(ctx, u.ID, "Nope", "X", 1); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown budget: %v, want ErrNotFound", err)
	}
	list, _ := s.ListBudgets(ctx, u.ID)
	// ORDER BY uses the accent-insensitive collation, so "Ăn uống" sorts as "An uong", before "rent".
	if len(list) != 2 || list[0].Category != "Ăn uống" || list[0].Amount != 45000 || list[1].Category != "rent" || list[1].Amount != 90000 {
		t.Errorf("budgets after renames: %+v", list)
	}
}
