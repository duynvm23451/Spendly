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

## Architecture on AWS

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

**Requirements:** Docker Desktop (running), Node.js 22+. Go 1.27+ only for tests or running the API without Docker.

### Start

```bash
# 1. Backend: MySQL 8.4 -> migrate -> seed -> API on :8080
docker compose up -d --build

# 2. Frontend dev server on :5173 (proxies /api to :8080, so no CORS locally)
cd web
npm install
npm run dev
```

Open http://localhost:5173 and log in with the demo account (pre-filled on the login page):

| Email | Password |
|---|---|
| `demo@spendly.local` | `demo-password-123` |

`docker compose up` runs four services in order: `mysql` (waits until healthy) → `migrate` (creates the schema, exits 0) → `seed` (demo data for this month and last month, exits 0, skipped if the demo user exists) → `api`. In Docker Desktop, `migrate` and `seed` showing **Exited** is expected.

### After changing code

| You changed | Run |
|---|---|
| Go code (`backend/internal`, `backend/cmd`) | `docker compose up -d --build api` |
| A migration (`backend/migrations/*.sql`) | `docker compose up -d --build`, then `docker compose logs migrate` |
| Seed data (`backend/cmd/seed`) | `docker compose down -v` then `docker compose up -d --build` (wipes local data) |
| Frontend (`web/src`) | nothing: Vite reloads the browser |

The API container runs the compiled binary from the image, so Go changes need a rebuild. Check it is back with `curl localhost:8080/healthz` → `{"status":"ok"}`.

### Configuration

The API reads only environment variables ([backend/internal/config/config.go](backend/internal/config/config.go)). Locally they come from [docker-compose.yml](docker-compose.yml); on AWS from the ECS task definition and Secrets Manager. The same image runs in both.

| Variable | Local value | On AWS |
|---|---|---|
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | compose (`mysql`, `3306`, `spendly`, `spendly-local`, `spendly`) | Secrets Manager `spendly/db` |
| `JWT_SECRET` | compose (local-only value) | Secrets Manager `spendly/jwt` |
| `JWT_TTL` | `24h` | default `24h` |
| `PORT` | default `8080` | default `8080` |
| `CORS_ALLOWED_ORIGIN` | unset: CORS off (Vite proxy, same origin) | the S3 website URL |

### Run the API without Docker (faster edit loop)

MySQL stays in Docker; the API runs on your machine. PowerShell:

```powershell
docker compose stop api
cd backend
$env:DB_HOST="localhost"; $env:DB_PORT="3307"; $env:DB_USER="spendly"
$env:DB_PASSWORD="spendly-local"; $env:DB_NAME="spendly"
$env:JWT_SECRET="local-dev-secret-at-least-32-bytes-long"
go run ./cmd/api
```

Ctrl+C and run again after each change. Rebuild the image (`docker compose up -d --build api`) before pushing: that image is what ships.

### Tests and other commands

```bash
cd backend && go test ./...                     # unit tests (fake store, no DB)
cd web && npm run build                         # type-check + production build
docker compose logs -f api                      # JSON request logs
docker compose down                             # stop, keep data
docker compose down -v                          # stop and wipe local data
```

Integration tests run the GORM store against the compose MySQL (from `backend/`, compose running):

```bash
# Git Bash
DB_HOST=localhost DB_PORT=3307 DB_USER=spendly DB_PASSWORD=spendly-local DB_NAME=spendly \
  go test -tags integration ./internal/store/
```
```powershell
# PowerShell
$env:DB_HOST="localhost"; $env:DB_PORT="3307"; $env:DB_USER="spendly"; $env:DB_PASSWORD="spendly-local"; $env:DB_NAME="spendly"
go test -tags integration ./internal/store/
```

MySQL is on host port **3307** (to avoid a local MySQL): `localhost:3307`, user `spendly`, password `spendly-local`, database `spendly`. Or: `docker compose exec mysql mysql -uspendly -pspendly-local spendly`. These credentials are for local use only.

### Troubleshooting

