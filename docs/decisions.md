# Architecture Decision Records

Each entry gives the context, the decision, the alternatives that were rejected and why. Entries for later phases are added when those phases are built.

---

## ADR-001: Go for the API

**Decision:** Go 1.27.

**Why:**
- Go compiles to one static binary, so the container needs no language runtime, only a small base image (Alpine, ~8 MB).
- It starts in milliseconds, which helps ECS rolling deploys and health checks.
- The standard library covers HTTP servers, `database/sql`, `log/slog` and signal handling, so few dependencies are needed.

**Rejected:**
- **Node.js / Python:** both need a runtime in the image and have a larger dependency surface.
- **Java / Kotlin:** heavier memory use and slower cold start on a 0.25 vCPU Fargate task.

## ADR-002: Gin as the HTTP framework

**Decision:** `github.com/gin-gonic/gin`.

**Why:**
- It is the most widely used Go web framework, including at Japanese companies, so reviewers recognise it.
- Request binding and validation through struct tags (`binding:"required,oneof=INCOME EXPENSE"`) removes a lot of hand-written checks.
- Middleware chaining and route groups make "these routes require auth" a single line.

**Rejected:**
- **`net/http` only:** since Go 1.22, `ServeMux` handles `GET /expenses/{id}`, so routing alone is no longer a reason to add a framework. Without one, though, JSON binding, validation and error responses would all be hand-written. This is the most credible alternative.
- **chi:** a thin router close to `net/http`, but it has no binding or validation.
- **Echo:** feature-equivalent to Gin. It has a smaller community in Japan, and nothing it offers would make up for that.

## ADR-003: MySQL 8.4 LTS

**Decision:** MySQL 8.4 LTS on RDS (`db.t4g.micro`), and `mysql:8.4` locally so both run the same major version.

**Why:**
- It is the most common RDBMS for web services in Japan.
- MySQL 8 enforces `CHECK` constraints and supports recursive CTEs and `EXPLAIN ANALYZE`, all used in this project.
- It is cheap on RDS with the Graviton `t4g` instance class.

**Why 8.4 and not 8.0** (the original plan):
- RDS MySQL 8.0 left standard support on 2026-07-31. Since 2026-08-01, every 8.0 instance is automatically enrolled in **paid RDS Extended Support**, billed per vCPU-hour (about $0.10/vCPU-h, so about +$0.20/h on the 2-vCPU `db.t4g.micro`). That alone is roughly 7× the instance price and would break the ¥2,000 budget.
- 8.4 is the current LTS release. The app needs no changes: the Go driver, goose and every query work unchanged. The one notable 8.4 default, `caching_sha2_password` instead of `mysql_native_password`, is already supported by `go-sql-driver/mysql`.
- The stack also sets `EngineLifecycleSupport: open-source-rds-extended-support-disabled`, so the instance can never be enrolled in paid Extended Support silently.

**Rejected:**
- **PostgreSQL:** an equally good choice technically. MySQL was chosen to match the target environment.
- **DynamoDB:** the monthly report is a `GROUP BY` with a date range, which is a natural fit for SQL and awkward in a key-value store.

## ADR-004: GORM for data access, goose for the schema

**Decision:**
- `internal/store` uses **GORM** (`gorm.io/gorm` with `gorm.io/driver/mysql`) for queries.
- **The schema stays in goose SQL migrations.** `AutoMigrate` is never called.

*This replaces an earlier choice of hand-written `database/sql`. The switch was made on request; the HTTP handlers and tests did not change, because they only depend on the `api.Store` interface.*

**Why GORM:**
- It is the most widely used ORM in Go, so the code reads familiar to most Go teams.
- Simple CRUD needs no `Scan` boilerplate: `Create`, `Take`, `Find`, `Updates` and `Delete`.

**How the earlier concerns are handled:**
- **The SQL stays visible and indexed.**
  - Queries that matter use explicit `Where` / `Select` / `Group` clauses.
  - The monthly report was checked with `db.ToSQL`: GORM produces the same statement as before, and `EXPLAIN` still shows a `range` scan on `idx_expenses_user_type_date_cat_amt` with `Using index`.
- **Zero values are written.** Updates pass a `map`, not a struct, so an empty memo is saved. Struct updates skip zero values, a classic GORM trap.
- **Ownership checks stay explicit.** Every expense query goes through `ownExpense` (`WHERE id = ? AND user_id = ?`), the IDOR guard.
- **Errors don't leak GORM to callers.** `TranslateError` maps MySQL 1062 to `gorm.ErrDuplicatedKey`, and the store converts that and `ErrRecordNotFound` into its own `ErrEmailTaken` / `ErrNotFound`.
- **Logs stay JSON.** GORM's text logger is silenced; the app logs through slog.
- **One connection pool.** GORM wraps the existing `*sql.DB` (UTC, utf8mb4, `ClientFoundRows`, pool limits) instead of opening its own.
- **Tested against real MySQL.** `go test -tags integration ./internal/store/` runs every store method against the compose MySQL 8.4.

**Why not `AutoMigrate`:**
- The index and `CHECK` constraints were designed and verified with `EXPLAIN`, and they must not change silently.
- Migrations are reviewed SQL files that run as a separate step (ADR-009). `AutoMigrate` would alter tables at app startup, on every task.

**Rejected:**
- **Plain `database/sql`** (the original choice): the most explicit option, but more boilerplate.
- **sqlc:** type-safe, generated from SQL files. It is the best fit if the query count grows, and the next choice to consider.
- **ent:** schema-as-code with code generation. Too heavy for 3 tables.

## ADR-005: Money as integer yen (`BIGINT`), never float

**Decision:** Every amount is an `int64` holding yen. Budget percentages are computed with integer math.

