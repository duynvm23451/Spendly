# Spendly

> **日本語の概要**
> Spendly は、収支の記録とカテゴリ別の月予算管理ができるシンプルな家計簿アプリです。
> バックエンドは Go (Gin) + MySQL、フロントエンドは React + TypeScript です。
> AWS の ECS Fargate・RDS・CloudFront 上で動かし、CloudFormation と GitHub Actions (OIDC) で構築・デプロイします。
> アプリはあえて小さく保ち、本番を想定したインフラと CI/CD の設計を重視しています。設計判断は [docs/decisions.md](docs/decisions.md) にまとめています。

Spendly is a small expense tracker with monthly budgets per category. The app is intentionally simple. The focus is on infrastructure and CI/CD that work the way a production system would, with every design decision written down and explained.

## Features

- Register and log in (JWT; bcrypt-hashed passwords).
- Record income and expenses. Amounts are **integer yen**, never floats.
- Set a monthly budget per category.
- Get a monthly report: spent vs budget per category, with a **WARNING** at 80% and **OVER_BUDGET** at 100%.
- Each user can see only their own data. Requests for another user's records return 404.

## Architecture (target on AWS)

```mermaid
flowchart LR
    user([Browser])

    subgraph aws[AWS ap-northeast-1]
        cf[CloudFront<br/>HTTPS]
        s3[(S3 bucket<br/>private, OAC)]
        alb[Application<br/>Load Balancer]

        subgraph vpc[VPC: 2 AZs]
            subgraph pub[Public subnets]
                ecs1[ECS Fargate task<br/>Go API]
                ecs2[ECS Fargate task<br/>Go API]
            end
            subgraph priv[Private subnets]
                rds[(RDS MySQL 8.4)]
            end
        end

        sm[Secrets Manager<br/>DB password, JWT secret]
        ecr[ECR]
        cw[CloudWatch Logs<br/>+ alarm]
    end

    gha[GitHub Actions] -- OIDC: no access keys --> aws

    user --> cf
    cf -- "/*" --> s3
    cf -- "/api/*" --> alb
    alb --> ecs1 & ecs2
    ecs1 & ecs2 --> rds
    sm -. injected at start .-> ecs1 & ecs2
    ecr -. image .-> ecs1 & ecs2
    ecs1 & ecs2 -. logs .-> cw
```

How the pieces fit:
- **One origin.** The browser only talks to CloudFront. CloudFront serves the SPA from S3 and routes `/api/*` to the ALB, so no CORS setup is needed.
- **No NAT Gateway, to save cost.** ECS tasks run in public subnets, but their security group only accepts traffic from the ALB. RDS sits in private subnets and accepts connections only from the ECS tasks.

The reasoning behind each choice is in [docs/decisions.md](docs/decisions.md).

## Repository layout

```
backend/              Go API (Gin), migrations, Dockerfile
  cmd/api             HTTP server with graceful shutdown
  cmd/migrate         applies goose migrations, then exits
  cmd/seed            inserts demo data (idempotent)
  internal/api        routes, handlers, middleware
  internal/store      data access with GORM (schema owned by goose migrations)
  internal/report     budget rules: pure functions, unit-tested
  internal/auth       bcrypt + JWT
  migrations          SQL migrations embedded in the binary
web/                  React + Vite + TypeScript + Tailwind SPA
infra/                CloudFormation templates (coming in Phase 2–3)
docs/                 decisions.md (ADRs), explain.md (index EXPLAIN)
docker-compose.yml    full local stack
```

## Run locally

**Requirements:** Docker, Node.js 22+. Go 1.27+ is needed only to run the unit tests.

```bash
# 1. Backend: MySQL -> migrate -> seed -> API on :8080
docker compose up -d --build

# 2. Frontend dev server on :5173 (proxies /api to :8080)
cd web
npm install
npm run dev
```

Open http://localhost:5173 and log in with the demo account:

| Email | Password |
|---|---|
| `demo@spendly.local` | `demo-password-123` |

The seed data shows every report state for the current month.

Useful commands:

```bash
cd backend && go test ./...          # unit tests (no DB needed)
# store against the compose MySQL (run from backend/, compose up first):
DB_HOST=localhost DB_PORT=3307 DB_USER=spendly DB_PASSWORD=spendly-local DB_NAME=spendly go test -tags integration ./internal/store/
cd web && npm run build              # type-check + production build
docker compose logs -f api           # JSON request logs
docker compose down -v               # stop and wipe local data
```

MySQL is exposed on host port **3307**, to avoid clashing with a local MySQL. Credentials are in `docker-compose.yml` and are for local use only.

## API

All routes except `/healthz` are under `/api`. Routes marked 🔒 need `Authorization: Bearer <token>`.

| Method | Path | Description |
|---|---|---|
| GET | `/healthz` | ALB health check (pings the DB) |
| POST | `/api/auth/register` | `{email, password}` → user |
| POST | `/api/auth/login` | `{email, password}` → `{token}` |
| GET | `/api/me` 🔒 | Current user |
| GET | `/api/expenses?month=YYYY-MM` 🔒 | List entries for a month |
| POST | `/api/expenses` 🔒 | `{date, type, category, amount, memo}` |
| GET / PUT / DELETE | `/api/expenses/:id` 🔒 | Read / replace / delete one entry |
| GET | `/api/budgets` 🔒 | List budgets |
| PUT / DELETE | `/api/budgets/:category` 🔒 | Upsert `{amount}` / remove |
| GET | `/api/reports/monthly?month=YYYY-MM` 🔒 | Spent vs budget per category |

Example:

```bash
TOKEN=$(curl -s -X POST localhost:8080/api/auth/login \
  -d '{"email":"demo@spendly.local","password":"demo-password-123"}' | jq -r .token)
curl -s "localhost:8080/api/reports/monthly?month=$(date +%Y-%m)" -H "Authorization: Bearer $TOKEN" | jq
```

## Deploy to AWS

*Added in Phase 4.*

## Destroy

*Added in Phase 4.*

## Documentation

- [docs/decisions.md](docs/decisions.md): every design decision, with the alternatives that were rejected.
- [docs/explain.md](docs/explain.md): `EXPLAIN` before and after adding the monthly-report index. Rows read dropped from 100k to 3k, and query time from ~164 ms to ~2.6 ms.
