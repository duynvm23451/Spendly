// Package config reads all settings from environment variables.
// On ECS, DB_PASSWORD and JWT_SECRET are injected from Secrets Manager
// through the task definition "secrets" field, so the app only sees env vars.
package config

import (
	"errors"
	"fmt"
	"os"
	"time"
)

type Config struct {
	Port       string
	DBHost     string
	DBPort     string
	DBUser     string
	DBPassword string
	DBName     string
	JWTSecret  string
	JWTTTL     time.Duration
	// CORSAllowedOrigin is the one browser origin allowed to call the API from
	// another origin: the S3 website on AWS. Empty locally, where the Vite
	// proxy makes the SPA and the API the same origin, so no CORS is needed.
	CORSAllowedOrigin string
}

// Load reads the environment. It returns every problem at once,
// so a misconfigured task fails with one clear log line.
func Load() (Config, error) {
	c := Config{
		Port:       getenv("PORT", "8080"),
		DBHost:     os.Getenv("DB_HOST"),
		DBPort:     getenv("DB_PORT", "3306"),
		DBUser:     os.Getenv("DB_USER"),
		DBPassword: os.Getenv("DB_PASSWORD"),
		DBName:     os.Getenv("DB_NAME"),
		JWTSecret:  os.Getenv("JWT_SECRET"),

		CORSAllowedOrigin: os.Getenv("CORS_ALLOWED_ORIGIN"),
	}

	var errs []error
	for name, v := range map[string]string{
		"DB_HOST": c.DBHost, "DB_USER": c.DBUser,
		"DB_PASSWORD": c.DBPassword, "DB_NAME": c.DBName,
	} {
		if v == "" {
			errs = append(errs, fmt.Errorf("%s is required", name))
		}
	}

	ttl, err := time.ParseDuration(getenv("JWT_TTL", "24h"))
	if err != nil {
		errs = append(errs, fmt.Errorf("JWT_TTL: %w", err))
	}
	c.JWTTTL = ttl

	return c, errors.Join(errs...)
}

// RequireJWTSecret is checked only by the API; migrate and seed do not need it.
func (c Config) RequireJWTSecret() error {
	if len(c.JWTSecret) < 32 {
		return errors.New("JWT_SECRET must be at least 32 bytes")
	}
	return nil
}

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
