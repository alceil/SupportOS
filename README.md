# SupportOS

A multi-tenant customer support platform with AI agents that work inside explicit permission limits. **Phases 1 and 2 of 16 are built:** the infrastructure, plus accounts, organizations, invitations and roles. See [progress](docs/progress.md).

## Run it

Requires Node 24.11 or later, pnpm 12, and Docker with Compose.

```sh
cp .env.example .env
pnpm install
docker compose up -d --wait
pnpm build:packages
pnpm db:migrate
pnpm dev
```

If Docker is installed only inside WSL, run Compose from PowerShell as `wsl docker compose up -d --wait`. WSL can stop an idle distribution, and Docker with it, so keep a WSL terminal open while you work. If every container restarts at once, that is the likely cause.

| Service           | Address                            |
| ----------------- | ---------------------------------- |
| Dashboard         | http://localhost:3400              |
| Widget            | http://localhost:3401              |
| API docs          | http://localhost:4400/docs         |
| API readiness     | http://localhost:4400/health/ready |
| AI worker         | http://localhost:4410/health/ready |
| Background worker | http://localhost:4420/health/ready |
| RabbitMQ console  | http://localhost:15673             |
| Sent email        | http://localhost:8035              |

Emails are not really delivered in development. Open the address above to find confirmation, reset and invitation links.

All ports are deliberately non-default (PostgreSQL 5434, Redis 6380, RabbitMQ 5673) so SupportOS can run beside other local projects. Change them in `.env`; the two Next.js ports are set in their `package.json`.

## Check it

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration   # needs the containers
pnpm build && pnpm test:e2e   # needs the containers and a browser
```

Integration and browser tests use a separate `supportos_test` database. Browser tests need `pnpm --filter @supportos/dashboard exec playwright install chromium`, or an installed browser named in `PLAYWRIGHT_CHANNEL` (for example `msedge`).

Lint and type checks read the built packages, so run `pnpm build:packages` first on a fresh clone.

## Documentation

- [Architecture and concepts](docs/architecture/overview.md)
- [Identity and tenancy](docs/architecture/identity.md)
- [Roadmap and risks](docs/architecture/roadmap.md)
- [Target data model](docs/database/er-diagram.md)
- [Decisions](docs/decisions)
