# Frontend

Next.js App Router application for WhatsApp Communication Engine. It talks to the NestJS API in `../backend`.

## Run

```
cp .env.example .env.local          # NEXT_PUBLIC_API_URL points at the API
pnpm install
pnpm dev                            # http://localhost:3001 (the API allows this origin by default)
```

## Checks

```
pnpm typecheck && pnpm lint && pnpm check:lines
pnpm build
E2E_RUN=web e2e/stack.sh            # real backend + production build + Playwright
E2E_RUN=web e2e/stack.sh e2e/auth.spec.ts
pnpm api:types                      # regenerate API types from a running backend (/docs-json)
```

`e2e/stack.sh` starts an isolated API and worker on its own database, Redis namespace and ports, builds this app into `.next-e2e-<run>`, runs Playwright and cleans up. Give parallel runs different `E2E_RUN`, `E2E_API_PORT`, `E2E_WEB_PORT`, `E2E_METRICS_PORT` and `E2E_REDIS_DB` values.

## Structure

```
src/app/(auth)/        sign in, register, MFA, SSO completion, password reset, invitations
src/app/(app)/<area>/  authenticated routes, one folder per product area
src/app/session/       route handlers that keep the refresh token in an httpOnly cookie
src/features/<area>/   components, hooks and API calls owned by one area
src/components/ui/     shared primitives (button, field, table, dialog, sheet, boxed listing, states)
src/components/shell/  rail, top bar, app shell
src/lib/api/           typed client (openapi-fetch over generated schema.d.ts) and apiFetch
src/lib/auth/          token store, auth context (user, workspace, permissions)
e2e/                   Playwright specs, helpers, stack script
```

## Rules

- Design: read `../PRODUCT.md` and `../.impeccable/surfaces/frontend.md`. Tokens live in `src/app/globals.css`. Use the shared primitives; standard controls only. The boxed listing is reserved for things that need a person now.
- Security: never store tokens in localStorage. The access token is in memory, the refresh token in an httpOnly cookie. Every list and action is permission gated with `useAuth().can(...)`, and the API enforces it again.
- Data: TanStack Query for server state, keyed by area and parameters. Filters, sort and page live in the URL (`useUrlState`). Mutations invalidate the queries they change.
- States: every data view handles loading (skeletons), empty (with the next action), error (retry), forbidden and offline. Forms validate with Zod before submit, disable while pending, and show server errors next to the form.
- Files stay under 300 lines (`pnpm check:lines`). No emojis. Comments explain why.
