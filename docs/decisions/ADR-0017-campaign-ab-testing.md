# ADR 0017: Campaign A/B testing

Status: Accepted
Date: 2026-11-21

## Decision

- Recipients are assigned by a SHA-256 hash of campaign and contact, so assignment is deterministic across retries and replicas. The test cohort is a configurable share of the audience, split by variant weights. Everyone else is held back.
- A delayed job (`campaign:{id}:ab-decide`) computes read, click, reply or conversion rate per variant. It needs at least 30 delivered per variant, otherwise it flags the result lowSample. Ties are broken by read rate, then by variant key. A two proportion z test p value is reported as a hint, not a gate.
- When autoSendWinner is on, the holdout is released as `batch-{n}-winner` jobs. Otherwise a person chooses through the manual winner endpoint. The winner claim is idempotent.
- The scheduler reconciles lost decision jobs. Pause and cancel apply to the holdout as to any batch.
- Campaign starts take a per organization PostgreSQL advisory lock around the monthly limit check, so concurrent starts cannot exceed the plan.

## Consequences

Holdout recipients keep a null variant key, so test statistics stay clean. Only the top two variants are compared for significance, with no correction for comparing several at once.
