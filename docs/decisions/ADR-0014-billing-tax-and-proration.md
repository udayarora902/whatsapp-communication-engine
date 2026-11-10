# ADR 0014: GST, proration and webhook replay protection in billing

Status: Accepted
Date: 2026-11-09

## Decision

- INR invoices charge 18 percent GST: CGST plus SGST when the customer state equals `PLATFORM_STATE`, IGST otherwise. Amounts are integer minor units. Checkout charges the invoice total.
- Mid-period upgrades create a prorated invoice: unused days of the old plan are credited against the new plan. Downgrades take effect at period end.
- Payment webhooks are recorded in `processed_webhook_events` before they are applied, so provider retries have no side effects.
- Trials end by downgrading to the free plan by default (`TRIAL_END_BEHAVIOR=expire` to expire instead). Past due subscriptions expire after `PAST_DUE_GRACE_DAYS`.

## Consequences

Displayed prices are pre-tax; customers see tax on invoices. Tax rules beyond Indian GST need a tax provider later.