**Why:**
- Yen has no minor unit, so an integer is the exact representation.
- `float64` cannot represent most decimal values exactly, and errors build up when summed.
- The 80% check is `spent*100 >= budget*80` instead of `spent/budget >= 0.8`.
- JSON `1500.5` fails to decode into `int64`, so the API rejects fractional yen with a 400 before any logic runs.

**Details:**
- `amount` is always positive; `type` (`INCOME` / `EXPENSE`) carries the sign. A DB `CHECK (amount > 0)` enforces this, so there is never "an EXPENSE of −500".
- Each amount is capped at 1 trillion yen. This keeps sums and `spent*100` far below the `int64` limit.

**Rejected:**
- **`DECIMAL`:** only needed for currencies with cents. It would also need a decimal library in Go.

## ADR-006: Index for the monthly report

**Decision:** `INDEX (user_id, type, date, category, amount)`. The month filter is a half-open range: `date >= ? AND date < ?`.

**Why:**
- Equality columns come first, then the range column, then the columns that make the index covering.
- Measured on 100k rows for one user: rows read dropped from 100,023 to 3,027 and time from ~164 ms to ~2.6 ms. Full details are in `docs/explain.md`.

**Rejected:**
- **`WHERE MONTH(date) = ?`:** putting a function on the column means the index can't be searched by date. Measured: 80,020 rows read.
- **`(user_id, date)` only:** the index would no longer be covering, so MySQL would still read each matching table row to get `type`, `category` and `amount`.

## ADR-007: Backend package layout

**Decision:** inside `backend/` (the repository layout is in ADR-019):
- `cmd/{api,migrate,seed}`: three small `main` packages.
- `internal/store`: SQL.
- `internal/report`: pure business rules.
- `internal/auth`: bcrypt and JWT.
- `internal/api`: Gin handlers.

**Why:**
- Each package has one job, and at this size there is nothing to gain from more layers.
- The budget rules (`report.Build`, `report.StatusFor`) have no DB code, so their tests are plain table tests.
- The only interface is `api.Store`. It exists so handler tests can use an in-memory fake.

**Rejected:**
- **Clean or hexagonal architecture** (domain / usecase / repository / adapter): four layers of indirection for three tables. This would be hard to justify in review.

## ADR-008: Authentication with JWT (HS256) and bcrypt

**Decision:**
- `POST /auth/register` and `POST /auth/login` return a 24h HS256 JWT. All data routes require `Authorization: Bearer <token>`.
- Passwords are hashed with bcrypt at the default cost.
- `JWT_SECRET` comes from Secrets Manager.

**Why JWT:**
- Verification is stateless. Any of the 2+ ECS tasks can verify a token without a shared session store, and tasks are replaced freely during rolling deploys.

**Security details:**
- **Ownership:** every query on user data includes `user_id`. Another user's expense returns **404, not 403**, so a caller can't tell whether an ID exists (IDOR protection). This is covered by `TestCannotAccessOtherUsersExpense`.
- **Login errors:** "invalid email or password" is the same message whether the email exists or not. For an unknown email the server still runs a bcrypt compare against a dummy hash, so response time doesn't reveal which emails are registered.
- **Password length:** 8–72 bytes. Over 72 is rejected, because bcrypt only uses the first 72 bytes.
- **Algorithm:** `jwt.WithValidMethods(["HS256"])` blocks `alg: none` and algorithm-confusion tokens. This is covered by a unit test.
- **Emails:** stored in lowercase, with a `UNIQUE` index.

**Accepted trade-offs:**
- **No revocation.** Logout means the client deletes the token, and a stolen token stays valid until it expires.
  - *In production:* a short access token (about 15 min) plus a refresh token stored in the DB, which can be revoked.
- **No rate limiting on login.**
  - *In production:* an AWS WAF rate-based rule on the ALB, so no application code is needed.

**Rejected:**
- **Server-side sessions** (DB or Redis): these support real logout, but they cost a lookup on every request, or need ElastiCache, which adds cost and another component.
- **Amazon Cognito:** the right choice for a real product. Here it would hide the auth logic this project is meant to show.

## ADR-009: Migrations as a separate step (`cmd/migrate`)

**Decision:** goose migrations are embedded in a `migrate` binary that ships in the same image as the API.
- **Locally:** compose runs `migrate`, then `seed`, then `api`.
- **On AWS:** a one-off ECS task with the command override `/app/migrate` runs before the service update (Phase 4).

**Why:**
- Separating migrations from app startup is the mainstream practice.
- A slow or failing migration fails the pipeline instead of crash-looping every task.
- RDS sits in a private subnet with no NAT or bastion, so a GitHub runner cannot reach it. A one-off ECS task runs inside the VPC.
- One image means the schema and the code that uses it always come from the same commit.

**Details:**
- **Lock:** `goose.WithLocker(lock.NewMySQLTableLocker())` takes a table-based lock. If two pipelines run `migrate` at once, the second one waits.
- **Rolling deploys:** old tasks keep serving while the new schema is live, so migrations must be backward-compatible (expand/contract).
  - Adding a column is fine.
  - Renaming or dropping one takes two deploys: first deploy code that no longer uses the column, then drop it.
- **Down migrations exist** and were exercised for 00004 (see `docs/explain.md`).

**Rejected:**
- **Migrating on app startup:** fewer moving parts, but every new task runs it. A long migration then delays health checks, and the app's DB user needs DDL rights.
- **The goose CLI in CI:** CI cannot reach the private RDS instance.

## ADR-010: Seed data as an idempotent command

**Decision:** `cmd/seed` creates `demo@spendly.local` / `demo-password-123` with this month's and last month's data, all in one transaction. It does nothing if the user already exists.

**Why:**
- Dates are computed relative to today, so the demo always shows the current month.
- The current month is tuned to show every report state: WARNING (Food 85%), OVER_BUDGET (Transport 112%, Rent exactly 100%), OK, and a category with no budget.
- Running it twice is safe, so it can sit in compose's start-up chain.

