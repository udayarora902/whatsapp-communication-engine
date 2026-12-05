# Contributing

## Setup

Follow the getting started steps in the [README](README.md). You need Node.js 22, pnpm, PostgreSQL and Redis running locally.

## Workflow

1. Create a branch from `main`.
2. Make a focused change. Keep unrelated refactors out of it.
3. Add or update tests for every behaviour change and every bug fix. A bug fix needs a test that fails without the fix.
4. Run the checks below and make sure they pass.
5. Write a commit message in the imperative mood that says what changed and why.

## Checks

```bash
cd backend && pnpm typecheck && pnpm lint && pnpm check:lines && pnpm test && pnpm test:e2e
cd frontend && pnpm typecheck && pnpm lint && pnpm check:lines && E2E_RUN=web e2e/stack.sh
```

## Code rules

The full list is in [docs/CONVENTIONS.md](docs/CONVENTIONS.md). The ones reviewers check first:

- No file over 300 lines. `pnpm check:lines` enforces it.
- Every query is scoped to the caller's organization. Every endpoint declares the permission it needs.
- Slow or external work goes through a queue, never inline in a request.
- Queue processors and webhook handlers must be idempotent.
- Comments explain why, not what. No emojis.
- Schema changes go through a Prisma migration and must be safe to deploy before the code that uses them.

## Architecture decisions

Significant design changes need a decision record in [docs/decisions](docs/decisions/README.md). Copy the format of the existing records.

## Security issues

Do not open a public issue for a vulnerability. Follow [SECURITY.md](SECURITY.md).
