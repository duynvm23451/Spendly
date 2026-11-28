package store

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
)

// User maps to the users table (GORM pluralises the struct name).
type User struct {
	ID           uint64 `gorm:"primaryKey"`
	Email        string
	PasswordHash string
	CreatedAt    time.Time
}

func (s *Store) CreateUser(ctx context.Context, email, passwordHash string) (User, error) {
	u := User{Email: email, PasswordHash: passwordHash}
	err := s.db.WithContext(ctx).Create(&u).Error
	if errors.Is(err, gorm.ErrDuplicatedKey) { // UNIQUE (email)
		return User{}, ErrEmailTaken
	}
	return u, err
}

func (s *Store) GetUserByEmail(ctx context.Context, email string) (User, error) {
	var u User
	// Take = LIMIT 1 without the ORDER BY that First would add.
	err := s.db.WithContext(ctx).Where("email = ?", email).Take(&u).Error
	return u, notFound(err)
}

func (s *Store) GetUserByID(ctx context.Context, id uint64) (User, error) {
	var u User
	err := s.db.WithContext(ctx).Where("id = ?", id).Take(&u).Error
	return u, notFound(err)
}
