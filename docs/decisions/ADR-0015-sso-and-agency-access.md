# ADR 0015: Single sign on and agency access

Status: Accepted
Date: 2026-11-21

## Context

Enterprise customers need identity provider login with enforcement. Agencies need to operate many client organizations without a separate membership in each. Both had to fit the existing schema and could not add OIDC or XML libraries.

## Decision

- OIDC uses the authorization code flow with PKCE (S256). State and nonce are kept in Redis for 10 minutes, the client authenticates with client_secret_post, and ID tokens (RS256 and ES256) are verified against the provider's JWKS with node crypto, allowing 60 seconds of clock skew.
- SAML is service provider initiated: Redirect binding for the request, POST binding for the response. It is verified by an in-house exclusive canonicalization and XML signature implementation, checked against libxml2 output. Comments, DTDs, CDATA, encrypted assertions, other algorithms and identity provider initiated responses are rejected by design. Signature wrapping is blocked: the response must contain exactly one assertion, IDs must be unique, and claims are read only from the verified element.
- Logins are routed by email domains that were verified with a DNS TXT record. A domain can belong to only one connection on the platform. Tokens reach the browser through a 60 second one time code bound to the login state, never in a URL.
- Enforcement blocks password, Google and registration flows for an enforced domain. Platform admins and break glass users listed on the connection are exempt. A connection can choose to trust the identity provider's MFA, which then satisfies that organization's requireMfa policy only.
- Agency members holding agency:manage get implicit access to client organizations. Their permissions are their agency role intersected with the client's cap role (admin by default), and org:delete is never granted. Access is resolved in PrincipalService, audited in the client organization, and ends immediately when the client is detached.
- Platform admin routes require MFA, a step up verification bound to the session within the last 10 minutes, and an optional IP allowlist.

## Consequences

- No new dependencies and no schema change for SSO.
- Some valid but unusual identity provider output is refused; the supported subset is documented in `src/modules/sso/saml`.
- Agency users have no membership row, so features keyed on memberId need agency awareness.
- Consolidated agency billing, certificate rollover and SAML single logout are follow ups.
