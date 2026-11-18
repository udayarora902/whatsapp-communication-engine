# Load tests

k6 scenarios for the platform's hot paths: agent reads (inbox, contacts, analytics), API message sends and inbound webhook ingestion. Thresholds encode the SLOs from the PRD (P95 below 300 ms for ordinary API calls, under 1 percent errors). Everything runs against the mock WhatsApp provider, so no external account is touched.

## Prerequisites

- k6 (`brew install k6`)
- A running API and worker built from this repository. Use a dedicated database: the setup step registers a tenant and creates contacts.
- Raise the per IP throttle for the API under test, because every virtual user comes from one machine:

```
THROTTLE_LIMIT_PER_MINUTE=100000 LOG_LEVEL=warn pnpm start
pnpm start:worker
```

## Run

```
k6 run load-tests/k6/main.js
RATE=50 DURATION=3m CONTACTS=200 k6 run load-tests/k6/main.js
BASE_URL=https://staging.example.com k6 run load-tests/k6/main.js
```

`RATE` is read requests per second; sends and webhooks run at half that rate each. k6 exits non zero when a threshold fails, so the script can gate a release pipeline.

## Reading results

- `http_req_duration{scenario:...}` P95 and P99 against the thresholds.
- `http_req_failed` must stay below 1 percent.
- Queue depth during the run is visible on `/metrics` (`whatsapp_communication_engine_queue_jobs`), which shows whether workers keep up with ingestion.

Results of each run go into `load-tests/results/` as dated markdown files.
