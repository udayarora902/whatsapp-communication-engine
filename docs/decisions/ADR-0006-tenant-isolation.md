# ADR 0006: Tenant isolation strategy and Row Level Security follow-up

Status: Accepted
Date: 2026-11-08

## Context

Cross-tenant data leakage is the most damaging bug class for a B2B SaaS.

## Decision

Application level isolation now: every tenant table has `organizationId`, `AuthGuard` resolves and verifies the tenant, every query filters on it, storage keys are tenant prefixed, and e2e tests assert cross-tenant access fails. PostgreSQL Row Level Security is a planned second layer: once the database user per request pattern is settled (set `app.organization_id` via `SET LOCAL` inside transactions), policies will be added to every tenant table as defense in depth.

## Alternatives considered

- Schema per tenant: operationally heavy with Prisma and migrations.
- Database per tenant: not justified at this scale.

## Consequences

- Discipline is enforced by conventions and tests today.
- RLS adoption needs no schema change later; only policies and a connection wrapper.

## Update 2026-11-09: Row Level Security implemented

RLS now ships behind `RLS_ENABLED`. Migration `rls_policies` enables and forces a `tenant_isolation` policy on every table with `organizationId`. When a request resolves a tenant, `TenantContextInterceptor` stores it in AsyncLocalStorage and a Prisma query extension runs each operation as a batch of `set_config('app.organization_id', id, true)` plus the query. Without a tenant (workers, crons, public webhooks) the policies are permissive, so RLS is defense in depth for request paths rather than the primary control. Superusers and BYPASSRLS roles ignore policies, so production must connect as a normal role. Tables added later need the same policy.
