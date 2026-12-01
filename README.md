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
docs/                 guideline.md (local -> AWS -> destroy), decisions.md (ADRs), explain.md (index EXPLAIN)
docker-compose.yml    full local stack
```

## Quick start

```bash
docker compose up -d --build          # MySQL 8.4 -> migrate -> seed -> API on :8080
cd web && npm install && npm run dev  # http://localhost:5173
```

Log in with `demo@spendly.local` / `demo-password-123` (pre-filled).

Everything else, from local development to deploying on AWS and tearing it down, is in **[docs/guideline.md](docs/guideline.md)**:

| Topic | Section |
|---|---|
| Run locally, configuration, tests, troubleshooting | [Run locally](docs/guideline.md#run-locally) |
| REST API | [API](docs/guideline.md#api) |
| GitHub Actions and OIDC | [CI/CD](docs/guideline.md#cicd) |
| Create the stacks, release, verify, demo mode | [Deploy to AWS](docs/guideline.md#deploy-to-aws) |
| Delete everything and check nothing is billed | [Destroy](docs/guideline.md#destroy) |

## Documentation

- [docs/guideline.md](docs/guideline.md): run locally, deploy to AWS, destroy.
- [docs/decisions.md](docs/decisions.md): every design decision, with the alternatives that were rejected.
- [docs/explain.md](docs/explain.md): `EXPLAIN` before and after adding the monthly-report index. Rows read dropped from 100k to 3k, and query time from ~164 ms to ~2.6 ms.
