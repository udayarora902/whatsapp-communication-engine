# ADR 0013: Privacy requests and data retention

Status: Accepted
Date: 2026-11-09

## Context

Customers in India (DPDP Act) and the EU (GDPR) must be able to obtain and erase their data, and an engagement platform accumulates large volumes of operational data.

## Decision

- Export and erasure are asynchronous `DataRequest` rows processed on the `privacy` queue and are idempotent.
- Erasure anonymizes rather than deletes the contact row so foreign keys and aggregate analytics stay valid, redacts message content, deletes media, and keeps the original number on the suppression list so the business never messages that person again (legal basis documented in the erasure service).
- A daily retention job deletes expired operational data in batches of 5000 with per-organization message retention overrides.

## Consequences

- Analytics counts survive erasure; content does not.
- Retention windows are configuration, not code.
