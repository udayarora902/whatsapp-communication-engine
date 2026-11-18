# Evolution provider (unofficial, disabled by default)

This folder holds the adapter for Evolution API v2, an open source gateway that drives WhatsApp
through the consumer or business app protocol (Baileys) rather than through the official WhatsApp
Cloud API.

## Status

`EvolutionProvider` implements the `MessagingProvider` interface against the Evolution REST API:
instance create (returns the first QR code), connect (QR code as base64), connectionState, logout and
delete, sendText, sendMedia, sendWhatsAppAudio, sendSticker, sendLocation, media download through
`chat/getBase64FromMediaMessage`, and webhook parsing of `MESSAGES_UPSERT`, `MESSAGES_UPDATE` and
`CONNECTION_UPDATE`. Templates, interactive and rich messages (buttons, lists, CTA URL, products,
catalogs, flows, reactions, contacts) are not supported: the enqueue capability check rejects them
with 422 `CAPABILITY_NOT_SUPPORTED`, and the payload builder fails terminally with the same code if
one ever reaches the adapter.

Operational rules enforced in code:

- The provider is only selectable when `EVOLUTION_ENABLED=true`. Otherwise `POST /v1/channels/evolution`
  returns 403 with code `PROVIDER_DISABLED`, and every adapter call fails with a terminal
  `PROVIDER_DISABLED` provider error, so existing channels stop sending when the flag is turned off.
- The organization must also opt in: `settings.channels.evolutionEnabled` has to be `true` on the
  organization. Platform admins set it through the existing organization settings update
  (`PATCH /api/v1/organizations/:id` with `{ "settings": { "channels": { "evolutionEnabled": true } } }`).
  Without it channel creation and QR pairing return 403 `PROVIDER_DISABLED_FOR_ORGANIZATION` and
  inbound webhooks for the organization's channels are refused with the same code. Note that the
  settings update replaces the whole settings object and is also reachable by tenant owners with
  `org:update`; a platform admin only guard for this key is a follow up.
- `EVOLUTION_BASE_URL` and `EVOLUTION_API_KEY` configure the gateway. The global key is only used for
  instance management; each channel gets its own instance token and webhook secret, stored encrypted
  as provider credentials.
- Creating a channel requires `acknowledgeUnofficial: true` in the request body, which is the in
  product acceptance of the ban risk described below.
- Every EVOLUTION channel carries `capabilities.unofficial = true`, `template = false` and
  `templateManagement = false` in API responses, regardless of what is stored.
- Inbound webhooks arrive at `POST /api/v1/webhooks/whatsapp/evolution/:channelId` and are accepted
  only when the `apikey` header matches the channel webhook secret (constant time comparison).

## Why it is isolated

1. Terms of service and licensing. Unofficial clients operate outside the WhatsApp Business terms.
   Numbers connected this way can be banned without notice, and Meta can pursue businesses that
   automate messaging through unofficial means. Evolution API itself is Apache 2.0, but the
   underlying protocol access is not something Meta licenses.
2. No delivery guarantees. There are no template approvals, no quality ratings, no messaging tiers
   and no official status callbacks. The data model in `channels.prisma` assumes these exist.
3. Compliance. Marketing messages sent through an unofficial channel do not benefit from the opt in
   and category rules the platform enforces for Cloud API channels, which exposes tenants to legal
   risk under local telecom and consumer protection rules.

## Rules for this folder

- Never present EVOLUTION channels as equivalent to the official WhatsApp Business Platform in
  product copy, onboarding flows or sales material.
- The adapter stays behind an explicit platform feature flag, default off, with an in product
  disclaimer that the tenant accepts the ban risk, plus the per organization opt in described above.
- Do not share code paths that rely on Cloud API specific behavior (template status webhooks, quality
  updates) with this adapter. Keep it self contained so removing it is a folder delete.
- Everything in `src/modules/channels/providers/meta-cloud` is the supported path.