| Symptom | Fix |
|---|---|
| `error during connect ... dockerDesktopLinuxEngine` | Docker Desktop is not running: start it and wait a minute |
| `port is already allocated` (3307 or 8080) | Another program uses the port: stop it, or change the left-hand port in `docker-compose.yml` |
| `Found another Vite dev process` | A dev server is already running: close that terminal, or `Stop-Process -Id <PID>` |
| Login fails in the browser | The API is down: `docker compose ps`, `docker compose logs api` |
| `api` exits right after start | Read `docker compose logs api` for the line with `"level":"ERROR"` (a missing variable is listed by name) |
| Messy local data | `docker compose down -v` then `docker compose up -d --build` |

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
| PUT | `/api/budgets/:category` 🔒 | Create or replace `{amount}` |
| PATCH | `/api/budgets/:category` 🔒 | Rename and/or change `{category, amount}`; the category's expenses move too. 409 if the new name has a budget |
| DELETE | `/api/budgets/:category` 🔒 | Remove |
| GET | `/api/reports/monthly?month=YYYY-MM` 🔒 | Spent vs budget per category |

Example:

```bash
TOKEN=$(curl -s -X POST localhost:8080/api/auth/login \
  -d '{"email":"demo@spendly.local","password":"demo-password-123"}' | jq -r .token)
curl -s "localhost:8080/api/reports/monthly?month=$(date +%Y-%m)" -H "Authorization: Bearer $TOKEN" | jq
```

## CI/CD

| Workflow | Runs when | Does |
|---|---|---|
| [backend-ci.yml](.github/workflows/backend-ci.yml) | called by `deploy`, or by hand | gofmt, go vet, unit tests (`-race`), migrations + integration tests on MySQL 8.4, build the linux/arm64 image (not pushed) |
| [web-ci.yml](.github/workflows/web-ci.yml) | called by `deploy`, or by hand | `npm ci`, type-check, build |
| [deploy.yml](.github/workflows/deploy.yml) | push to `main` touching `backend/`, `web/`, `infra/app.yaml`, the scripts or the workflows; or by hand | both CI workflows, then `release.sh image` → `release.sh migrate` → `stack.sh app up` (rolling deploy) → `release.sh web` |

- The deploy job signs in with **GitHub OIDC**: no AWS keys are stored in GitHub. The role trusts only this repository's `production` environment, which accepts only `main` (ADR-032).
- If the stacks are down, `deploy` skips the release and stays green.
- One deploy at a time; a newer push waits rather than cancelling a half-done release.

## Deploy to AWS

**Requirements:** AWS CLI 2.32+ signed in (`aws login`), Docker running, Node.js 22+, Git Bash on Windows. Region: `ap-northeast-1`.

The commands below are for Git Bash. From PowerShell, run each script through Git Bash and set variables first:

```powershell
$env:ALERT_EMAIL="you@example.com"
& "C:\Program Files\Git\bin\bash.exe" ./infra/stack.sh base up
```

A plain `bash` in PowerShell may start WSL, which does not share the Windows AWS sign-in.

### What gets created

| Stack | Template | Contents | Lifetime |
|---|---|---|---|
| `spendly-cicd` | [infra/cicd.yaml](infra/cicd.yaml) | GitHub OIDC provider, deploy role `spendly-github-deploy` | once; IAM only, free |
| `spendly-base` | [infra/base.yaml](infra/base.yaml) | VPC (2 AZs, no NAT), security groups, RDS MySQL 8.4, secrets, ECR, budget alert | per session |
| `spendly-app` | [infra/app.yaml](infra/app.yaml) | ALB, ECS cluster and service (Fargate ARM64), CloudWatch log group, S3 website bucket | per session |

`app` imports values from `base`, so create `base` first and delete it last.

### Once: CI/CD access

```bash
./infra/stack.sh cicd up     # prints DeployRoleArn
```

The role's trust uses GitHub's *immutable subject* (`repo:<owner>@<id>/<repo>@<id>`), set in the `GitHubSubjectPrefix` parameter. For a fork, read yours with `gh api repos/<owner>/<repo>/actions/oidc/customization/sub` and pass it as that parameter.

Then in GitHub → **Settings**:
1. **Environments** → **New environment** `production` → *Deployment branches*: **Selected branches** → `main`.
2. **Secrets and variables** → **Actions** → **Variables** → `AWS_DEPLOY_ROLE_ARN` = the `DeployRoleArn` output.

### Each session: create the stacks and the first release

