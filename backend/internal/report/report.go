// Package report holds the monthly budget logic. It has no database code,
// so every rule here is covered by plain unit tests.
package report

import (
	"fmt"
	"sort"
	"time"
)

type Status string

const (
	StatusOK      Status = "OK"
	StatusWarning Status = "WARNING"     // spent >= 80% of budget
	StatusOver    Status = "OVER_BUDGET" // spent >= 100% of budget

	warningPercent = 80
)

// Line is one category in the report. Budget, UsagePercent and Status are
// nil when the category has spending but no budget set.
type Line struct {
	Category     string  `json:"category"`
	Spent        int64   `json:"spent"`
	Budget       *int64  `json:"budget"`
	UsagePercent *int64  `json:"usage_percent"`
	Status       *Status `json:"status"`
}

type Report struct {
	Month       string `json:"month"`
	TotalSpent  int64  `json:"total_spent"`
	TotalBudget int64  `json:"total_budget"`
	Lines       []Line `json:"categories"`
}

// ParseMonth turns "2026-11" into the half-open range [2026-11-01, 2026-12-01).
// A half-open range lets the SQL use "date >= ? AND date < ?", which can use
// an index, unlike MONTH(date) = ?.
func ParseMonth(s string) (from, to time.Time, err error) {
	from, err = time.Parse("2006-01", s)
	if err != nil {
		return time.Time{}, time.Time{}, fmt.Errorf("month must be YYYY-MM: %q", s)
	}
	return from, from.AddDate(0, 1, 0), nil
}

// StatusFor uses integer math only: spent*100 >= budget*80 instead of
// spent/budget >= 0.8, so there is no float rounding on money.
func StatusFor(spent, budget int64) Status {
	switch {
	case spent >= budget:
		return StatusOver
	case spent*100 >= budget*warningPercent:
		return StatusWarning
	default:
		return StatusOK
	}
}

// Build merges spending and budgets (both keyed by category) into a report.
// Categories appear if they have either spending or a budget; output is
// sorted by category name so responses are stable.
func Build(month string, spent, budgets map[string]int64) Report {
	r := Report{Month: month, Lines: []Line{}}

	categories := map[string]struct{}{}
	for c := range spent {
		categories[c] = struct{}{}
	}
	for c := range budgets {
		categories[c] = struct{}{}
	}

	for c := range categories {
		line := Line{Category: c, Spent: spent[c]}
		if b, ok := budgets[c]; ok {
			pct := line.Spent * 100 / b // integer division, floors
			st := StatusFor(line.Spent, b)
			line.Budget, line.UsagePercent, line.Status = &b, &pct, &st
			r.TotalBudget += b
		}
		r.TotalSpent += line.Spent
		r.Lines = append(r.Lines, line)
	}

	sort.Slice(r.Lines, func(i, j int) bool { return r.Lines[i].Category < r.Lines[j].Category })
	return r
}
