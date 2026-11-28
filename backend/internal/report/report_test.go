package report

import (
	"testing"
	"time"
)

func TestStatusFor(t *testing.T) {
	tests := []struct {
		name          string
		spent, budget int64
		want          Status
	}{
		{"nothing spent", 0, 10000, StatusOK},
		{"just under 80%", 7999, 10000, StatusOK},
		{"exactly 80%", 8000, 10000, StatusWarning},
		{"99%", 9900, 10000, StatusWarning},
		{"exactly 100%", 10000, 10000, StatusOver},
		{"over budget", 15000, 10000, StatusOver},
		// 80% of 3 yen is 2.4: 2 is under, 3 is over. No float involved.
		{"tiny budget under", 2, 3, StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := StatusFor(tt.spent, tt.budget); got != tt.want {
				t.Errorf("StatusFor(%d, %d) = %s, want %s", tt.spent, tt.budget, got, tt.want)
			}
		})
	}
}

func TestBuild(t *testing.T) {
	spent := map[string]int64{"Food": 34000, "Transport": 11200, "Books": 2500}
	budgets := map[string]int64{"Food": 40000, "Transport": 10000, "Hobby": 15000}

	r := Build("2026-11", spent, budgets)

	if r.TotalSpent != 47700 {
		t.Errorf("TotalSpent = %d, want 47700", r.TotalSpent)
	}
	if r.TotalBudget != 65000 {
		t.Errorf("TotalBudget = %d, want 65000", r.TotalBudget)
	}

	wantOrder := []string{"Books", "Food", "Hobby", "Transport"}
	if len(r.Lines) != len(wantOrder) {
		t.Fatalf("got %d lines, want %d", len(r.Lines), len(wantOrder))
	}
	for i, c := range wantOrder {
		if r.Lines[i].Category != c {
			t.Errorf("line %d = %s, want %s", i, r.Lines[i].Category, c)
		}
	}

	books := r.Lines[0]
	if books.Budget != nil || books.Status != nil || books.UsagePercent != nil {
		t.Errorf("category without budget should have nil budget/status, got %+v", books)
	}

	food := r.Lines[1]
	if *food.Status != StatusWarning || *food.UsagePercent != 85 {
		t.Errorf("Food = %s %d%%, want WARNING 85%%", *food.Status, *food.UsagePercent)
	}

	hobby := r.Lines[2]
	if hobby.Spent != 0 || *hobby.Status != StatusOK {
		t.Errorf("budget with no spending should be 0 / OK, got %+v", hobby)
	}

	transport := r.Lines[3]
	if *transport.Status != StatusOver || *transport.UsagePercent != 112 {
		t.Errorf("Transport = %s %d%%, want OVER_BUDGET 112%%", *transport.Status, *transport.UsagePercent)
	}
}

func TestBuildEmpty(t *testing.T) {
	r := Build("2026-11", nil, nil)
	if r.Lines == nil {
		t.Error("Lines must be [] not null in JSON")
	}
}

func TestParseMonth(t *testing.T) {
	from, to, err := ParseMonth("2026-12")
	if err != nil {
		t.Fatal(err)
	}
	if !from.Equal(time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)) ||
		!to.Equal(time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)) {
		t.Errorf("got [%s, %s), want [2026-12-01, 2027-01-01)", from, to)
	}

	for _, bad := range []string{"", "2026-13", "2026-1", "2026/11", "2026-11-01"} {
		if _, _, err := ParseMonth(bad); err == nil {
			t.Errorf("ParseMonth(%q) should fail", bad)
		}
	}
}
