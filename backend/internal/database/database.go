// Package database opens the MySQL connection pool.
package database

import (
	"context"
	"database/sql"
	"fmt"
	"net"
	"time"

	"github.com/go-sql-driver/mysql"

	"spendly/internal/config"
)

// Open builds the driver config in code instead of formatting a DSN string,
// so a password containing '@' or '/' cannot break parsing.
func Open(ctx context.Context, c config.Config) (*sql.DB, error) {
	mc := mysql.NewConfig()
	mc.User = c.DBUser
	mc.Passwd = c.DBPassword
	mc.Net = "tcp"
	mc.Addr = net.JoinHostPort(c.DBHost, c.DBPort)
	mc.DBName = c.DBName
	mc.ParseTime = true // DATE/DATETIME -> time.Time
	mc.Loc = time.UTC
	// Session time zone = UTC, so CURRENT_TIMESTAMP matches what Go writes.
	mc.Params = map[string]string{"time_zone": "'+00:00'"}
	// RowsAffected = rows matched, not rows changed. Otherwise an UPDATE that
	// sets the same values returns 0 and we would wrongly answer 404.
	mc.ClientFoundRows = true
	if err := mc.Apply(mysql.Charset("utf8mb4", "utf8mb4_0900_ai_ci")); err != nil {
		return nil, err
	}

	connector, err := mysql.NewConnector(mc)
	if err != nil {
		return nil, err
	}
	db := sql.OpenDB(connector)
	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(10)
	db.SetConnMaxLifetime(5 * time.Minute) // recycle before RDS/NAT idle timeouts

	// Fail fast: if the DB is unreachable at boot, exit and let ECS restart us.
	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := db.PingContext(pingCtx); err != nil {
		db.Close()
		return nil, fmt.Errorf("ping database: %w", err)
	}
	return db, nil
}
