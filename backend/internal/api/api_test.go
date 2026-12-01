package api

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"spendly/internal/auth"
)

func init() { gin.SetMode(gin.TestMode) }

// testOrigin plays the S3 website origin in the CORS tests.
const testOrigin = "http://web.example"

type testServer struct {
	t     *testing.T
	store *fakeStore
	h     http.Handler
}

func newTestServer(t *testing.T) *testServer {
	fs := newFakeStore()
	logger := slog.New(slog.NewJSONHandler(io.Discard, nil))
	tokens := auth.NewTokens("test-secret-that-is-at-least-32-bytes", time.Hour)
	return &testServer{t: t, store: fs, h: NewRouter(fs, tokens, logger, testOrigin)}
}

// do sends a request and decodes the JSON response into a map.
func (s *testServer) do(method, path, token, body string) (int, map[string]any) {
	s.t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	s.h.ServeHTTP(rec, req)

	var out map[string]any
	if rec.Body.Len() > 0 {
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			s.t.Fatalf("%s %s: invalid JSON %q", method, path, rec.Body.String())
		}
	}
	return rec.Code, out
}

// signup registers a user and returns a login token.
func (s *testServer) signup(email string) string {
	s.t.Helper()
	body := `{"email":"` + email + `","password":"password-123"}`
	if code, _ := s.do("POST", "/api/auth/register", "", body); code != http.StatusCreated {
		s.t.Fatalf("register %s: got %d", email, code)
	}
	code, res := s.do("POST", "/api/auth/login", "", body)
	if code != http.StatusOK {
		s.t.Fatalf("login %s: got %d", email, code)
	}
	return res["token"].(string)
}

func TestHealthz(t *testing.T) {
	s := newTestServer(t)
	if code, _ := s.do("GET", "/healthz", "", ""); code != http.StatusOK {
		t.Errorf("healthy: got %d, want 200", code)
	}
	s.store.pingErr = errors.New("connection refused")
	if code, _ := s.do("GET", "/healthz", "", ""); code != http.StatusServiceUnavailable {
		t.Errorf("db down: got %d, want 503", code)
	}
}

func TestRegister(t *testing.T) {
	s := newTestServer(t)

	code, res := s.do("POST", "/api/auth/register", "", `{"email":"Alice@Example.com","password":"password-123"}`)
	if code != http.StatusCreated {
		t.Fatalf("got %d, want 201", code)
	}
	if res["email"] != "alice@example.com" {
		t.Errorf("email should be normalized, got %v", res["email"])
	}
	if _, leaked := res["password_hash"]; leaked {
		t.Error("response must not contain the password hash")
	}

	tests := []struct {
		name, body string
		want       int
	}{
		{"duplicate (case-insensitive)", `{"email":"ALICE@example.com","password":"password-123"}`, http.StatusConflict},
		{"short password", `{"email":"bob@example.com","password":"short"}`, http.StatusBadRequest},
		{"bad email", `{"email":"not-an-email","password":"password-123"}`, http.StatusBadRequest},
		{"missing fields", `{}`, http.StatusBadRequest},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if code, _ := s.do("POST", "/api/auth/register", "", tt.body); code != tt.want {
				t.Errorf("got %d, want %d", code, tt.want)
			}
		})
	}
}

func TestLogin(t *testing.T) {
	s := newTestServer(t)
	s.signup("alice@example.com")

	_, wrongPw := s.do("POST", "/api/auth/login", "", `{"email":"alice@example.com","password":"wrong-password"}`)
	code, noUser := s.do("POST", "/api/auth/login", "", `{"email":"nobody@example.com","password":"password-123"}`)
	if code != http.StatusUnauthorized {
		t.Errorf("unknown user: got %d, want 401", code)
	}
	if wrongPw["error"] != noUser["error"] {
		t.Errorf("wrong password and unknown user must look the same: %v vs %v", wrongPw, noUser)
	}
}

func TestProtectedRoutesNeedToken(t *testing.T) {
	s := newTestServer(t)
	for _, token := range []string{"", "not-a-jwt"} {
		if code, _ := s.do("GET", "/api/expenses?month=2026-11", token, ""); code != http.StatusUnauthorized {
			t.Errorf("token %q: got %d, want 401", token, code)
		}
	}
	token := s.signup("alice@example.com")
	code, me := s.do("GET", "/api/me", token, "")
	if code != http.StatusOK || me["email"] != "alice@example.com" {
		t.Errorf("/me = %d %v", code, me)
	}
}

