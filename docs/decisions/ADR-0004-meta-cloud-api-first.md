# ADR 0004: Official Meta Cloud API first; unofficial adapters isolated

Status: Accepted
Date: 2026-11-08

## Context

Businesses expect reliable, policy compliant WhatsApp messaging. Open source WhatsApp Web bridges (Evolution API, Baileys) are useful for research but violate WhatsApp terms for commercial messaging, carry account ban risk and have restrictive or unclear licensing for SaaS embedding.

## Decision

The Meta WhatsApp Business Platform Cloud API is the production connector. A provider interface abstracts all connectivity. An Evolution API adapter exists only as an isolated skeleton with a documented risk assessment; it is never presented as equivalent to the official API and is disabled by default.

## Alternatives considered

- Building on Evolution API as the core: fast start, unacceptable compliance and licensing risk.
- Supporting both equally: confuses customers and splits engineering effort.

## Consequences

- Embedded Signup and Tech Provider onboarding become product requirements.
- Template approval, quality ratings and messaging limits are first class concepts in the data model.
- Swapping or adding providers (SMS, Instagram) follows the same interface.

## Update 2026-11-09

Meta Embedded Signup is implemented. The Evolution adapter is now a working REST adapter, but it stays disabled unless `EVOLUTION_ENABLED=true`, channel creation requires an explicit `acknowledgeUnofficial` flag, and every such channel is labelled unofficial in API responses.
