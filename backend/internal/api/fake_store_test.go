package api

import (
	"context"

	"sort"
	"sync"
	"time"

	"spendly/internal/store"
)

// fakeStore is an in-memory Store. It mimics the real store's rules:
// unique emails, and every expense/budget lookup is scoped by user ID.
type fakeStore struct {
	mu       sync.Mutex
	pingErr  error
	nextID   uint64
	users    map[uint64]store.User
	expenses map[uint64]store.Expense
	budgets  map[uint64]map[string]int64
}

func newFakeStore() *fakeStore {
	return &fakeStore{
		users:    map[uint64]store.User{},
		expenses: map[uint64]store.Expense{},
		budgets:  map[uint64]map[string]int64{},
	}
}

func (f *fakeStore) Ping(context.Context) error { return f.pingErr }

func (f *fakeStore) CreateUser(_ context.Context, email, hash string) (store.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, u := range f.users {
		if u.Email == email {
			return store.User{}, store.ErrEmailTaken
		}
	}
	f.nextID++
	u := store.User{ID: f.nextID, Email: email, PasswordHash: hash, CreatedAt: time.Now()}
	f.users[u.ID] = u
	return u, nil
}

func (f *fakeStore) GetUserByEmail(_ context.Context, email string) (store.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, u := range f.users {
		if u.Email == email {
			return u, nil
		}
	}
	return store.User{}, store.ErrNotFound
}

func (f *fakeStore) GetUserByID(_ context.Context, id uint64) (store.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if u, ok := f.users[id]; ok {
		return u, nil
	}
	return store.User{}, store.ErrNotFound
}

func (f *fakeStore) CreateExpense(_ context.Context, userID uint64, in store.ExpenseInput) (store.Expense, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.nextID++
	e := store.Expense{ID: f.nextID, UserID: userID, Date: in.Date, Type: in.Type,
		Category: in.Category, Amount: in.Amount, Memo: in.Memo}
	f.expenses[e.ID] = e
	return e, nil
}

func (f *fakeStore) GetExpense(_ context.Context, userID, id uint64) (store.Expense, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	e, ok := f.expenses[id]
	if !ok || e.UserID != userID {
		return store.Expense{}, store.ErrNotFound
	}
	return e, nil
}

func (f *fakeStore) ListExpenses(_ context.Context, userID uint64, from, to time.Time) ([]store.Expense, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := []store.Expense{}
	for _, e := range f.expenses {
		if e.UserID == userID && !e.Date.Before(from) && e.Date.Before(to) {
			out = append(out, e)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	return out, nil
}

func (f *fakeStore) UpdateExpense(ctx context.Context, userID, id uint64, in store.ExpenseInput) (store.Expense, error) {
	e, err := f.GetExpense(ctx, userID, id)
	if err != nil {
		return store.Expense{}, err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	e.Date, e.Type, e.Category, e.Amount, e.Memo = in.Date, in.Type, in.Category, in.Amount, in.Memo
	f.expenses[id] = e
	return e, nil
}

func (f *fakeStore) DeleteExpense(ctx context.Context, userID, id uint64) error {
	if _, err := f.GetExpense(ctx, userID, id); err != nil {
		return err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.expenses, id)
	return nil
}

func (f *fakeStore) MonthlySpending(ctx context.Context, userID uint64, from, to time.Time) (map[string]int64, error) {
	list, _ := f.ListExpenses(ctx, userID, from, to)
	out := map[string]int64{}
	for _, e := range list {
		if e.Type == store.TypeExpense {
			out[e.Category] += e.Amount
		}
	}
	return out, nil
}

func (f *fakeStore) ListBudgets(_ context.Context, userID uint64) ([]store.Budget, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := []store.Budget{}
	for c, a := range f.budgets[userID] {
		out = append(out, store.Budget{Category: c, Amount: a})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Category < out[j].Category })
	return out, nil
}

func (f *fakeStore) UpsertBudget(_ context.Context, userID uint64, b store.Budget) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.budgets[userID] == nil {
		f.budgets[userID] = map[string]int64{}
	}
	f.budgets[userID][b.Category] = b.Amount
	return nil
}

func (f *fakeStore) DeleteBudget(_ context.Context, userID uint64, category string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := f.budgets[userID][category]; !ok {
		return store.ErrNotFound
	}
	delete(f.budgets[userID], category)
	return nil
}

// RenameBudget mirrors the real store (exact-match names; MySQL's collation
// is case-insensitive, which the integration test covers).
func (f *fakeStore) RenameBudget(_ context.Context, userID uint64, from, to string, amount int64) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := f.budgets[userID][from]; !ok {
		return 0, store.ErrNotFound
	}
	if _, ok := f.budgets[userID][to]; ok && to != from {
		return 0, store.ErrCategoryTaken
	}
	delete(f.budgets[userID], from)
	f.budgets[userID][to] = amount
	var moved int64
	for id, e := range f.expenses {
		if e.UserID == userID && e.Type == store.TypeExpense && e.Category == from {
			e.Category = to
			f.expenses[id] = e
			moved++
		}
	}
	return moved, nil
}

var _ Store = (*fakeStore)(nil)
