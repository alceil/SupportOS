# SupportOS

A multi-tenant customer support platform with AI agents that work inside explicit permission limits. **Phase 1 of 16 is built:** the monorepo, five application shells and their infrastructure. See [progress](docs/progress.md).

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

All ports are deliberately non-default (PostgreSQL 5434, Redis 6380, RabbitMQ 5673) so SupportOS can run beside other local projects. Change them in `.env`; the two Next.js ports are set in their `package.json`.

## Check it

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration   # needs the containers running
```

Lint and type checks read the built packages, so run `pnpm build:packages` first on a fresh clone.

## Documentation

- [Architecture and concepts](docs/architecture/overview.md)
- [Roadmap and risks](docs/architecture/roadmap.md)
- [Target data model](docs/database/er-diagram.md)
- [Decisions](docs/decisions)