**Rejected:**
- **Seed rows inside a goose migration:** demo data does not belong in the schema history of a real database.

## ADR-011: Budget model and the report API

**Decision:**
- **One standing monthly budget per category,** with primary key `(user_id, category)`.
  - *Trade-off:* changing a budget also changes how past months are judged.
  - *To fix later:* key budgets by `(user_id, month, category)`.
- **`category` is free text,** and budgets match on it.
  - *To fix later:* a `categories` table with foreign keys is the first normalization step.
- **`?month=YYYY-MM` is required** on both `GET /expenses` and `GET /reports/monthly`.
  - There is no "current month" default, because "now" differs between UTC (the server) and JST (the user) for 9 hours around month end.
- **Status rules:**
  - `spent >= budget`: `OVER_BUDGET`
  - `spent*100 >= budget*80`: `WARNING`
  - otherwise: `OK`
  - no budget: `null`
- **Sum in SQL, apply rules in Go:** SQL only returns `SUM(amount)` per category, and `report.Build` applies the rules. Keeping the rules out of SQL makes them unit-testable.

## ADR-012: Health check includes the database

**Decision:** `GET /healthz` runs `db.PingContext` with a 2s timeout and returns 503 if it fails.

**Why:**
- A task that cannot reach the DB cannot serve any real request, so the ALB should stop sending it traffic.

**Trade-off:**
- If RDS itself goes down, *every* task fails the check, and ECS keeps replacing tasks that cannot get better on their own. The ALB "fails open" when all targets are unhealthy, so it still routes traffic, but users get errors either way.
- *Alternative:* a shallow liveness check plus a separate readiness check. This only works where the orchestrator separates the two, as Kubernetes does. ECS with an ALB has only one health check per target group, so the DB check stays and the risk is written down here.

**Logging:**
- Successful health checks are logged at DEBUG. The ALB polls every few seconds per task and would otherwise flood CloudWatch Logs.

## ADR-013: Graceful shutdown

**Decision:**
- The server uses `http.Server` with `signal.NotifyContext(SIGTERM, SIGINT)`.
- On a signal it calls `srv.Shutdown` with a 20s timeout. This stops accepting new connections and waits for in-flight requests to finish.

**Why:**
- **Order of events when ECS stops a task:**
  1. ECS deregisters the task from the target group.
  2. The ALB stops sending it new requests and waits out the deregistration delay.
  3. ECS sends SIGTERM.
  4. After `stopTimeout` (30s by default), ECS sends SIGKILL.
- The shutdown timeout (20s) must stay below `stopTimeout`. Otherwise requests that are still running get killed mid-response.
- **Other server timeouts:**
  - `ReadHeaderTimeout`: protects against slowloris.
  - `IdleTimeout` of 65s: longer than the ALB's 60s idle timeout. The ALB therefore always closes idle keep-alive connections first, which avoids sporadic 502s.
- **Verified:** `docker compose stop api` logs `"shutdown signal received, draining"` and then `"server stopped cleanly"`, with exit code 0.

## ADR-014: Container image: multi-stage build, Alpine, non-root

**Decision:**
- **Build stage:** `golang:1.27` compiles a static binary (`CGO_ENABLED=0 -trimpath -ldflags="-s -w"`).
- **Runtime stage:** `alpine:3.24` with a dedicated system user `app`.
- **Size:** 43.8 MB in total: the three binaries (api 22 MB, migrate 7 MB, seed 6 MB) plus Alpine. The binaries are owned by root and are read-only for `app`, so a compromised process cannot overwrite them.

**Why:**
- **Multi-stage:** the Go toolchain (~800 MB) stays in the build stage. Only the compiled binaries are copied into the final image.
- **Alpine:** the most widely used small base image (~8 MB). It ships CA certificates. It also has a shell, so `docker exec -it <container> sh` or ECS Exec can be used to debug.
- **Non-root:** `adduser -S app` plus `USER app`. Anyone who exploits the app gets an unprivileged user, not root.
- The image uses `CMD`, not `ENTRYPOINT`, so an ECS command override or compose can run `/app/migrate` or `/app/seed` from the same image.
- `--platform=$BUILDPLATFORM` with `GOARCH` cross-compiles natively. This keeps an ARM64 (Graviton) Fargate build fast if we choose it in Phase 3.

**Rejected:**
- **Distroless** (`gcr.io/distroless/static`): a Google base image with no shell and no package manager, which leaves less to attack. It is a good production choice, but debugging requires extra tooling. Alpine keeps the image small and is easier to work with and explain.
- **`scratch`** (an empty image): the smallest option, but CA certificates and the user setup have to be copied in by hand, and there is no shell at all.

*In production:* run image scanning (ECR scan on push) and keep Alpine patched by rebuilding regularly. Moving to distroless is the next hardening step.

## ADR-015: Frontend stack: React + Vite + TypeScript + Tailwind

**Decision:**
- A single-page app in `/web`.
- **Dependencies:**
  - Runtime: `react`, `react-dom` and `react-router`.
  - Build only: Vite, TypeScript, Tailwind CSS 4.

**Why:**
- **Vite:** fast dev server, and its production build gives files hashed names, which ADR-017 relies on for caching.
- **TypeScript:** `src/types.ts` mirrors the API's JSON, so a renamed field breaks the build instead of failing in production.
- **Tailwind:** styles live next to the markup, with no CSS files to name or organise. Repeated class sets are kept as constants in `components/ui.tsx`.
- **Data fetching:**
  - `fetch` plus one 30-line hook (`useLoad`). It handles loading and error state, and it drops responses that arrive after the user has already switched month.
  - Four pages don't justify a state library.
- **"Now" comes from the browser:** the browser picks the current month in the user's own time zone (JST). The API never guesses it (see ADR-011).

