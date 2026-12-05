<p align="center">
    <img src="./public/banner.png" alt="HookRelay Banner" width="760" />
</p>

# HookRelay — Webhook Ingestion & Dead-Letter Replay Engine

A production-structured webhook proxy built with **Node.js, Fastify, TypeScript, MongoDB Atlas, and Docker**. HookRelay verifies incoming HMAC-SHA256 signatures against exact raw bytes, blocks replay attacks, deduplicates retries via idempotency keys, delivers downstream webhooks with exponential backoff, and provides Dead-Letter Queue (DLQ) inspection and one-click replay.

- **Live Interactive API Docs (Swagger):** https://hookrelay-be.onrender.com/docs
- **Live Health Check:** https://hookrelay-be.onrender.com/health

*(Hosted on Render's free tier — the first request after inactivity may take ~30–50 seconds to cold-start.)*

---

## Architecture

```mermaid
flowchart LR
  Provider[Webhook Provider] -->|HMAC-SHA256 + Timestamp| Ingest[Fastify Ingest API]
  Ingest -->|Unique Endpoint + Idempotency Key| DB[(MongoDB Atlas + 14d TTL)]
  DB -->|Poll Due Events every 5s| Worker[Exponential Backoff Worker]
  Worker -->|2xx OK| Delivered[Status: delivered]
  Worker -->|Non-2xx / 5s Timeout| Retry[Status: retrying 10s -> 20s -> 40s]
  Retry -->|Max Retries Exhausted| DLQ[Status: dead_letter]
  DLQ -->|POST /api/events/:id/replay| Worker
```

---

## Core Engineering Highlights

- **Raw-Body HMAC-SHA256 Verification:** Custom Fastify content-type parser preserves exact raw JSON bytes for constant-time `crypto.timingSafeEqual` verification, paired with a 5-minute replay-attack window.
- **Idempotency Deduplication:** Compound unique index on `(endpointKey, idempotencyKey)` acknowledges duplicate deliveries with `200 OK` without double-processing.
- **Exponential Backoff & Dead-Letter Replay:** Background delivery worker retries failed targets with `2^attempt * 5s` delays and a 5-second `AbortSignal.timeout`, moving exhausted events to `dead_letter` for manual replay.
- **MongoDB TTL & Aggregation Metrics:** 14-day TTL auto-expiration on `WebhookEvent` logs plus a `/api/events/stats` aggregation pipeline for status breakdowns and average latency.
- **Containerized & CI-Verified:** Multi-stage Alpine `Dockerfile`, Pino structured JSON logging, automated `node:test` security suite, and GitHub Actions CI.

---

## API Endpoints

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | API uptime and MongoDB connection status |
| `POST` | `/api/endpoints` | Register a webhook target and generate a `whsec_` signing secret |
| `GET` | `/api/endpoints` | List endpoints (with masked signing secrets) |
| `POST` | `/api/endpoints/:endpointKey/sign-test` | Generate valid HMAC-SHA256 test headers for any JSON payload |
| `POST` | `/ingest/:endpointKey` | Verify signature, deduplicate, and accept a webhook (`202 Accepted`) |
| `GET` | `/api/events` | Inspect events (filter by `?status=delivered\|retrying\|dead_letter`) |
| `GET` | `/api/events/stats` | MongoDB aggregation metrics (counts by status + avg latency) |
| `POST` | `/api/events/:eventId/replay` | Re-queue a dead-letter event for immediate redelivery |
| `POST` | `/test-receiver` | Built-in mock receiver (`?fail=true` simulates HTTP 500 outages) |

---

## How to Test Live (Zero Setup via Swagger UI)

Open **https://hookrelay-be.onrender.com/docs** and run these two quick scenarios:

### 1. Happy Path (Verified Ingestion → Auto-Delivery)
1. Call **`POST /api/endpoints`** with:
   ```json
   {
     "name": "Order Service (Healthy)",
     "targetUrl": "https://hookrelay-be.onrender.com/test-receiver",
     "maxRetries": 3
   }
   ```
   Copy the returned **`endpointKey`** (e.g., `ep_...`).

2. Call **`POST /api/endpoints/{endpointKey}/sign-test`** with this exact single-line JSON body:
   ```json
   {"event":"payment.captured","orderId":"ord_1001","amount":49900,"currency":"INR"}
   ```
   Copy `x-hookrelay-timestamp`, `x-hookrelay-signature`, and `x-idempotency-key` from `headersToSend`.

3. Call **`POST /ingest/{endpointKey}`** with those 3 headers and the **exact same single-line JSON body**:
   - **1st call:** returns `202 Accepted` (`duplicate: false`).
   - **2nd call (same headers):** returns `200 OK` (`duplicate: true`) — idempotency verified.
   - **3rd call (change `49900` to `49901`):** returns `401 Invalid webhook signature` — HMAC verified.

4. Wait 5 seconds, then call **`GET /api/events?status=delivered`** to confirm delivery and latency (`durationMs`).

### 2. Outage Simulation → Exponential Backoff → Dead-Letter Replay
1. Call **`POST /api/endpoints`** with `targetUrl` set to **`https://hookrelay-be.onrender.com/test-receiver?fail=true`** and `"maxRetries": 2`.
2. Sign and ingest:
   ```json
   {"event":"invoice.payment_failed","invoiceId":"inv_2002","amount":19900,"currency":"INR"}
   ```
3. Wait ~15–20 seconds while the worker retries with exponential backoff, then call **`GET /api/events?status=dead_letter`** and copy the event's `_id`.
4. Call **`POST /api/events/{eventId}/replay`** with that `_id` to re-queue it immediately, then check **`GET /api/events/stats`** to view aggregated status counts and average delivery latency.

---

## Local Setup & Running Tests

```bash
git clone https://github.com/Harshil185/hookrelay-be.git
cd hookrelay-be
npm install
cp .env.example .env
# Add your MongoDB Atlas MONGO_URI in .env

# Run the automated HMAC & replay-attack test suite
npm test

# Start development server with pretty Pino logs
npm run dev
```

### Run with Docker

```bash
docker build -t hookrelay-be .
docker run -p 4001:4001 --env-file .env hookrelay-be
```
