package api

import (
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

const userIDKey = "userID"

// requestLogger writes one JSON log line per request via slog.
// Successful health checks are logged at DEBUG: the ALB calls /healthz every
// few seconds per task and would otherwise flood CloudWatch Logs.
func requestLogger(logger *slog.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()

		status := c.Writer.Status()
		level := slog.LevelInfo
		switch {
		case status >= 500:
			level = slog.LevelError
		case c.Request.URL.Path == "/healthz":
			level = slog.LevelDebug
		}

		attrs := []slog.Attr{
			slog.String("method", c.Request.Method),
			slog.String("path", c.Request.URL.Path),
			slog.String("route", c.FullPath()), // "/expenses/:id", good for grouping
			slog.Int("status", status),
			slog.Int64("latency_ms", time.Since(start).Milliseconds()),
			slog.String("client_ip", c.ClientIP()),
		}
		if id, ok := c.Get(userIDKey); ok {
			attrs = append(attrs, slog.Any("user_id", id))
		}
		logger.LogAttrs(c.Request.Context(), level, "request", attrs...)
	}
}

// cors lets the SPA call the API from another origin. On AWS the SPA is an
// S3 website and the API is behind the ALB: two hosts, so the browser asks
// first (preflight OPTIONS) and only exposes responses that carry
// Access-Control-Allow-Origin. Only the one configured origin is allowed.
// An empty allowedOrigin turns CORS off (local dev is same-origin).
func cors(allowedOrigin string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if allowedOrigin == "" {
			c.Next()
			return
		}
		// The answer depends on the Origin header, so caches must key on it.
		c.Writer.Header().Add("Vary", "Origin")
		if c.GetHeader("Origin") != allowedOrigin {
			c.Next() // no CORS headers: the browser blocks the response
			return
		}
		h := c.Writer.Header()
		h.Set("Access-Control-Allow-Origin", allowedOrigin)
		if c.Request.Method == http.MethodOptions {
			// Preflight: answer here; no handler is registered for OPTIONS.
			h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE")
			h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			h.Set("Access-Control-Max-Age", "600") // browser caches the preflight for 10 min
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

// requireAuth checks "Authorization: Bearer <jwt>" and stores the user ID.
func (h *handler) requireAuth(c *gin.Context) {
	token, ok := strings.CutPrefix(c.GetHeader("Authorization"), "Bearer ")
	if !ok || token == "" {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "missing bearer token"})
		return
	}
	userID, err := h.tokens.Verify(token)
	if err != nil {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "invalid or expired token"})
		return
	}
	c.Set(userIDKey, userID)
	c.Next()
}

func currentUserID(c *gin.Context) uint64 {
	return c.MustGet(userIDKey).(uint64)
}