func TestExpenseCRUD(t *testing.T) {
	s := newTestServer(t)
	token := s.signup("alice@example.com")

	code, created := s.do("POST", "/api/expenses", token,
		`{"date":"2026-11-03","type":"EXPENSE","category":"Food","amount":1200,"memo":"ramen"}`)
	if code != http.StatusCreated {
		t.Fatalf("create: got %d %v", code, created)
	}
	id := "/api/expenses/" + jsonID(created)

	if code, got := s.do("GET", id, token, ""); code != http.StatusOK || got["memo"] != "ramen" || got["date"] != "2026-11-03" {
		t.Errorf("get: %d %v", code, got)
	}

	code, updated := s.do("PUT", id, token,
		`{"date":"2026-11-03","type":"EXPENSE","category":"Food","amount":1500,"memo":"ramen + gyoza"}`)
	if code != http.StatusOK || updated["amount"] != float64(1500) {
		t.Errorf("update: %d %v", code, updated)
	}

	code, list := s.do("GET", "/api/expenses?month=2026-11", token, "")
	if code != http.StatusOK || len(list["expenses"].([]any)) != 1 {
		t.Errorf("list: %d %v", code, list)
	}
	if _, other := s.do("GET", "/api/expenses?month=2026-10", token, ""); len(other["expenses"].([]any)) != 0 {
		t.Errorf("other month should be empty: %v", other)
	}

	if code, _ := s.do("DELETE", id, token, ""); code != http.StatusNoContent {
		t.Errorf("delete: got %d", code)
	}
	if code, _ := s.do("GET", id, token, ""); code != http.StatusNotFound {
		t.Errorf("after delete: got %d, want 404", code)
	}
}

func TestExpenseValidation(t *testing.T) {
	s := newTestServer(t)
	token := s.signup("alice@example.com")

	tests := map[string]string{
		"float amount":    `{"date":"2026-11-03","type":"EXPENSE","category":"Food","amount":1200.5}`,
		"zero amount":     `{"date":"2026-11-03","type":"EXPENSE","category":"Food","amount":0}`,
		"negative amount": `{"date":"2026-11-03","type":"EXPENSE","category":"Food","amount":-5}`,
		"bad type":        `{"date":"2026-11-03","type":"TRANSFER","category":"Food","amount":100}`,
		"bad date":        `{"date":"2026-02-30","type":"EXPENSE","category":"Food","amount":100}`,
		"blank category":  `{"date":"2026-11-03","type":"EXPENSE","category":"   ","amount":100}`,
		"long category":   `{"date":"2026-11-03","type":"EXPENSE","category":"` + strings.Repeat("あ", 51) + `","amount":100}`,
	}
	for name, body := range tests {
		t.Run(name, func(t *testing.T) {
			if code, _ := s.do("POST", "/api/expenses", token, body); code != http.StatusBadRequest {
				t.Errorf("got %d, want 400", code)
			}
		})
	}

	if code, _ := s.do("GET", "/api/expenses", token, ""); code != http.StatusBadRequest {
		t.Errorf("list without month: got %d, want 400", code)
	}
}

// Another user's expense must look exactly like a missing one (IDOR check).
func TestCannotAccessOtherUsersExpense(t *testing.T) {
	s := newTestServer(t)
	alice := s.signup("alice@example.com")
	bob := s.signup("bob@example.com")

	_, created := s.do("POST", "/api/expenses", alice,
		`{"date":"2026-11-03","type":"EXPENSE","category":"Food","amount":1200}`)
	id := "/api/expenses/" + jsonID(created)

	body := `{"date":"2026-11-03","type":"EXPENSE","category":"Food","amount":1}`
	for _, m := range []string{"GET", "PUT", "DELETE"} {
		if code, _ := s.do(m, id, bob, body); code != http.StatusNotFound {
			t.Errorf("bob %s alice's expense: got %d, want 404", m, code)
		}
	}
	if code, got := s.do("GET", id, alice, ""); code != http.StatusOK || got["amount"] != float64(1200) {
		t.Errorf("alice's expense was changed: %d %v", code, got)
	}
}

func TestMonthlyReport(t *testing.T) {
	s := newTestServer(t)
	token := s.signup("alice@example.com")

	s.do("PUT", "/api/budgets/Food", token, `{"amount":10000}`)
	s.do("PUT", "/api/budgets/Transport", token, `{"amount":5000}`)
	for _, body := range []string{
		`{"date":"2026-11-01","type":"EXPENSE","category":"Food","amount":8500}`,
		`{"date":"2026-11-20","type":"EXPENSE","category":"Transport","amount":6000}`,
		`{"date":"2026-11-25","type":"INCOME","category":"Salary","amount":300000}`, // not spending
		`{"date":"2026-10-31","type":"EXPENSE","category":"Food","amount":9999}`,    // other month
	} {
		if code, _ := s.do("POST", "/api/expenses", token, body); code != http.StatusCreated {
			t.Fatalf("seed %s: got %d", body, code)
		}
	}

	code, r := s.do("GET", "/api/reports/monthly?month=2026-11", token, "")
	if code != http.StatusOK {
		t.Fatalf("got %d %v", code, r)
	}
	if r["total_spent"] != float64(14500) {
		t.Errorf("total_spent = %v, want 14500", r["total_spent"])
	}
	lines := r["categories"].([]any)
	if len(lines) != 2 {
		t.Fatalf("want 2 categories (Food, Transport), got %v", lines)
	}
	food, transport := lines[0].(map[string]any), lines[1].(map[string]any)
	if food["status"] != "WARNING" || food["usage_percent"] != float64(85) {
		t.Errorf("Food = %v", food)
	}
	if transport["status"] != "OVER_BUDGET" {
		t.Errorf("Transport = %v", transport)
	}

	if code, _ := s.do("GET", "/api/reports/monthly?month=2026-13", token, ""); code != http.StatusBadRequest {
		t.Errorf("bad month: got %d, want 400", code)
	}
}

