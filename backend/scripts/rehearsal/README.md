# Business day rehearsal

A rerunnable end to end rehearsal of one working day of a WhatsApp Communication Engine customer. It starts the real
API and worker processes, then drives them over HTTP exactly as a business and its customers would:
the customer side of WhatsApp is played through the MOCK provider's webhook routes, so every inbound
message, status update and outbound send goes through the real queues, processors and listeners.

Unlike the e2e suites, nothing is stubbed and no module is tested in isolation. Each step asserts an
outcome that depends on several modules working together (for example, a resolved conversation
triggering a CSAT survey that the customer answers through an inbound webhook).

## What it covers

1. Onboarding: owner sign up with an organization, email verification with the dev token,
   `/auth/me`, inviting and onboarding a support agent, role check, MFA enrolment with a TOTP code
   computed by the script (RFC 6238) and a login through the MFA challenge.
2. Channel and templates: a MOCK WhatsApp channel and two templates (a body with `{{1}}` plus a URL
   button, and one with quick reply buttons), both APPROVED.
3. Contacts: manual contacts, a multipart CSV import of 20 contacts polled to COMPLETED, tags, a
   segment by tag whose preview count matches, an opt out that lands on the suppression list and
   blocks sends.
4. Inbox: business hours, CSAT and a keyword auto reply; customers write in; assignment; an agent
   reply reaching ACCEPTED; the price auto reply; resolution; the CSAT survey answered with an
   interactive reply; the conversation staying RESOLVED; inbox metrics and the CSAT summary. Then
   realtime: the agent connects a Socket.IO client to the `/inbox` namespace, a customer writes in
   and `message.created` and `conversation.updated` must arrive within 10 seconds. Those events
   are produced in the worker and relayed by the API through Redis, so this proves cross process
   delivery. A socket with an invalid token must be refused.
5. Campaigns: a segment campaign with a personalised template and a tracked URL button, delivered
   and read statuses through the status webhook, a browser click on the short link, campaign stats,
   an A/B test with a manually chosen winner releasing the holdout, and a `not_read` retarget.
6. Automation: a published `message.received` workflow with a text condition and a reply, both
   branches checked through executions, and the `order_confirmation` library template installed as
   a draft that validates.
7. AI agent: a TEXT knowledge source indexed to READY, a mock provider agent, the playground, an AI
   reply on a live conversation with its AiRun recorded, and a human handover.
8. Growth and developer platform: an entry link redirecting to wa.me with its QR SVG, a website
   widget and its script, a scoped API key (listing, out of scope denial, idempotent send) and a
   signed webhook delivery to a local receiver whose signature is verified with the secret.
9. Business: billing subscription and usage meters, analytics overview, the campaign funnel, the
   CSV export, the audit trail, a privacy export and a privacy erasure.
10. Tenancy: a second organization cannot read the first one's contact, conversation or campaign,
    cannot switch into it with the organization header, and an API key stays in its organization.

## How to run it

Prerequisites: Node 22, pnpm, a local PostgreSQL reachable with `createdb` and `psql`, and Redis on
`localhost:6379`. From `backend/`:

```
scripts/rehearsal/run.sh            # build only when dist is missing
scripts/rehearsal/run.sh --build    # rebuild first
scripts/rehearsal/run.sh --fresh    # drop and recreate the rehearsal database first
scripts/rehearsal/run.sh --serve    # only start the processes, for debugging
```

`run.sh` creates the `whatsapp_communication_engine_rehearsal` database when it is missing, sets its timezone to UTC,
applies migrations, clears the `wcerehearsal` Redis namespace, starts the API on port 3095 and the
worker (metrics on 9475), waits for `/health/ready`, runs `main.mjs`, stops both processes on exit
and exits with the scenario's exit code. Process logs go to `scripts/rehearsal/.logs/`.

Both processes run with `NODE_ENV=test`. Outbound webhooks may only target a private address such
as the script's `127.0.0.1` receiver when `NODE_ENV` is `test` and `WEBHOOK_ALLOW_PRIVATE_TARGETS`
is `true` (see `src/modules/developer-api/webhook-target.policy.ts`), and the check runs in both the
API (subscription validation) and the worker (delivery). Every setting that matters is exported by
`run.sh`, so the values in `.env.test` and `.env` do not change the outcome. Nothing calls Meta,
an AI provider or any other external service: the channel is MOCK and the AI and embeddings
providers are `mock`.

While debugging, the scenario can be pointed at an already running stack:

```
REHEARSAL_BASE_URL=http://localhost:3095 node scripts/rehearsal/main.mjs
REHEARSAL_ONLY=5,6 node scripts/rehearsal/main.mjs   # chapters 1 to 3 plus the listed ones
```

## Reading the output

Every step prints one line: `PASS` or `FAIL`, the step id (chapter.step), its name and its
duration. A failing step adds the reason, the request and status that failed and the response
body, or the last value a wait observed. Steps inside a chapter build on each other, so after the
first failure the rest of that chapter is printed as `SKIP`; later chapters still run.

The run ends with a summary table per chapter, the totals and the list of steps that did not pass,
followed by a read only database snapshot of the rehearsal organization (taken with
`default_transaction_read_only`). The exit code is 0 only when every step passed.

Asynchronous effects (imports, sends, webhooks, executions, indexing, AI runs) are polled with a
30 second timeout per wait.

## Files

- `run.sh`: environment, database, build, process lifecycle.
- `main.mjs`: chapter order and shared state.
- `lib/http.mjs`: fetch based client, sessions (bearer token, organization header, API key), checks.
- `lib/wait.mjs`: polling with timeouts.
- `lib/report.mjs`: step lines, chapter skipping and the summary table.
- `lib/totp.mjs`: RFC 6238 codes for the MFA steps.
- `lib/whatsapp.mjs`: the customer side of WhatsApp through the mock webhook routes.
- `lib/webhook-receiver.mjs`: local HTTP receiver and signature verification.
- `lib/db-summary.mjs`: the read only snapshot.
- `chapters/*.mjs`: one file per chapter (chapters 4, 5 and 8 are split in two files).