Commit first: `release.sh image` refuses uncommitted changes in `backend/`, because the image tag is the commit SHA.

| # | Command | What it does | Time |
|---|---|---|---|
| 1 | `ALERT_EMAIL=you@example.com ./infra/stack.sh base up` | VPC, RDS, secrets, ECR, budget alert | ~15 min |
| 2 | `./infra/release.sh image` | build linux/arm64, push to ECR as `:<git sha>` | ~3 min |
| 3 | `./infra/stack.sh app plan` | preview the change set (changes nothing) | ~1 min |
| 4 | `./infra/stack.sh app up` | ALB, ECS service (1 task), S3 website | ~5 min |
| 5 | `./infra/release.sh migrate` | one-off ECS task `/app/migrate` | ~1 min |
| 6 | `./infra/release.sh seed` | one-off ECS task `/app/seed` (demo user) | ~1 min |
| 7 | `./infra/release.sh web` | build the SPA against the ALB URL, upload to S3 | ~1 min |

`./infra/stack.sh base plan` (with `ALERT_EMAIL`) previews step 1 the same way.

### Check it works

```bash
./infra/stack.sh app status                          # AppUrl (S3 website) and ApiUrl (ALB)
API=$(aws cloudformation describe-stacks --stack-name spendly-app --region ap-northeast-1 \
  --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text)
curl -s "$API/healthz"                               # {"status":"ok"}
```

Open the `AppUrl` and log in with the demo account. Logs: CloudWatch log group `/ecs/spendly` (`LogGroupName` output).

### Every later release: push to `main`

`deploy.yml` runs the same four steps as a person: `release.sh image` → `release.sh migrate` → `stack.sh app up` → `release.sh web`. By hand, run exactly those four.

Migrations run before the rollout, so they must be backward-compatible with the version still serving (ADR-009). The rollout keeps 100% of tasks healthy and starts new ones before stopping old ones; the circuit breaker rolls back a release whose tasks fail the health check.

### Demo mode and pausing

```bash
DESIRED_COUNT=2 ./infra/stack.sh app up   # one task per AZ (demo, interview)
DESIRED_COUNT=1 ./infra/stack.sh app up   # back to one
DESIRED_COUNT=0 ./infra/stack.sh app up   # stop the API, keep everything else
```

Unset `DESIRED_COUNT` keeps the current value, so a CI deploy never resets a demo back to 1. Scaling to 0 saves only the Fargate tasks: the ALB and RDS are still billed, so delete the stacks when you stop for the day.

## Destroy

`app` imports from `base`, so delete it first. Keep `cicd` (free).

```bash
./infra/stack.sh app down    # empties the S3 bucket, deletes ALB, ECS, bucket; ~3-5 min
./infra/stack.sh base down   # deletes RDS (no final snapshot), ECR images, secrets, VPC, budget; ~5-10 min
```

Each `down` waits until the stack is gone. Confirm nothing is left:

```bash
aws cloudformation list-stacks --region ap-northeast-1 \
  --stack-status-filter CREATE_COMPLETE UPDATE_COMPLETE DELETE_FAILED \
  --query "StackSummaries[?starts_with(StackName,'spendly')].[StackName,StackStatus]" --output text
# only spendly-cicd should remain
```

- **Data:** RDS is deleted without a snapshot. The next session's `seed` recreates the demo data; anything else is lost.
- **Budget alert:** it lives in `base`, so it is deleted too. Nothing is billed while the stacks are down.
- **`base up` fails with "already scheduled for deletion"** on a secret: Secrets Manager may keep a deleted secret for a recovery window. Remove it and retry:
  `aws secretsmanager delete-secret --secret-id spendly/db --force-delete-without-recovery --region ap-northeast-1` (same for `spendly/jwt`).
- **Remove CI/CD access too** (end of the project): `./infra/stack.sh cicd down`, then delete the `AWS_DEPLOY_ROLE_ARN` variable and the `production` environment in GitHub.

## Documentation

- [docs/decisions.md](docs/decisions.md): every design decision, with the alternatives that were rejected.
- [docs/explain.md](docs/explain.md): `EXPLAIN` before and after adding the monthly-report index. Rows read dropped from 100k to 3k, and query time from ~164 ms to ~2.6 ms.
