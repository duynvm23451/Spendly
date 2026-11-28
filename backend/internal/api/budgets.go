package api

import (
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"spendly/internal/store"
)

type budgetRequest struct {
	Amount int64 `json:"amount" binding:"required,gt=0,lte=1000000000000"`
}

type budgetResponse struct {
	Category string `json:"category"`
	Amount   int64  `json:"amount"`
}

func parseCategory(c *gin.Context) (string, bool) {
	cat := strings.TrimSpace(c.Param("category"))
	if cat == "" || utf8.RuneCountInString(cat) > 50 {
		badRequest(c, "category must be 1 to 50 characters")
		return "", false
	}
	return cat, true
}

func (h *handler) listBudgets(c *gin.Context) {
	list, err := h.store.ListBudgets(c.Request.Context(), currentUserID(c))
	if err != nil {
		h.internalError(c, err)
		return
	}
	out := make([]budgetResponse, 0, len(list))
	for _, b := range list {
		out = append(out, budgetResponse(b))
	}
	c.JSON(http.StatusOK, gin.H{"budgets": out})
}

// putBudget is idempotent: PUT /budgets/Food {"amount": 40000} sets the
// monthly Food budget whether or not one existed.
func (h *handler) putBudget(c *gin.Context) {
	cat, ok := parseCategory(c)
	if !ok {
		return
	}
	var req budgetRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		badRequest(c, "amount must be an integer yen > 0")
		return
	}
	b := store.Budget{Category: cat, Amount: req.Amount}
	if err := h.store.UpsertBudget(c.Request.Context(), currentUserID(c), b); err != nil {
		h.internalError(c, err)
		return
	}
	c.JSON(http.StatusOK, budgetResponse(b))
}

func (h *handler) deleteBudget(c *gin.Context) {
	cat, ok := parseCategory(c)
	if !ok {
		return
	}
	err := h.store.DeleteBudget(c.Request.Context(), currentUserID(c), cat)
	switch {
	case errors.Is(err, store.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "budget not found"})
	case err != nil:
		h.internalError(c, err)
	default:
		c.Status(http.StatusNoContent)
	}
}