**Rejected:**
- **Next.js:** server rendering would need a Node server, so S3 alone could no longer host the frontend.
- **Redux / TanStack Query:** useful at scale, but extra concepts for four pages.
- **A component library (MUI, shadcn/ui):** more to explain than it saves here.

**Note:** the login page pre-fills the demo account to make the demo easy. A real product would remove that.

## ADR-016: API under `/api`; the SPA calls it cross-origin on AWS (CORS)

**Decision:**
- **The Go routes live under `/api`,** and the SPA builds every URL as `${API_BASE}/api/...` in one place ([web/src/api.ts](../web/src/api.ts)).
- **Locally:** `API_BASE` is empty. Vite's dev server proxies `/api` to `localhost:8080`, so the SPA and the API are the same origin and no CORS is involved.
- **On AWS:** the SPA is an S3 website and the API is behind the ALB, so there are **two origins**. `release.sh web` builds the SPA with `VITE_API_URL=http://<alb>`, and the API allows exactly that one origin with CORS (`CORS_ALLOWED_ORIGIN`, set from the bucket's website URL in [infra/app.yaml](../infra/app.yaml)).
- **`/healthz` stays at the root,** outside `/api`, for the ALB health check.

**How the CORS middleware works** ([backend/internal/api/middleware.go](../backend/internal/api/middleware.go)):
- The browser sends a **preflight** `OPTIONS` before any request with an `Authorization` or JSON `Content-Type` header. The middleware answers it with `204`, the allowed methods, `Authorization, Content-Type` as allowed headers, and `Max-Age: 600` so the browser caches the answer for 10 minutes.
- Real responses get `Access-Control-Allow-Origin: <the SPA origin>`, otherwise the browser hides them from the JS, including error bodies such as a `401`.
- Any other origin gets no CORS headers, so browsers block it. `Vary: Origin` is always set.
- No `Allow-Credentials`: the JWT travels in the `Authorization` header, not in a cookie.
- It is a small hand-written middleware (tested in `TestCORS`) instead of a library, because there is one origin and a few headers to explain.

**History:** the first design served both from one CloudFront origin, so CORS was not needed at all. CloudFront was not available to the new account, and the SPA moved to an S3 website (ADR-029).

**Rejected:**
- **`Access-Control-Allow-Origin: *`:** works without credentials, but any website could then call the API from a visitor's browser. Naming the one origin costs nothing.
- **Hard-coding the ALB URL in the SPA:** the ALB DNS name changes every time the stack is re-created.

## ADR-017: S3 + CloudFront hosting details (superseded by ADR-029)

> **Superseded.** The new AWS account was not allowed to create CloudFront resources, and CloudFront was dropped. The SPA is an S3 static website (ADR-029, ADR-031). Kept for the reasoning about cache headers, which the S3 upload still follows.

**Decision:**
- **Private S3 bucket:** access is granted only to CloudFront, through Origin Access Control (OAC).
- **Caching:**
  - Default behavior (S3): cached.
  - `/api/*` behavior (ALB): uses the managed `CachingDisabled` policy, and forwards the `Authorization` header to the ALB.
- **SPA fallback:** handled by a **CloudFront Function on the default behavior only.**
  - It rewrites any path without a file extension (`/expenses`) to `/index.html`.

**Why a function, not "custom error responses":**
- Custom error responses (403/404 → `/index.html`, 200) apply to the *whole distribution*.
- A real API 404 such as `GET /api/expenses/999` would then come back as `200 text/html`, and the SPA would misread it.
- The function runs only on the S3 behavior, so API status codes pass through untouched.

**Cache headers set at upload time:**
- **`assets/*`** (file names contain a content hash): `Cache-Control: public, max-age=31536000, immutable`.
- **`index.html`:** `Cache-Control: no-cache`.
- **Deploys:** they only need to invalidate `/index.html`. Old hashed assets keep working for users who still have the previous `index.html` open.

**Rejected:**
- **S3 static website hosting:** it needs a public bucket and serves only HTTP.
- **OAI (Origin Access Identity):** the legacy predecessor of OAC.

## ADR-018: JWT stored in localStorage

**Decision:** the SPA keeps the token in `localStorage` and sends `Authorization: Bearer <token>`. A 401 from the API clears the token and returns the user to the login page.

**Why:**
- The backend stays unchanged.
- The flow is easy to read and explain.
- No CSRF handling is needed, because the browser never attaches the token by itself.

**Trade-off:**
- Any XSS on the page can read the token.
- **Mitigations:**
  - React escapes all rendered text.
  - There is no `dangerouslySetInnerHTML`.
  - There are no third-party scripts.
  - Tokens expire after 24 hours.

**In production:**
- An `httpOnly; Secure` cookie, which JavaScript cannot read. That needs HTTPS and works best with the SPA and the API on one site (a custom domain with both behind it), which is the production plan in ADR-029.
- A Content-Security-Policy header, set by CloudFront or the web server in front of the SPA.
- Short-lived access tokens with refresh tokens (ADR-008).

## ADR-019: Monorepo with sibling `backend/`, `web/`, `infra/`

**Decision:** one repository with three top-level parts at the same level:

```
backend/   Go API, migrations, Dockerfile (build context = backend/)
web/       React SPA
infra/     CloudFormation templates
docs/      shared docs
docker-compose.yml   runs the whole stack locally
```

**Why:**
- **Clear layout:** each part is visibly independent, and none sits "inside" another. Earlier, the Go code lived at the repository root, which made `web/` look like part of the backend.
- **Separate pipelines:** each part gets its own GitHub Actions workflow, filtered with `paths:`. A CSS change does not rebuild the API image, and a Go change does not redeploy the SPA.
- **Atomic changes:** a feature that touches the API and the UI ships in one commit and one PR, so the two never drift apart.
- **One OIDC role:** a single repository means a single trust policy (`repo:<owner>/spendly:ref:refs/heads/main`).
- **Smaller Docker build context:** it is `backend/` only, so `web/node_modules` is never sent to the Docker daemon.

**Rejected:**
- **Go code at the repository root** with `web/` as a subfolder: common in Go projects, but confusing to read.
- **One repository per part:** the right model for separate teams. Here it would triple the CI and OIDC setup, and cross-cutting changes would need coordinated PRs.

## ADR-020: Infrastructure as code with CloudFormation

**Decision:** plain CloudFormation YAML in `infra/`, deployed with `aws cloudformation deploy`. It is split into three stacks by lifecycle:

| Stack | Contents | Changes |
|---|---|---|
| `spendly-base` | VPC, subnets, security groups, RDS, secrets, ECR | Rarely; holds the data |
| `spendly-app` | ALB, ECS service, logs, S3 website | Often |
| `spendly-cicd` | GitHub OIDC provider and deploy role | Once |

Stacks share values (VPC ID, subnet IDs, ECR URI) through `Outputs` with `Export` / `Fn::ImportValue`.

**Why CloudFormation:**
- **AWS manages state.** There is no state file to store, lock or lose. The original plan's "local Terraform state" risk disappears.
- **Automatic rollback.** A failed create or update rolls the stack back to its last good state, instead of stopping halfway.
- **Change sets** preview every create, replace or delete before it runs. They play the same role as `terraform plan`.
- **Native features** that keep secrets out of the template entirely:
  - `ManageMasterUserPassword` on RDS stores the DB password in Secrets Manager.
  - `GenerateSecretString` creates the JWT secret.
- **Familiar to the author.** CloudFormation is core material for the AWS DevOps Engineer Professional exam.

**Why three stacks:**
- **Order of creation.** The ECS service cannot reach a steady state until an image exists in ECR. So the order is: `base` (ECR), push the image, then `app`.
- **Blast radius.** Updating the ALB or ECS can never touch the database.
- **Deletion.** `app` can be deleted between demos while `base` keeps the data, or both can go.

**Rejected:**
- **Terraform:** multi-cloud and has a large ecosystem, but needs state management and was new to the author. The project only uses AWS.
- **AWS CDK:** generates CloudFormation from TypeScript. That adds an abstraction layer, and the reviewer would need to read both the CDK code and the synthesized template.
- **One big stack:** simpler, but the ECR → image → ECS ordering problem would need workarounds, and every app change would risk the data tier.
- **Nested stacks:** they need an S3 bucket for child templates. Cross-stack exports are simpler to read.

## ADR-021: ECS on Fargate for compute

**Decision:**
- ECS service on Fargate with 2 tasks across 2 AZs.
- Each task is 0.25 vCPU / 0.5 GB on ARM64 (Graviton).

**Why:**
- **Long-running server.** The API is an HTTP server with a MySQL connection pool, which is exactly what a container service is designed to run.
- **No servers to manage.** There are no EC2 instances to patch, no AMIs to update, and no cluster capacity to scale.
- **Same image everywhere.** The image tested with `docker compose` is the one that runs in production.
- **Built-in deploy features.** Rolling deploys, ALB health checks and deployment circuit-breaker rollback come out of the box.
- **ARM64 is about 20% cheaper.** The Dockerfile already cross-compiles with `GOARCH`.

**Rejected:**
- **Lambda:** cheaper at near-zero traffic. But Gin would need an adapter, and every concurrent execution opens its own DB connections, which usually means adding RDS Proxy. The rolling-deploy and graceful-shutdown story also wouldn't apply.
- **ECS on EC2:** cheaper at steady high load, but we would own OS patching, AMIs and capacity providers.
- **EKS:** the control plane alone is about $73/month, and Kubernetes is far more than one service needs.

## ADR-022: Cost strategy

**Budget:** ¥2,000 for the whole project.

**Hourly cost** (Tokyo, on-demand, 159 JPY/USD):

| Running | ¥/hour |
|---|---|
| Base stack only (Phase 2) | ~4.7 |
| Everything, dev mode (1 task) | ~13 |
| Everything, demo mode (2 tasks) | ~15 |

Every part is already at the smallest size AWS offers: `db.t4g.micro`, 20 GB gp3 (the MySQL minimum), and 0.25 vCPU / 0.5 GB Fargate tasks. So the bill depends on **hours running**, not on sizing.

**Decision:**
- **Deploy per session, delete after.** `infra/stack.sh … down` deletes everything, RDS included, with no final snapshot (the data is seed data). A 4–5 hour session costs about ¥50–80.
- **On interview day, create the stacks about 3 hours before**, not 2 days before. Creating everything takes about 15 minutes.
- **The SPA on S3 website hosting:** pennies per month at this traffic, instead of a container running 24/7.
- **`DesiredCount` parameter:** 1 task while developing, 2 for demos.
- **Logs kept 7 days, ECR keeps 5 images.**
- **Guardrails:** a budget with email alerts at 50%, 80% and 100% of the limit, plus a forecast alert (see ADR-026).
- **Estimated total:** about **¥380** for the project (base testing ~¥25, Phase 3–5 ~¥170, practice ~¥140, interview day ~¥45).

**Rejected:**
- **Fargate Spot:** not available for ARM64. Moving to x86 Spot saves about ¥1/hour per task, and a task could be reclaimed mid-demo.
- **MySQL in a Fargate container instead of RDS:** cheaper, but no durable storage and no backups. It would undo the "production-like" point of the project.
- **VPC endpoints instead of public task IPs:** each interface endpoint costs more per hour than the IPv4 address it would replace.
- **RDS MySQL 8.0:** in paid Extended Support since 2026-08-01 (see ADR-003).

**Already cheap by design:**
- **No NAT Gateway** saves about $45/month plus data processing charges.
- **ARM64 Fargate** is about 20% cheaper than x86.
- **Single-AZ `db.t4g.micro`.**

**What dominates the bill:** ALB, RDS, Fargate and public IPv4 cost roughly the same each, around $15–20/month apiece. The ALB and RDS cost the same whether there is traffic or not, which is why deleting the stacks between demos is the main cost control.

**In production:** run Multi-AZ RDS and a Compute Savings Plan. A NAT Gateway or VPC endpoints would replace the public task IPs (ADR-023).

## ADR-023: Network without a NAT Gateway

**Decision:**
- One VPC (`10.0.0.0/16`) across two AZs.
- **Public subnets** (`10.0.0.0/24`, `10.0.1.0/24`) hold the ECS tasks. Each task gets a public IP so it can pull from ECR and reach Secrets Manager and CloudWatch Logs through the Internet Gateway.
- **Private subnets** (`10.0.10.0/24`, `10.0.11.0/24`) hold RDS and, from Phase 3, the internal ALB. Their route table has only the local route: there is no path to or from the internet.
- `MapPublicIpOnLaunch` is off. ECS assigns the public IP per task, so nothing else launched in those subnets gets one by accident.

**Why no NAT Gateway:**
- A NAT Gateway costs about $45/month per AZ before data charges. That is several times this project's whole budget.
- A public IP is not the same as being reachable. The task's security group accepts the app port **from the ALB only** (ADR-024). Nothing on the internet can open a connection to a task.

**In production:**
- Tasks would move to private subnets behind a NAT Gateway, one per AZ for HA.
- Or they would use VPC interface endpoints for ECR, Secrets Manager and CloudWatch Logs, plus an S3 gateway endpoint for ECR's image layers. Endpoints also keep that traffic off the internet.

## ADR-024: Security groups as a chain

**Decision:** each layer accepts traffic only from the security group in front of it. No rule names an IP range except where AWS services sit outside the VPC.

```
Internet ──80──▶ ALB SG ──8080──▶ ECS SG ──3306──▶ RDS SG
                                      └──443──▶ AWS APIs (ECR, Secrets Manager, Logs)
```

| Group | Inbound | Outbound |
|---|---|---|
| ALB | 80 from anywhere (it is the API's public entry point, ADR-029) | 8080 to the ECS group only |
| ECS | 8080 from the ALB group only | 443 to anywhere (AWS APIs, no NAT); 3306 to the RDS group |
| RDS | 3306 from the ECS group only | none |

**Details:**
- **Rules reference groups, not IPs.** Task IPs change on every deploy; group membership does not.
- **Cross-group rules are separate resources** (`SecurityGroupIngress` / `SecurityGroupEgress`). Inline rules in both the ALB and ECS groups would reference each other and create a circular dependency.
- **Egress is restricted too.** CloudFormation's default "allow all outbound" is replaced. RDS has a single rule to `127.0.0.1/32`, which means no egress at all, because a database never opens connections.
- **DNS still works.** Queries to the VPC's Amazon-provided resolver are not filtered by security groups.

## ADR-025: Secrets and the database password

**Decision:**
- **Two Secrets Manager secrets, both generated by AWS** (`GenerateSecretString`). The values never appear in a template, a parameter, Git or the CI logs.
  - `spendly/db`: `{"username","password"}`. A `SecretTargetAttachment` then adds `host`, `port` and `dbname` once RDS exists, so in Phase 3 ECS can inject `DB_HOST` from the same secret.
  - `spendly/jwt`: a 64-character signing key.
- **RDS reads its master password** through a dynamic reference: `{{resolve:secretsmanager:…:password}}`.
- **ECS injects both secrets** into the task as environment variables through the task definition's `secrets` field (Phase 3). The app only ever reads env vars (ADR in Phase 1 config).

**Rejected: `ManageMasterUserPassword: true`** (RDS manages the secret itself):
- RDS then rotates the password automatically, every 7 days by default.
- An ECS task reads secrets only when it starts. After a rotation, running tasks keep the old password and fail on their next new DB connection until they are redeployed.
- Using it correctly needs the app to re-read the secret on an authentication error. That is extra code with no benefit for a project that is created and deleted per session.

**Trade-offs, recorded:**
- **No rotation.** *In production:* enable rotation and either redeploy the service after each rotation, or have the app reload the secret when MySQL rejects the password.
- **The app connects as the master user.** *In production:* a migration would create a least-privilege app user (DML only, no DDL). The migrate task would keep the master credentials.
- **No TLS to RDS yet.** Traffic never leaves the VPC. *In production:* set `require_secure_transport=ON` and enable TLS in the driver config.

## ADR-026: Budget alert in the base stack

**Decision:** the AWS Budgets budget lives in `spendly-base`, not in the app stack.
- **Limit:** $13/month, about ¥2,000. AWS Budgets uses the account's billing currency, which is USD for most accounts.
- **Alerts:** email at 50%, 80% and 100% of actual spend, plus 100% of forecasted spend.
- **Gross cost:** credits and refunds are excluded, so the alert still fires on an account whose free-tier credits cover the bill.
- **No address in Git:** the alert email is a parameter supplied at deploy time (`ALERT_EMAIL`).

**Why the base stack:** RDS starts billing as soon as Phase 2 is deployed, so the guardrail has to exist from the very first deploy.

## ADR-027: Stack lifecycle choices

- **RDS:** `DeletionPolicy: Delete` with no final snapshot, `DeletionProtection: false` and 1-day automated backups. The stack is created and deleted per session, and the data is re-seeded each time. *In production:* deletion protection on, a final snapshot, and 7 days or more of backups.
- **ECR:** `ImageTagMutability: IMMUTABLE`, because images are tagged with the git SHA and a tag must never point at different code. `EmptyOnDelete: true`, so deleting the stack does not fail on a non-empty repository. Scan on push is enabled, and a lifecycle rule keeps the last 5 images.
- **Exports:** VPC, subnets, security groups, DB endpoint, secret ARNs and the ECR URI are exported for the app stack's `Fn::ImportValue`. While an export is in use, CloudFormation refuses to delete or change it, which protects the base stack from being torn down under a running app. Delete the app stack first.

## ADR-028: App stack and the release steps

**Decision:**
- **A second stack, `spendly-app`** ([infra/app.yaml](../infra/app.yaml)): ECS cluster, task definition and service, the ALB, and the S3 website bucket. It reads network, secrets and ECR from `spendly-base` with `Fn::ImportValue`.
- **The image tag is the git commit SHA**, passed as the `ImageTag` parameter. A new tag creates a new task definition revision, and ECS rolls the service to it.
- **[infra/release.sh](../infra/release.sh)** holds the steps that are not infrastructure: `image` (build and push), `migrate`, `seed`, `web`. Phase 4 runs the same steps from GitHub Actions.
- **Order of a release:** `image` → `migrate` → `stack.sh app up` → `web` (GitHub Actions runs this on every push to `main`, ADR-032). The very first release runs `app up` before `migrate`, because migrate copies the app stack's task definition.

**Why two stacks:**
- **Different lifetimes.** The base holds data and changes rarely. The app changes on every release. A mistake in an app deploy cannot touch RDS.
- **Smaller change sets.** `app plan` lists only app resources, which makes the preview easy to read before a release.

**Why the image is built for ARM64 on the laptop:** the Dockerfile compiles Go natively and only cross-compiles with `GOARCH`, so building `linux/arm64` on an x86 machine is fast. `--provenance=false` pushes one plain image per tag instead of an image index plus an attestation.

**Why `release.sh image` refuses uncommitted changes in `backend/`:** the tag says "this is commit abc123". With local edits inside, the image would not match the commit, and tags are immutable, so the mistake could not even be overwritten.

**Why migrate runs before `app up` (ADR-009), and how:**
- The new tasks should start against the schema they expect. The old tasks keep serving meanwhile, so every migration must stay **backward compatible** with the old code (expand first, contract in a later release).
- At that moment the service's task definition still names the **previous** image, and `run-task` cannot override an image. So `release.sh migrate` copies the service's task definition (same secrets, network, logs), swaps only the image tag, registers it in a separate family `spendly-migrate`, runs it, and deregisters it afterwards. The service's own family `spendly-api` stays managed by CloudFormation alone.
- A migrate that fails stops the release before any task is replaced.

**Rejected:**
- **One stack for everything:** deleting or breaking the app would put the database at risk.
- **`latest` tag:** a task restarted next week would pull different code, and rollback would have no name to roll back to.
- **Migrating on API start-up:** with 2 tasks, both would run it at once (goose's lock helps, but start-up becomes slow and a failed migration crash-loops the service).

## ADR-029: No CloudFront: public ALB for the API, S3 website for the SPA

**Context:** Phase 3 first used CloudFront (S3 for the SPA, a VPC origin to an internal ALB). The new AWS account was refused: *"Your account must be verified before you can add new CloudFront resources"*. Rather than wait for AWS Support, CloudFront was dropped.

**Decision:**
- **API:** the ALB is **internet-facing**, in the public subnets, with one HTTP listener on port 80 forwarding to the ECS service. Its security group accepts port 80 from `0.0.0.0/0`; ECS still accepts only the ALB, RDS only ECS.
- **SPA:** an **S3 bucket with static website hosting**, readable by everyone through a bucket policy (ADR-031).
- **Two origins, so CORS:** the SPA calls the ALB URL directly, and the API allows the website origin only (ADR-016).

**Why S3 website hosting:**
- **Almost free:** S3 storage and requests for a few hundred KB of files cost cents, where a container serving the same files runs 24/7.
- **It is the only way to serve S3 files without CloudFront:** an ALB cannot use S3 as a target (its targets are instances, IPs or Lambda functions).

**Trade-offs:**
- **No HTTPS anywhere.** S3 website endpoints serve HTTP only, and an ALB certificate needs a domain. Login passwords and JWTs cross the internet in clear text. Acceptable only because all data is demo data.
- **Public bucket.** It holds only the built HTML/JS/CSS, which every visitor downloads anyway. Public *write* or *list* is not granted, and ACLs stay blocked.
- **CORS to maintain:** one more piece of config, and the SPA must be built with the ALB URL.
- **SPA fallback returns status 404:** S3 answers `/expenses` with the error document `index.html`. The page works, but the HTTP status is 404.

**In production:** a domain in Route 53, CloudFront in front of a private S3 bucket (OAC) and of the ALB, HTTPS everywhere, one origin again, as first designed in ADR-016/ADR-017.

**Rejected:**
- **Waiting for AWS Support:** blocks the project for an unknown time.
- **nginx container behind the same ALB:** keeps one origin and no CORS, but adds a second Fargate task (~¥2/hour) for static files.
- **Embedding the SPA in the Go binary (`go:embed`):** mixes the frontend build into the API image and couples their releases.

## ADR-030: ECS service and task settings

| Setting | Value | Why |
|---|---|---|
| Size | 0.25 vCPU / 0.5 GB, ARM64 | Smallest Fargate size; Graviton is ~20% cheaper (ADR-021) |
| `DesiredCount` | parameter: 1 dev, 2 demo, 0 pause | Cost (ADR-022). 2 tasks spread across 2 AZs |
| Rolling deploy | min 100%, max 200% | The new task must be healthy before the old one stops, so 1 task still has zero downtime |
| Circuit breaker | on, with rollback | A release whose tasks keep failing goes back to the last working revision by itself |
| Health check | `/healthz` every 10s, healthy after 2, unhealthy after 3 | Includes a DB ping (ADR-012); a task is in rotation ~20s after start |
| Grace period | 30s | Ignore health checks while the task boots |
| Deregistration delay | 30s (default 300s) | API calls take milliseconds; 300s would only slow every deploy |
| `StopTimeout` | 30s | SIGTERM, then SIGKILL after 30s; the API drains in 20s (ADR-013) |
| Secrets | `secrets` field: `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` from the DB secret's JSON keys; `JWT_SECRET` from its own secret | Values never appear in the template, the task definition or the console. The app only reads env vars |
| Roles | execution role only; no task role | ECS itself pulls the image, reads the 2 secrets and writes logs. The Go code never calls AWS, so it gets no AWS permissions |
| Logs | `awslogs` to `/ecs/spendly`, 7 days | Cost (ADR-022) |
| Container Insights | off | Extra metrics are billed; ALB metrics and logs are enough here |

**One-off tasks:** `release.sh migrate|seed` copy the service's task definition into the `spendly-migrate` family with the new image tag (ADR-028), then call `aws ecs run-task` with a command override (`/app/migrate`). They get the same secrets, network and logs as the API, wait for the task to stop, print its logs, and fail if the exit code is not 0.

## ADR-031: Uploading the SPA to the S3 website

**Bucket** ([infra/app.yaml](../infra/app.yaml)):
- `WebsiteConfiguration`: index document `index.html`, error document `index.html` (React Router handles unknown paths).
- **Bucket policy:** `s3:GetObject` for `Principal: "*"` on `bucket/*`. No `s3:ListBucket`, so nobody can list the files.
- **Block Public Access:** `BlockPublicPolicy` and `RestrictPublicBuckets` are off, so the policy above can be public. `BlockPublicAcls` and `IgnorePublicAcls` stay on: access comes from the policy only, never from per-object ACLs.

**Upload** (`release.sh web`, the cache rules from ADR-017):
1. `npm ci`, then `npm run build` with `VITE_API_URL=<ApiUrl output>`. Vite writes the URL into the JS.
2. `assets/*` (hashed names): `Cache-Control: public, max-age=31536000, immutable`.
3. Other files (`hero.jpg`): one-day cache.
4. `index.html` **last**, with `no-cache`, so it never references assets that are not uploaded yet.

**Why no `--delete`:** a user who still has the previous `index.html` open keeps loading the previous hashed assets. They are a few hundred KB, and deleting the stack removes them (`stack.sh app down` empties the bucket first, since S3 cannot delete a non-empty bucket).

## ADR-032: CI/CD with GitHub Actions and OIDC

**Decision:**
- **One pipeline per push to `main`** ([.github/workflows/deploy.yml](../.github/workflows/deploy.yml)): `backend-ci` and `web-ci` run as reusable workflows, and the `deploy` job starts only when both pass.
- **The deploy job runs the same scripts as a person:** `release.sh image` → `release.sh migrate` → `stack.sh app up` → `release.sh web`. There is one way to release, tested by hand first.
- **AWS sign-in through OIDC** ([infra/cicd.yaml](../infra/cicd.yaml)): GitHub gives each job a signed token; AWS STS trades it for 1-hour credentials of the role `spendly-github-deploy`. No access key exists anywhere.
- **The role trusts one repo and one GitHub environment:** `sub = repo:duynvm23451@156512370/Spendly@1475135822:environment:production`, `aud = sts.amazonaws.com`. The repo uses GitHub's *immutable subject* format, which adds the owner and repo IDs: a repo deleted and re-created under the same name gets a new ID and is refused. The `production` environment only accepts the `main` branch (GitHub setting), so a pull request or another branch cannot deploy.
- **If the stacks are down** (between sessions, ADR-022), the job notices and skips the release instead of failing.
- **Concurrency:** one deploy at a time; a newer push waits instead of cancelling, because a deploy stopped between migrate and rollout is worse than a queue.

**"CI deploys code, people change infrastructure":**
- The role can push to the `spendly` ECR repository, update the `spendly-app` stack, register and deregister task definitions, update the `api` service, run the migrate task, pass only the ECS execution role (and only to ECS), read the migrate logs, and upload to the web bucket (no delete).
- It cannot create or change an ALB, a security group, an IAM role or a database. A commit that changes those parts of `app.yaml` fails in CI, and a person applies it with `./infra/stack.sh app up` after reading the change set.
- That keeps a leaked or misused pipeline to the blast radius of "deploy a different image", which the circuit breaker and a git revert can undo.

**What the first runs taught (least privilege is found, not guessed):**
- **The `sub` claim format:** this repo uses GitHub's immutable subject (`repo:owner@<id>/name@<id>:...`), not the `repo:owner/name:...` most guides show. Read it with `gh api repos/<owner>/<repo>/actions/oidc/customization/sub` instead of assuming.
- **CloudFormation acts with the caller's permissions**, and it also *reads* resources that do not change, to resolve `!GetAtt` and Outputs: `iam:GetRole` for `ExecutionRole.Arn`, `elasticloadbalancing:DescribeLoadBalancers` for `LoadBalancer.DNSName`. Each missing read surfaced as `AccessDenied`, and each time the stack rolled back on its own with the old tasks still serving. The policy grew by exactly those read-only actions.

**The `cicd` stack is created once and kept:**
- IAM roles and OIDC providers cost nothing, and there can be only one GitHub OIDC provider per account.
- It does **not** import from the base stack (the ECR ARN is built from its name), so the per-session `base down` is never blocked by it.

**Rejected:**
- **An IAM user with access keys in GitHub secrets:** long-lived keys that must be rotated and can leak from logs or forks. OIDC credentials expire after one hour.
- **Trusting `repo:<repo>:*`:** any branch, tag or pull request workflow could deploy.
- **`AdministratorAccess` or `PowerUserAccess` for the role:** simpler, but a compromised workflow could do anything in the account.
- **A CloudFormation service role:** lets the pipeline change any resource through CloudFormation. It also makes the app stack depend on that role for deletion. The narrow role above is enough for releases.
- **Deploying with `aws ecs update-service` directly:** fast, but CloudFormation would no longer know which image runs, and the next `stack.sh app up` would roll it back.
