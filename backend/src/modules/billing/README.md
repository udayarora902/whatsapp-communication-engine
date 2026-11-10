# Billing

Plans, subscriptions, invoices, the usage ledger and payment provider webhooks.

## Scope boundary

Platform subscription billing is strictly separate from WhatsApp conversation charges. This module
never computes or stores Meta conversation costs. The usage ledger counts volumes only (messages,
AI runs, API requests, tokens) so the product can enforce plan limits and show usage; what Meta
charges the tenant for conversations is between the tenant and Meta.

## Plans

The catalog lives in `plans.catalog.ts` and is applied by `prisma/seed.ts` and by
`BillingService.ensurePlansSeeded()` on module init (both upsert by key, so they are idempotent).
Limits are stored as JSON and always read through `readPlanLimits`, which fills defaults.

## Subscriptions

Organizations are created without a subscription. The first billing read, usage record or limit check
calls `BillingService.ensureSubscription`, which creates a TRIALING subscription on the starter plan.

Plan changes: upgrades apply immediately with a fresh period and an OPEN invoice when the plan is paid.
Downgrades of an ACTIVE or PAST_DUE subscription are scheduled for the period rollover; the pending
change is stored in `Organization.settings.billing.pendingChange` because `Subscription` has no
metadata column (see `org-settings.ts`, the merge is done in SQL). Trials and inactive subscriptions
have no paid period to protect, so any change applies immediately.

Trial expiry: a trial that ends without a paid invoice moves the organization to the free plan as
ACTIVE so the workspace keeps working within free limits. A trial that already produced a paid invoice
becomes ACTIVE on its plan.

## Usage ledger

`UsageService.record` appends a `UsageLedgerEntry` (never updated or deleted), honours
`idempotencyKey` through the unique constraint, increments a Redis counter
`usage:{orgId}:{meter}:{period}` (40 day TTL) and emits `billing.usage_threshold` notifications once
per threshold (80 and 100 percent) per period. `assertWithinLimit` throws
`USAGE_LIMIT_EXCEEDED` (402) for monthly meters and `SUBSCRIPTION_INACTIVE` (402) for expired trials
and cancelled or expired subscriptions. `getUsageSummary` recomputes totals from the ledger and
refreshes the Redis counters.

## Entity limits

Other domains call `BillingService.assertEntityLimit(orgId, 'contacts' | 'members' | 'channels' |
'workflows', currentCount)` before creating one more of that entity. It throws
`PLAN_LIMIT_EXCEEDED` (402). Enterprise is never limited.

## Payments

`payments/payment-provider.interface.ts` defines the provider abstraction. `MockPaymentProvider` is
enabled outside production, `RazorpayPaymentProvider` and `StripePaymentProvider` are enabled only when
their keys exist in the environment (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
`RAZORPAY_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`). Webhooks arrive at
`POST /api/v1/billing/webhooks/:provider`, are verified by signature and normalized to
`subscription.activated`, `invoice.paid`, `invoice.payment_failed`, `subscription.cancelled`.

## Cron

`BillingCron.runDaily` (02:15 UTC, distributed lock `billing:daily`) expires trials, rolls periods
(cancelling or invoicing) and sends monthly usage summaries on the first day of the month.

Webhook replay protection: every normalized event with an id is claimed in
`processed_webhook_events` (source plus externalEventId, unique) before it is applied. A duplicate
returns 200 with `duplicates: 1` and no side effects; a failed apply releases the claim so the
provider retry is processed. Razorpay ids come from `x-razorpay-event-id`.

## Dunning and trials

`billing.trialEndBehavior` (`TRIAL_END_BEHAVIOR`) picks what an unpaid trial becomes:
`downgrade_free` (default) or `expire` (status EXPIRED). The first failed payment stores
`settings.billing.pastDueSince`; the daily cron expires PAST_DUE subscriptions older than
`billing.pastDueGraceDays` and notifies the owner. Usage enforcement already blocks EXPIRED.

## Invoices, proration and GST

`invoicing/invoice-lines.ts` builds plan invoices: plan fee, an optional proration credit for the
unused whole days of an ACTIVE paid period (mid period upgrades), then 18 percent GST on the
subtotal. Buyers in `PLATFORM_STATE` (default KA) get CGST 9 plus SGST 9, others IGST 18; the state
and GSTIN live in `settings.billing.state` and `settings.billing.gstin` and are set through
`PUT /api/v1/billing/tax-details`. Only INR invoices carry GST. Checkout charges the invoice total.
`GET /api/v1/billing/invoices/:id/html` renders a printable invoice (seller from
`PLATFORM_LEGAL_NAME` and `PLATFORM_GSTIN`).

## Count limits

`assertLimitWithCount` caches entity counts for 30 seconds while a tenant is below 90 percent of a
limit and recounts exactly near it. Contacts (create, inbound creation, restore, CSV import),
workflows (create, duplicate, publish, resume) and `campaignsPerMonth` (start and scheduled start)
are enforced by their domains.
