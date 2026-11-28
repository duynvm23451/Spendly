package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"spendly/internal/report"
)

// monthlyReport: SQL sums spending per category, report.Build applies the
// budget rules. Keeping the rules out of SQL makes them unit-testable.
func (h *handler) monthlyReport(c *gin.Context) {
	month, from, to, ok := parseMonthQuery(c)
	if !ok {
		return
	}
	ctx, userID := c.Request.Context(), currentUserID(c)

	spent, err := h.store.MonthlySpending(ctx, userID, from, to)
	if err != nil {
		h.internalError(c, err)
		return
	}
	list, err := h.store.ListBudgets(ctx, userID)
	if err != nil {
		h.internalError(c, err)
		return
	}
	budgets := make(map[string]int64, len(list))
	for _, b := range list {
		budgets[b.Category] = b.Amount
	}

	c.JSON(http.StatusOK, report.Build(month, spent, budgets))
}
