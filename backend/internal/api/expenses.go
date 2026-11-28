package api

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"spendly/internal/report"
	"spendly/internal/store"
)

// amount is int64 yen. JSON 1500.5 fails to decode into int64 -> 400,
// so fractional yen are rejected at the edge.
type expenseRequest struct {
	Date     string `json:"date" binding:"required,datetime=2006-01-02"`
	Type     string `json:"type" binding:"required,oneof=INCOME EXPENSE"`
	Category string `json:"category" binding:"required,max=50"`
	Amount   int64  `json:"amount" binding:"required,gt=0,lte=1000000000000"`
	Memo     string `json:"memo" binding:"max=255"`
}

type expenseResponse struct {
	ID        uint64    `json:"id"`
	Date      string    `json:"date"`
	Type      string    `json:"type"`
	Category  string    `json:"category"`
	Amount    int64     `json:"amount"`
	Memo      string    `json:"memo"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

func toExpenseResponse(e store.Expense) expenseResponse {
	return expenseResponse{
		ID: e.ID, Date: e.Date.Format(time.DateOnly), Type: e.Type, Category: e.Category,
		Amount: e.Amount, Memo: e.Memo, CreatedAt: e.CreatedAt, UpdatedAt: e.UpdatedAt,
	}
}

// bindExpense validates the body. Both POST and PUT send the full object.
func bindExpense(c *gin.Context) (store.ExpenseInput, bool) {
	var req expenseRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		badRequest(c, "invalid expense: need date (YYYY-MM-DD), type (INCOME|EXPENSE), category (max 50 chars), amount (integer yen, at least 1), memo (max 255 chars)")
		return store.ExpenseInput{}, false
	}
	category := strings.TrimSpace(req.Category)
	if category == "" {
		badRequest(c, "category must not be blank")
		return store.ExpenseInput{}, false
	}
	date, _ := time.Parse(time.DateOnly, req.Date) // format already validated by binding
	return store.ExpenseInput{
		Date: date, Type: req.Type, Category: category, Amount: req.Amount, Memo: req.Memo,
	}, true
}

func parseID(c *gin.Context) (uint64, bool) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		badRequest(c, "id must be a positive integer")
		return 0, false
	}
	return id, true
}

// parseMonthQuery requires ?month=YYYY-MM. Making it required avoids guessing
// "this month" in UTC vs JST on the server.
func parseMonthQuery(c *gin.Context) (month string, from, to time.Time, ok bool) {
	month = c.Query("month")
	from, to, err := report.ParseMonth(month)
	if err != nil {
		badRequest(c, "query parameter month=YYYY-MM is required")
		return "", time.Time{}, time.Time{}, false
	}
	return month, from, to, true
}

func (h *handler) createExpense(c *gin.Context) {
	in, ok := bindExpense(c)
	if !ok {
		return
	}
	e, err := h.store.CreateExpense(c.Request.Context(), currentUserID(c), in)
	if err != nil {
		h.internalError(c, err)
		return
	}
	c.JSON(http.StatusCreated, toExpenseResponse(e))
}

func (h *handler) listExpenses(c *gin.Context) {
	_, from, to, ok := parseMonthQuery(c)
	if !ok {
		return
	}
	list, err := h.store.ListExpenses(c.Request.Context(), currentUserID(c), from, to)
	if err != nil {
		h.internalError(c, err)
		return
	}
	out := make([]expenseResponse, 0, len(list))
	for _, e := range list {
		out = append(out, toExpenseResponse(e))
	}
	c.JSON(http.StatusOK, gin.H{"expenses": out})
}

// getExpense, updateExpense and deleteExpense return 404 for another user's
// expense (not 403), so IDs belonging to others are indistinguishable from
// IDs that do not exist.
func (h *handler) getExpense(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	e, err := h.store.GetExpense(c.Request.Context(), currentUserID(c), id)
	h.respondExpense(c, http.StatusOK, e, err)
}

func (h *handler) updateExpense(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	in, ok := bindExpense(c)
	if !ok {
		return
	}
	e, err := h.store.UpdateExpense(c.Request.Context(), currentUserID(c), id, in)
	h.respondExpense(c, http.StatusOK, e, err)
}

func (h *handler) deleteExpense(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	err := h.store.DeleteExpense(c.Request.Context(), currentUserID(c), id)
	switch {
	case errors.Is(err, store.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "expense not found"})
	case err != nil:
		h.internalError(c, err)
	default:
		c.Status(http.StatusNoContent)
	}
}

func (h *handler) respondExpense(c *gin.Context, status int, e store.Expense, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "expense not found"})
	case err != nil:
		h.internalError(c, err)
	default:
		c.JSON(status, toExpenseResponse(e))
	}
}
