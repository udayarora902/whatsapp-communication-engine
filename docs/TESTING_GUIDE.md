# Testing Guide

How WhatsApp Communication Engine is tested end to end without customers and without budget. Every stage below costs nothing.

## Stage 1: automated tests (no accounts needed)

Run from `backend/`.

```
pnpm test                                  # unit tests
pnpm test:e2e                              # end-to-end suites against whatsapp_communication_engine_test
scripts/test-e2e-db.sh <suffix> <redis-db> # one isolated database per run
pnpm typecheck && pnpm lint && pnpm check:lines
```

External services are replaced by the mock WhatsApp provider and by contract tests that assert the exact HTTP requests sent to Meta, Shopify, Razorpay, Stripe, Google, OpenAI, Gemini and Anthropic.

## Stage 2: rehearsal and load (no accounts needed)

```
scripts/rehearsal/run.sh --build           # a full business day over HTTP against the real app
k6 run load-tests/k6/main.js               # needs a running API and worker, see load-tests/README.md
```

The rehearsal covers onboarding, channels, contacts, inbox with automations and CSAT, campaigns with A/B tests and tracked links, workflows, AI agents, growth tools, the developer platform, billing, analytics, privacy and tenant isolation. It exits non-zero on any failure.

## Stage 3: real WhatsApp with a free Meta test number

1. At developers.facebook.com create an app of type Business and add the WhatsApp product. Meta provides a free test sender number.
2. In WhatsApp, open API Setup and add up to five recipient numbers (your own phones). Each recipient confirms with a code.
3. Collect the phone number id, the WhatsApp Business Account id, a temporary access token (or a permanent System User token from Business Settings), and the app secret from App settings, then Basic.
4. Put them in `backend/.env`: `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` (any random string you choose).
5. Expose the local API on a public HTTPS address with a free Cloudflare quick tunnel:

```
brew install cloudflared
cloudflared tunnel --url http://localhost:3000
```

6. In the Meta app, open WhatsApp, then Configuration. Set the callback URL to `https://<tunnel-host>/api/v1/webhooks/whatsapp/meta` and the verify token to your value. Subscribe to the `messages` field.
7. Create the channel through `POST /api/v1/channels/meta-cloud` with the ids and token. The test number ships with the approved `hello_world` template.
8. Send a template to your phone, reply from WhatsApp, and watch the conversation, inbox automations and AI agent respond.

Test numbers can only message the verified recipients, which is exactly what testing needs. Service conversations started by the customer are free.

## Stage 4: real commerce flows

- **Shopify:** create a free Partner account at partners.shopify.com and a development store. Create an app with the scopes in `integrations/connectors/shopify/shopify.connector.ts` and set `SHOPIFY_API_KEY` and `SHOPIFY_API_SECRET`. Install it through `GET /api/v1/integrations/oauth/shopify/install?shop=<store>.myshopify.com`, with the tunnel serving the callback. Place test orders with the Bogus Gateway (prepaid) or Cash on Delivery to exercise the COD flows.
- **Razorpay:** sign up, switch the dashboard to Test Mode, create test keys, connect them as a Razorpay integration, and enable the `payment_link.paid` webhook to the tunnel URL. Test mode needs no KYC.
- **Google Sheets:** a Google Cloud project with an OAuth client in testing mode, your Google account as a test user, and `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`.
- **AI:** the mock provider needs nothing. For real replies, a free Gemini key from aistudio.google.com set as `GEMINI_API_KEY`, with the agent's provider set to `gemini`.

## Free staging environment

| Need | Free option |
| --- | --- |
| PostgreSQL | Supabase (provides pgvector) or Neon |
| Redis | Upstash or Redis Cloud free tier |
| Object storage | Cloudflare R2 (`STORAGE_DRIVER=s3`, `S3_ENDPOINT` set to the R2 endpoint) |
| Email | Brevo or Resend free tier through `SMTP_URL` |
| Errors and observability | Sentry free tier; Grafana Cloud free tier for OTLP traces and Prometheus metrics |
| API and worker hosting | Render, Railway or Fly.io starter tiers, two services from the same image |

Remember to set every database to UTC, run migrations from the `migrate` image target, and connect as a role without superuser rights when `RLS_ENABLED=true`.

## Design partners

After stage 4, onboard two or three friendly D2C brands free for a month. Agree on one measurable outcome each (COD confirmation rate, abandoned cart recovery, support response time) and review it weekly.
