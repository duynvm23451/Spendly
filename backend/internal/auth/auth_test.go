package auth

import (
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const secret = "test-secret-that-is-at-least-32-bytes"

func TestHashAndCheckPassword(t *testing.T) {
	h, err := HashPassword("correct-horse")
	if err != nil {
		t.Fatal(err)
	}
	if !CheckPassword(h, "correct-horse") {
		t.Error("correct password rejected")
	}
	if CheckPassword(h, "wrong-horse") {
		t.Error("wrong password accepted")
	}
}

func TestHashPasswordLength(t *testing.T) {
	for _, pw := range []string{"short", strings.Repeat("a", 73)} {
		if _, err := HashPassword(pw); err != ErrPasswordLength {
			t.Errorf("len %d: got %v, want ErrPasswordLength", len(pw), err)
		}
	}
}

func TestTokenRoundTrip(t *testing.T) {
	tk := NewTokens(secret, time.Hour)
	s, err := tk.Issue(42)
	if err != nil {
		t.Fatal(err)
	}
	id, err := tk.Verify(s)
	if err != nil || id != 42 {
		t.Errorf("Verify = %d, %v; want 42, nil", id, err)
	}
}

func TestTokenRejected(t *testing.T) {
	good := NewTokens(secret, time.Hour)

	expired, _ := NewTokens(secret, -time.Minute).Issue(1)
	otherSecret, _ := NewTokens("another-secret-that-is-32-bytes-long", time.Hour).Issue(1)
	algNone, _ := jwt.NewWithClaims(jwt.SigningMethodNone, jwt.RegisteredClaims{
		Subject:   "1",
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
	}).SignedString(jwt.UnsafeAllowNoneSignatureType)

	for name, tok := range map[string]string{
		"expired": expired, "wrong secret": otherSecret, "alg none": algNone, "garbage": "abc",
	} {
		if _, err := good.Verify(tok); err != ErrInvalidToken {
			t.Errorf("%s: got %v, want ErrInvalidToken", name, err)
		}
	}
}
