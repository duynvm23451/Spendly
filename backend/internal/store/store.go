// Package store is the only place that talks to the database, through GORM.
// Every query on user data filters by user_id, so one user can never read
// another user's rows.
//
// The schema is owned by the goose migrations (migrations/*.sql), not by GORM:
// AutoMigrate is never called, so indexes and CHECK constraints stay exactly as
// designed and reviewed.
package store

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

var (
	ErrNotFound   = errors.New("not found")
	ErrEmailTaken = errors.New("email already registered")
)

type Store struct {
	db *gorm.DB
}

// New wraps the existing *sql.DB (opened by internal/database with UTC,
// utf8mb4, ClientFoundRows and pool limits) in GORM. GORM reuses that
// connection pool instead of opening its own.
func New(sqlDB *sql.DB) (*Store, error) {
	db, err := gorm.Open(mysql.New(mysql.Config{
		Conn:                      sqlDB,
		SkipInitializeWithVersion: true, // don't query the server version at startup
	}), &gorm.Config{
		// GORM's own logger prints plain text; the app logs JSON via slog.
		Logger: logger.Default.LogMode(logger.Silent),
		// Turns MySQL 1062 (duplicate key) into gorm.ErrDuplicatedKey.
		TranslateError: true,
		// created_at / updated_at written by GORM are UTC, like the DB session.
		NowFunc: func() time.Time { return time.Now().UTC().Truncate(time.Second) },
		// Tables and their columns already exist (goose); don't let GORM touch FKs.
		DisableForeignKeyConstraintWhenMigrating: true,
	})
	if err != nil {
		return nil, err
	}
	return &Store{db: db}, nil
}

func (s *Store) Ping(ctx context.Context) error {
	sqlDB, err := s.db.DB()
	if err != nil {
		return err
	}
	return sqlDB.PingContext(ctx)
}

// notFound maps GORM's "no row" error to the store's own sentinel, so callers
// (the HTTP handlers) never depend on GORM.
func notFound(err error) error {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrNotFound
	}
	return err
}
