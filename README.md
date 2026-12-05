<p align="center">
    <img src="./public/banner.png" alt="HookRelay Banner" width="760" />
</p>

# HookRelay — Webhook Ingestion & Dead-Letter Replay Engine

A reliable webhook proxy built with **Node.js, Fastify, TypeScript, MongoDB Atlas, and Docker** that verifies HMAC-SHA256 signatures, blocks replay attacks, deduplicates retries, delivers with exponential backoff, and supports Dead-Letter Queue (DLQ) inspection and replay.

- **Live Swagger Docs:** `https://hookrelay-be.onrender.com/docs`
- **Health Check:** `https://hookrelay-be.onrender.com/health`

## Architecture

```mermaid
flowchart LR
  Provider[Webhook Provider] -->|HMAC-SHA256 + Timestamp| Ingest[Fastify Ingest API]
  Ingest -->|Idempotency Check| DB[(MongoDB Atlas + 14d TTL)]
  DB -->|Poll Due Events| Worker[Exponential Backoff Worker]
  Worker -->|2xx OK| Delivered[Status: delivered]
  Worker -->|Max Retries Hit| DLQ[Dead-Letter Queue]
  DLQ -->|POST /api/events/:id/replay| Worker