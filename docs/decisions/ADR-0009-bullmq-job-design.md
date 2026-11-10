# ADR 0009: BullMQ job design

Status: Accepted
Date: 2026-11-08

## Context

Campaign sends, webhook processing and workflow steps must survive restarts, retries and duplicate deliveries without double sending.

## Decision

- Deterministic job ids wherever a duplicate would be harmful (`message id`, `campaign:{id}:batch:{n}`, `execution:{id}:step:{n}`, `delivery:{id}`).
- Processors check persisted state before acting and are safe to re-run.
- Terminal failures throw `UnrecoverableError`; retryable failures throw ordinary errors and inherit exponential backoff.
- Long waits never hold state in a job. The database holds the state; a delayed job only carries identifiers, and a reconciliation cron re-enqueues lost work.
- Failed jobs are retained for seven days as the dead letter set.

## Consequences

- At least once delivery becomes effectively once from the customer's point of view.
- Queue inspection is possible by id during incidents.
