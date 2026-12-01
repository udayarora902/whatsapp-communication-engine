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
- Consolidated agency billing, certificate rollover and SAML single logout were follow ups; see the addendum.

## Addendum (2026-12-01): certificate rollover, single logout and agency billing

- A SAML connection trusts a list of IdP certificates (`idpCertificates`, up to five). The older single `idpCertificate` is still accepted and stored as the first entry. Supplying `idpCertificates` replaces the trusted set, so a rollover is: add the new certificate next to the old one, wait until the IdP signs with the new key, then save only the new one.
- A signature is accepted when it verifies against any unexpired certificate. Structure, algorithms and digest are checked once by the same strict verifier; only the final RSA check is tried per key. Expired certificates are rejected when saved and ignored at verification once they lapse; when none is left the login fails with `CERTIFICATE_EXPIRED`. Bare public keys carry no validity period and never expire.
- `GET /api/v1/sso/connections/:id` lists each certificate with its fingerprint and end date, and `warnings` names certificates that expire within 30 days or have expired.
- SP initiated single logout: `POST /api/v1/auth/sso/saml/:connectionId/logout` (authenticated, only for a user with an identity on that connection) revokes the current session family first, so the user is signed out locally even if the IdP never answers. When the connection has `idpSloUrl` it returns a Redirect binding URL with a deflated, unsigned LogoutRequest naming the stored NameID; the request id is kept in Redis for 10 minutes.
- `POST /api/v1/auth/sso/saml/:connectionId/slo` (public) accepts the IdP LogoutResponse over the POST binding. The whole response must be signed and is verified with the same verifier and certificate set; issuer, destination and `InResponseTo` must match an outstanding request, which is consumed once. The browser is redirected to `/sso/logged-out` with a status or an error code. IdP initiated LogoutRequests are not supported.
- SP metadata lists `SingleLogoutService` only when `idpSloUrl` is configured.
- Agencies get a read only consolidated billing view (`GET /api/v1/agency/billing?period=YYYY-MM`): plan, subscription status, usage per meter with limits and open or paid invoice totals per client, plus agency totals. It uses grouped queries over all client ids, never one query per client, and changes no payment state.

