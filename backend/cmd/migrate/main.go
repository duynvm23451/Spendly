// Command migrate applies pending goose migrations and exits.
// It runs as a separate step before the API starts: docker compose locally,
// a one-off ECS task on AWS (RDS is private, so CI cannot reach it directly).
package main

import (
	"context"
	"log/slog"
	"os"

	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/lock"

	"spendly/internal/config"
	"spendly/internal/database"
	"spendly/migrations"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(logger); err != nil {
		logger.Error("migration failed", "error", err)
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	ctx := context.Background()
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	db, err := database.Open(ctx, cfg)
	if err != nil {
		return err
	}
	defer db.Close()

	// Table-based lock: if two migrate tasks start at once (e.g. two
	// pipelines), the second waits instead of applying the same migration.
	locker, err := lock.NewMySQLTableLocker()
	if err != nil {
		return err
	}
	provider, err := goose.NewProvider(goose.DialectMySQL, db, migrations.FS, goose.WithLocker(locker))
	if err != nil {
		return err
	}

	results, err := provider.Up(ctx)
	if err != nil {
		return err
	}
	for _, r := range results {
		logger.Info("applied migration", "version", r.Source.Version, "file", r.Source.Path, "duration_ms", r.Duration.Milliseconds())
	}
	version, err := provider.GetDBVersion(ctx)
	if err != nil {
		return err
	}
	logger.Info("database up to date", "version", version, "applied_now", len(results))
	return nil
}
