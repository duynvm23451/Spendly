# Spendly

> **日本語の概要**
> Spendly は、収支の記録とカテゴリ別の月予算管理ができるシンプルな家計簿アプリです。
> バックエンドは Go (Gin) + MySQL、フロントエンドは React + TypeScript です。
> AWS の ECS Fargate・ALB・RDS・S3 上で動かし、CloudFormation と GitHub Actions (OIDC) で構築・デプロイします。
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
        s3[(S3 static website<br/>SPA: HTML, JS, CSS)]

        subgraph vpc[VPC: 2 AZs]
            subgraph pub[Public subnets]
                alb[Application Load Balancer<br/>HTTP :80]
                ecs1[ECS Fargate task<br/>Go API, ARM64]
                ecs2[ECS Fargate task<br/>Go API, ARM64]
            end
            subgraph priv[Private subnets]
                rds[(RDS MySQL 8.4)]
            end
        end

        sm[Secrets Manager<br/>DB password, JWT secret]
        ecr[ECR]
        cw[CloudWatch Logs]
    end

    gha[GitHub Actions] -- OIDC: no access keys --> aws

    user -- "page load" --> s3
    user -- "/api/* (CORS)" --> alb
    alb --> ecs1 & ecs2
    ecs1 & ecs2 --> rds
    sm -. injected at start .-> ecs1 & ecs2
    ecr -. image .-> ecs1 & ecs2
    ecs1 & ecs2 -. logs .-> cw
```

How the pieces fit:
- **Two origins.** The SPA is an S3 static website. It calls the API through the ALB, and the API allows exactly that website origin with CORS.
- **HTTP only.** There is no domain, so no TLS certificate. All data is demo data (see ADR-029 for the production plan).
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
infra/                CloudFormation templates and deploy scripts
  base.yaml           VPC, security groups, RDS, secrets, ECR, budget (rarely changes)
  app.yaml            ALB, ECS service, S3 website bucket (changes every release)
  cicd.yaml           GitHub OIDC provider + least-privilege deploy role (created once)
  stack.sh            plan / up / status / down for any of the three stacks
  release.sh          build + push the image, run migrate / seed, upload the SPA
.github/workflows/    backend-ci, web-ci (reusable), deploy (CI then release on push to main)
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

**Requirements:** AWS CLI 2.32+ signed in (`aws login`), Docker running, Git Bash (on Windows), Node.js 22+. Region: `ap-northeast-1`.

### Once: CI/CD access

```bash
./infra/stack.sh cicd up     # GitHub OIDC provider + deploy role (IAM only, free, kept forever)
```

Then in GitHub → **Settings**:
1. **Environments** → **New environment** `production` → *Deployment branches*: **Selected branches** → `main`.
2. **Secrets and variables** → **Actions** → **Variables** → `AWS_DEPLOY_ROLE_ARN` = the `DeployRoleArn` output.

### Each session: create the stacks and the first release

From the repo root:

```bash
ALERT_EMAIL=you@example.com ./infra/stack.sh base up   # ~15 min: VPC, RDS, secrets, ECR, budget
./infra/release.sh image                               # build linux/arm64, push to ECR as :<git sha>
./infra/stack.sh app plan                              # preview
./infra/stack.sh app up                                # ~5 min: ALB, ECS service, S3 website
./infra/release.sh migrate                             # one-off ECS task: /app/migrate
./infra/release.sh seed                                # one-off ECS task: /app/seed (demo user)
./infra/release.sh web                                 # build the SPA with the ALB URL, upload to S3
./infra/stack.sh app status                            # AppUrl = http://spendly-web-<account>.s3-website-ap-northeast-1.amazonaws.com
```

Commit first: `release.sh image` refuses uncommitted changes in `backend/`, because the tag is the commit SHA.

### Every later release: push to `main`

[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) runs backend CI and web CI, then `release.sh image` → `release.sh migrate` → `stack.sh app up` (rolling deploy) → `release.sh web`. If the stacks are down, it skips the release. The same four commands work by hand.

`DESIRED_COUNT=2 ./infra/stack.sh app up` runs one task per AZ for a demo. `DESIRED_COUNT=0` stops the API but keeps everything else.

From PowerShell, run the scripts through Git Bash: `& "C:\Program Files\Git\bin\bash.exe" ./infra/stack.sh app up`. A plain `bash` may start WSL instead, which does not share the Windows AWS sign-in.

## Destroy

The app stack imports values from the base stack, so delete it first. Keep the `cicd` stack.

```bash
./infra/stack.sh app down    # empties the S3 bucket, then deletes ALB, ECS, bucket; ~3-5 min
./infra/stack.sh base down   # deletes RDS (no final snapshot) and everything else
```

After both, nothing from this project is billed: the ECR images are deleted with the base stack.

## Documentation

- [docs/decisions.md](docs/decisions.md): every design decision, with the alternatives that were rejected.
- [docs/explain.md](docs/explain.md): `EXPLAIN` before and after adding the monthly-report index. Rows read dropped from 100k to 3k, and query time from ~164 ms to ~2.6 ms.
