# Developer API

## Versioning

The public API is versioned in the URI: every route lives under `/api/v1/...`. A new major
version (`/api/v2/...`) is introduced only for breaking changes, such as removing a field,
changing a type or changing the meaning of a status. Additive changes (new endpoints, new
optional fields, new webhook event types) ship within the current version, so clients must ignore
unknown fields.

When an endpoint or version is scheduled for removal it starts returning:

- `Deprecation: true` (or the date it became deprecated, per RFC 9745)
- `Sunset: <HTTP date>` (RFC 8594) with the date it stops working, at least 6 months out
- `Link: <https://docs.whatsapp-communication-engine.example/migrations/...>; rel="deprecation"`

A deprecated version keeps working until its sunset date. Webhook payloads follow the same rule:
new event types and fields are additive, and breaking changes to an event's `data` shape ship as a
new event type.

## Webhooks

Subscriptions are managed at `/api/v1/webhooks/subscriptions` with the `webhooks:manage`
permission, which API keys can carry. Each delivery is a POST with a JSON envelope
`{ id, type, createdAt, organizationId, data }` and these headers:

- `X-WhatsApp-Communication-Engine-Event`, `X-WhatsApp-Communication-Engine-Delivery`, `X-WhatsApp-Communication-Engine-Timestamp`
- `X-WhatsApp-Communication-Engine-Signature: t={ts},v1={hex HMAC-SHA256 of "{ts}.{body}" using the secret}`

Failed deliveries are retried after 1m, 5m, 30m, 2h, 6h, 12h, 24h and 24h (8 attempts in all).
After 20 consecutive exhausted deliveries the subscription is disabled and admins are notified.
`GET /api/v1/developer/signature-verification` returns a reference verification snippet.

## Test escape hatch

Webhook targets must be public `https` URLs. The e2e suite receives webhooks on a loopback HTTP
server, so when `NODE_ENV=test` and `WEBHOOK_ALLOW_PRIVATE_TARGETS=true` both URL validation and
the outbound SSRF guard allow private `http` targets. Outside the test environment the flag is
ignored.

## Rate limit headers

Requests authenticated with an API key carry `X-RateLimit-Limit` and `X-RateLimit-Remaining` for
the current one minute window. API key requests are metered into the `API_REQUESTS` usage meter
in per minute batches.

## Envelope version, custom headers and timings

Every envelope carries `schemaVersion` (currently 1); `GET /api/v1/developer/events` documents a full
JSON envelope example per event. Subscriptions accept an optional `headers` map (at most 10, platform
and hop by hop headers rejected). The headers are encrypted together with the signing secret in
`secretCiphertext` as a JSON bundle; legacy plain secrets are read transparently and rewritten on the
next update or rotation. Responses only expose `customHeaderNames`. Each attempt stores its request
duration under a reserved `_delivery` key in the delivery payload; it is stripped before signing and
returned as `durationMs` in delivery logs.
