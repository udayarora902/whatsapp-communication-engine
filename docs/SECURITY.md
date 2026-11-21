# Security Model

Security is a release requirement. This document lists the controls that exist in the codebase, where they live, and the threat scenarios the test suite covers.

## Authentication

- Passwords hashed with argon2id (`HashingService`). Minimum length 10, maximum 128.
- Access tokens: JWT, 15 minute lifetime, signed with `JWT_ACCESS_SECRET`.
- Refresh tokens: JWT, 30 day lifetime, stored as SHA-256 hashes in `refresh_sessions`, rotated on every refresh. Reuse of a rotated token revokes the whole token family (`TokenService.rotate`).
- Password reset and email verification tokens are random, hashed at rest, single use and time limited.
- Google sign-in verifies the ID token with Google and checks the audience.
- Login and registration endpoints are rate limited (`@Throttle`).
- Multi-factor authentication: TOTP (RFC 6238) implemented with node crypto, secrets encrypted at rest, ten hashed single-use recovery codes, reuse of a code within its window rejected through Redis. Login returns an MFA challenge token when MFA is on. Organizations can require MFA for every member (`settings.security.requireMfa`).
- Account lockout: after `MAX_FAILED_LOGINS` failures the account locks for `LOCKOUT_MINUTES` (423 `ACCOUNT_LOCKED`). Unknown emails still run a dummy argon2 verification so timing does not reveal accounts. Lockout does not revoke existing sessions, so an attacker cannot log a real user out.
- Access tokens carry their session id and issue time. They are rejected after a password change or when their session is revoked. Users can list and revoke sessions.
- Verification, password reset and invitation links are emailed. Raw tokens appear in responses only when `EXPOSE_DEV_TOKENS` is true, which production configuration refuses.

## Authorization

- Permissions are strings in `src/modules/rbac/permissions.catalog.ts`. System roles map to permission sets in `system-roles.ts`. Custom roles choose any subset.
- `PermissionsGuard` enforces `@RequirePermissions` on every handler. Handlers without the decorator are reachable by any active member of the organization, so sensitive handlers always declare permissions.
- Platform administrators (`users.isPlatformAdmin`) bypass permission checks and have operator endpoints under `/api/v1/admin` to suspend organizations and lock users; their actions are audit logged like everyone else.
- API keys can be restricted to IPv4 and IPv6 addresses or CIDR ranges and rotated in place.
- API keys carry scopes drawn from `API_KEY_SCOPES`, which excludes billing, members, roles, security and API key management. Routes must opt in with `@AllowApiKey()`.
- Business rule checks that a decorator cannot express (agent visibility in the inbox, campaign approval separation) live in services and use `AuthorizationService`.

## Tenant isolation

- `AuthGuard` resolves the organization from the `x-organization-id` header and refuses requests from non-members (403).
- All tenant tables carry `organizationId`; services never query by id alone.
- Storage keys are prefixed with the organization id and checked before serving.
- Redis keys for caches, locks and counters include the organization id where the data is tenant specific.
- End-to-end tests include cross-tenant access attempts for every domain.
- PostgreSQL Row Level Security (opt in with `RLS_ENABLED=true`): every tenant table has a forced `tenant_isolation` policy and requests run with `app.organization_id` set through a Prisma query extension. Workers and crons run without a tenant and are not restricted. Production must connect as a role without superuser or BYPASSRLS, otherwise the policies are ignored.

## Input handling

- Global `ValidationPipe` with `whitelist` and `forbidNonWhitelisted`: undeclared fields are rejected (mass assignment protection).
- Phone numbers are normalised to E.164 before storage.
- Template rendering uses Handlebars with escaping disabled only because the output is WhatsApp text, never HTML.
- Raw SQL is only built with `Prisma.sql` parameters.

## Outbound requests and SSRF

- `HttpClientService` is the only HTTP client. Tenant supplied URLs (webhooks, integrations, knowledge sources, workflow HTTP actions, AI tools) are fetched with `enforcePublicTarget: true`, which blocks non-HTTPS schemes, localhost, private, link-local and metadata addresses after DNS resolution.
- Responses from tenant endpoints are size capped before storage.

## Secrets and credentials

- Provider access tokens, integration credentials, webhook secrets and AI tool secrets are encrypted with AES-256-GCM (`EncryptionService`) using `ENCRYPTION_KEY`, with key versioning for rotation.
- Secrets never appear in API responses. API key and webhook secrets are shown once at creation.
- pino redacts authorization headers, cookies, signatures, passwords and token fields. Audit metadata is scrubbed of sensitive keys.

## Webhooks

- Inbound Meta webhooks: HMAC SHA-256 of the raw body with the app secret, constant time comparison.
- Inbound connector webhooks: provider specific signature schemes, each with unit tests, timestamp tolerance where applicable.
- Outbound webhooks: `t=,v1=` HMAC SHA-256 signature over timestamp and body with a per subscription secret; receivers are told to reject old timestamps.

## Transport and headers

- Helmet security headers, `x-powered-by` disabled, trust proxy enabled for correct client IPs behind a load balancer.
- CORS limited to configured origins and an explicit header allowlist.
- CSRF does not apply: no cookie based sessions.

## Auditability

- `audit_logs` records who did what to which resource with IP and user agent for authentication events, organization and member changes, roles, API keys, channels, campaigns, workflows, integrations and billing.
- Request ids are returned on every error response and logged with every request.

## Threat scenarios covered by tests

| Scenario | Test |
| --- | --- |
| IDOR across tenants | every domain e2e suite requests another tenant's resource and expects 404 or 403 |
| Broken function level authorization | support agent cannot reach API keys, audit logs, billing |
| Refresh token replay | `auth.e2e-spec.ts` |
| API key scope escalation | API key on a user-only route is rejected with `API_KEY_NOT_ALLOWED` |
| Webhook spoofing | wrong signature returns 401 in messaging and integrations suites |
| Mass assignment | validation rejects unknown fields globally |
| Queue duplication | processors re-run on the same job without duplicate sends |
| Unauthorized AI tool execution | tool permissions and schema validation unit tests |

## Privacy and retention

- Contact data export (JSON archive with a signed download link) and erasure (anonymize the contact, redact message content, delete media, keep the number on the suppression list) through `/api/v1/privacy`.
- A daily retention job deletes expired operational data in batches; organizations can shorten or extend message retention.
- AI agents can mask emails, phone numbers and card numbers before text reaches a model provider, and all untrusted text is delimited in prompts to resist prompt injection.

## Production configuration guard

The app refuses to boot in production with placeholder JWT secrets, a missing or short `ENCRYPTION_KEY`, default Meta secrets, or `EXPOSE_DEV_TOKENS=true`.

## Single sign on and agencies

- OIDC (PKCE, nonce, JWKS verification) and SAML 2.0 (restricted parser, exclusive C14N, RSA-SHA256, wrapping and replay defences) with DNS verified domains and optional enforcement. Tokens reach the browser only through a one time code bound to the login state.
- Agency staff reach client organizations only through capped, audited implicit access that never includes organization deletion.
- Platform admin routes require MFA, a 10 minute step up bound to the session, and optionally an allowlisted IP (`PLATFORM_ADMIN_ALLOWED_IPS`).
- Only platform admins can enable the unofficial WhatsApp adapter for an organization.

## Public growth endpoints

Short links, click to chat links and the widget are public by design. They never reveal tenant ids, store IPs only as salted hashes, restrict widget CORS to configured origins, rate limit opt ins per IP and per widget, and escape every setting rendered into JavaScript.

## Roadmap

- Secrets manager integration in production.
- WAF and DDoS protection at the edge.
