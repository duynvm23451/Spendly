// Package auth handles password hashing and JWT access tokens.
package auth

import (
	"errors"

	"golang.org/x/crypto/bcrypt"
)

const (
	MinPasswordBytes = 8
	// bcrypt only uses the first 72 bytes. Older versions silently truncated;
	// we reject longer passwords so users are never surprised.
	MaxPasswordBytes = 72
)

var ErrPasswordLength = errors.New("password must be 8 to 72 bytes")

// dummyHash is compared against when the email does not exist, so a failed
// login takes the same time whether or not the account exists.
var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("dummy-password-for-timing"), bcrypt.DefaultCost)

func HashPassword(pw string) (string, error) {
	if len(pw) < MinPasswordBytes || len(pw) > MaxPasswordBytes {
		return "", ErrPasswordLength
	}
	h, err := bcrypt.GenerateFromPassword([]byte(pw), bcrypt.DefaultCost)
	return string(h), err
}

func CheckPassword(hash, pw string) bool {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(pw)) == nil
}

// CheckDummyPassword burns the same CPU time as a real check.
func CheckDummyPassword(pw string) {
	_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(pw))
}
