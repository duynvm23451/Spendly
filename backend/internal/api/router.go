// Package api is the HTTP layer: routing, validation, JSON in/out.
// Business rules live in internal/report; SQL lives in internal/store.
package api

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"spendly/internal/auth"
	"spendly/internal/store"
)

// Store is the subset of *store.Store the handlers use. It exists so handler
// tests can run against an in-memory fake instead of MySQL.
type Store interface {
	Ping(ctx context.Context) error

	CreateUser(ctx context.Context, email, passwordHash string) (store.User, error)
	GetUserByEmail(ctx context.Context, email string) (store.User, error)
	GetUserByID(ctx context.Context, id uint64) (store.User, error)

	CreateExpense(ctx context.Context, userID uint64, in store.ExpenseInput) (store.Expense, error)
	GetExpense(ctx context.Context, userID, id uint64) (store.Expense, error)
	ListExpenses(ctx context.Context, userID uint64, from, to time.Time) ([]store.Expense, error)
	UpdateExpense(ctx context.Context, userID, id uint64, in store.ExpenseInput) (store.Expense, error)
	DeleteExpense(ctx context.Context, userID, id uint64) error
	MonthlySpending(ctx context.Context, userID uint64, from, to time.Time) (map[string]int64, error)

	ListBudgets(ctx context.Context, userID uint64) ([]store.Budget, error)
	UpsertBudget(ctx context.Context, userID uint64, b store.Budget) error
	DeleteBudget(ctx context.Context, userID uint64, category string) error
	RenameBudget(ctx context.Context, userID uint64, from, to string, amount int64) (int64, error)
}

type handler struct {
	store  Store
	tokens *auth.Tokens
	logger *slog.Logger
}

// corsOrigin is the SPA's origin when it is served from another host (the S3
// website on AWS); "" when the SPA and the API share one origin (local dev).
func NewRouter(s Store, tokens *auth.Tokens, logger *slog.Logger, corsOrigin string) *gin.Engine {
	h := &handler{store: s, tokens: tokens, logger: logger}

	r := gin.New()
	// Only the ALB can reach the tasks (security group), and the ALB has a
	// private VPC address, so trust X-Forwarded-For only from private ranges.
	_ = r.SetTrustedProxies([]string{"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"})
	r.Use(
		requestLogger(logger), // outermost, so it also logs the 500 from a panic
		gin.CustomRecoveryWithWriter(io.Discard, func(c *gin.Context, rec any) {
			logger.ErrorContext(c.Request.Context(), "panic", "error", rec, "path", c.Request.URL.Path)
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
		}),
		cors(corsOrigin), // global, so it also answers preflight OPTIONS for any path
	)
	r.NoRoute(func(c *gin.Context) { c.JSON(http.StatusNotFound, gin.H{"error": "not found"}) })

	// /healthz stays at the root, outside /api: it is for the ALB health
	// check, which calls each task directly, not for the browser.
	r.GET("/healthz", h.healthz)

	// Everything else lives under /api: locally the Vite proxy forwards /api/*
	// to this server, and on AWS the SPA calls <ALB URL>/api/... (ADR-016).
	apiGroup := r.Group("/api")
	apiGroup.POST("/auth/register", h.register)
	apiGroup.POST("/auth/login", h.login)

	authed := apiGroup.Group("/", h.requireAuth)
	authed.GET("/me", h.me)

	authed.POST("/expenses", h.createExpense)
	authed.GET("/expenses", h.listExpenses)
	authed.GET("/expenses/:id", h.getExpense)
	authed.PUT("/expenses/:id", h.updateExpense)
	authed.DELETE("/expenses/:id", h.deleteExpense)

	authed.GET("/budgets", h.listBudgets)
	authed.PUT("/budgets/:category", h.putBudget)
	authed.PATCH("/budgets/:category", h.patchBudget)
	authed.DELETE("/budgets/:category", h.deleteBudget)

	authed.GET("/reports/monthly", h.monthlyReport)
	return r
}

// healthz is the ALB target health check. It checks the DB too, so a task
// that lost its DB connection is taken out of rotation.
func (h *handler) healthz(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
	defer cancel()
	if err := h.store.Ping(ctx); err != nil {
		h.logger.WarnContext(ctx, "health check failed", "error", err)
		c.JSON(http.StatusServiceUnavailable, gin.H{"status": "db unavailable"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok", "message": "spendly backend is healthy"})
}

func (h *handler) internalError(c *gin.Context, err error) {
	h.logger.ErrorContext(c.Request.Context(), "request failed", "error", err, "path", c.Request.URL.Path)
	c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
}

func badRequest(c *gin.Context, msg string) {
	c.JSON(http.StatusBadRequest, gin.H{"error": msg})
}
