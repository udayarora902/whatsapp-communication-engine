# Zero cost staging

A staging environment built only from free tiers, for demos and testing with the free Meta test number. It is not production: free services sleep, pause or cap usage.

## Stack

| Piece | Service | Free tier limit that matters |
| --- | --- | --- |
| API with embedded worker | Render web service (`render.yaml`, `EMBED_WORKER=true`) | Sleeps after 15 minutes idle; the first request (or Meta webhook) waits about a minute while it wakes. Meta retries webhooks, so no message is lost. |
| Frontend | Render web service (same blueprint), or Vercel Hobby | Vercel Hobby is for non commercial use. |
| PostgreSQL | Supabase free | Pauses after a week without activity; includes pgvector. Use the pooler URL (port 6543, `pgbouncer=true`) as `DATABASE_URL` and the direct URL as `DIRECT_URL`. |
| Redis | Redis Cloud free (30 MB) | Use Redis Cloud rather than Upstash free: BullMQ polls continuously and would exhaust a per command quota. |
| Object storage | Cloudflare R2 | 10 GB; set `S3_ENDPOINT` to the account endpoint and `S3_REGION=auto`. |
| Email | Brevo free | 300 emails a day through `SMTP_URL=smtp://user:key@smtp-relay.brevo.com:587`. |

## Steps

1. Create the Supabase project, Redis Cloud database, R2 bucket and Brevo SMTP key. Note each connection value.
2. Connect the repository in Render and apply `render.yaml`. Enter every `sync: false` value in the dashboard. Generate `ENCRYPTION_KEY` with `openssl rand -base64 32` and keep a copy outside Render; losing it makes stored credentials unreadable.
3. Set `APP_URL` to the API URL, `FRONTEND_URL` and `CORS_ORIGINS` to the web URL, and the web service's `NEXT_PUBLIC_API_URL` and `API_INTERNAL_URL` to the API URL.
4. Run `pnpm db:enable-pgvector` once against Supabase from your machine (`backend/scripts/pgvector/README.md`) and set `VECTOR_STORE=pgvector`.
5. In the Meta app, point the WhatsApp webhook at `https://<api>/api/v1/webhooks/whatsapp/meta` with the generated verify token (see `docs/TESTING_GUIDE.md`, stage 3).
6. Check `https://<api>/health/ready` and sign up on the web URL.

## Limits to remember

- One process does everything, so a slow job delays API responses under load. Production runs API and worker separately (`Dockerfile`, `deploy/k8s`).
- The production configuration guard applies: real secrets are required or the API refuses to start.
- The database role from Supabase is not a superuser, so `RLS_ENABLED=true` works there.