func jsonID(m map[string]any) string {
	b, _ := json.Marshal(m["id"])
	return string(b)
}

func TestRenameBudget(t *testing.T) {
	s := newTestServer(t)
	token := s.signup("alice@example.com")
	s.do("PUT", "/api/budgets/Food", token, `{"amount":40000}`)
	s.do("PUT", "/api/budgets/Rent", token, `{"amount":85000}`)
	s.do("POST", "/api/expenses", token, `{"date":"2026-11-03","type":"EXPENSE","category":"Food","amount":1200}`)
	s.do("POST", "/api/expenses", token, `{"date":"2026-10-03","type":"EXPENSE","category":"Food","amount":800}`)
	s.do("POST", "/api/expenses", token, `{"date":"2026-11-25","type":"INCOME","category":"Food","amount":5000}`)

	code, res := s.do("PATCH", "/api/budgets/Food", token, `{"category":"Ăn uống","amount":45000}`)
	if code != http.StatusOK || res["category"] != "Ăn uống" || res["moved_expenses"] != float64(2) {
		t.Fatalf("rename: %d %v (want 200, 2 expenses moved across months, income untouched)", code, res)
	}

	_, list := s.do("GET", "/api/budgets", token, "")
	names := []string{}
	for _, b := range list["budgets"].([]any) {
		names = append(names, b.(map[string]any)["category"].(string))
	}
	if strings.Join(names, ",") != "Rent,Ăn uống" {
		t.Errorf("budgets after rename = %v", names)
	}
	_, r := s.do("GET", "/api/reports/monthly?month=2026-11", token, "")
	line := r["categories"].([]any)[1].(map[string]any)
	if line["category"] != "Ăn uống" || line["spent"] != float64(1200) || line["budget"] != float64(45000) {
		t.Errorf("report still matches expenses to the renamed budget: %v", line)
	}

	tests := []struct {
		name, path, body string
		want             int
	}{
		{"onto an existing budget", "/api/budgets/Rent", `{"category":"Ăn uống","amount":1}`, http.StatusConflict},
		{"unknown budget", "/api/budgets/Nope", `{"category":"X","amount":1}`, http.StatusNotFound},
		{"blank name", "/api/budgets/Rent", `{"category":"  ","amount":1}`, http.StatusBadRequest},
		{"missing amount", "/api/budgets/Rent", `{"category":"Housing"}`, http.StatusBadRequest},
		{"amount only (same name)", "/api/budgets/Rent", `{"category":"Rent","amount":90000}`, http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if code, res := s.do("PATCH", tt.path, token, tt.body); code != tt.want {
				t.Errorf("got %d %v, want %d", code, res, tt.want)
			}
		})
	}
}

func TestCORS(t *testing.T) {
	s := newTestServer(t)
	send := func(method, origin string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "/api/expenses", nil)
		req.Header.Set("Origin", origin)
		if method == http.MethodOptions {
			req.Header.Set("Access-Control-Request-Method", "POST")
			req.Header.Set("Access-Control-Request-Headers", "authorization,content-type")
		}
		rec := httptest.NewRecorder()
		s.h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("preflight from the SPA origin", func(t *testing.T) {
		rec := send(http.MethodOptions, testOrigin)
		if rec.Code != http.StatusNoContent {
			t.Fatalf("status = %d, want 204", rec.Code)
		}
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != testOrigin {
			t.Errorf("Allow-Origin = %q", got)
		}
		if got := rec.Header().Get("Access-Control-Allow-Headers"); !strings.Contains(got, "Authorization") {
			t.Errorf("Allow-Headers = %q, must include Authorization", got)
		}
	})

	t.Run("real request from the SPA origin", func(t *testing.T) {
		rec := send(http.MethodGet, testOrigin)
		if rec.Code != http.StatusUnauthorized { // the route still runs; no token here
			t.Fatalf("status = %d, want 401", rec.Code)
		}
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != testOrigin {
			t.Errorf("Allow-Origin = %q, the browser could not read the 401", got)
		}
	})

	t.Run("other origins get no CORS headers", func(t *testing.T) {
		for _, method := range []string{http.MethodOptions, http.MethodGet} {
			rec := send(method, "http://evil.example")
			if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
				t.Errorf("%s: Allow-Origin = %q, want none", method, got)
			}
		}
	})
}
