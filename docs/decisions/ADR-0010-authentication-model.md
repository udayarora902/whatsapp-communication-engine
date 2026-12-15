# ADR 0010: Authentication model

Status: Accepted
Date: 2026-11-08

## Context

Users log in from a web app; machines call the public API; both must be tenant scoped.

## Decision

- Users: argon2id password hashing, short lived JWT access tokens (15 minutes), long lived refresh tokens stored hashed with rotation on every use, token family revocation on reuse detection, Google sign-in by verifying Google ID tokens server side.
- Organization context comes from a header, not from the token, so one session can switch organizations and permissions are always fresh (membership cached 60 seconds in Redis).
- Machines: API keys with the prefix `wce_live_`, stored as SHA-256 hashes, with explicit scopes drawn from a restricted catalog and per key rate limits. Routes opt in to API key access with `@AllowApiKey()`.
- MFA is a roadmap item; the token model does not need to change for it.

## Consequences

- Stolen refresh tokens are detected on reuse and the whole family is revoked.
- API keys can never reach billing, member or security endpoints.

## Update 2026-11-21

MFA (TOTP with recovery codes), account lockout, session listing and revocation, access token revocation on password change, OIDC and SAML single sign on with domain enforcement, and platform admin step up are implemented. See ADR 0015.
