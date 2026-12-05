import { FastifyInstance } from "fastify";
import mongoose from "mongoose";
import { WebhookEvent } from "../models/webhook-event.model";

export async function eventRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/events — Inspect webhook events & filter Dead-Letter Queue
  app.get<{
    Querystring: { status?: string; endpointKey?: string; limit?: string };
  }>(
    "/api/events",
    {
      schema: {
        tags: ["Events & DLQ"],
        summary:
          "List webhook events with optional status or endpointKey filter",
        querystring: {
          type: "object",
          properties: {
            status: {
              type: "string",
              enum: ["pending", "delivered", "retrying", "dead_letter"],
            },
            endpointKey: { type: "string" },
            limit: { type: "number", default: 20 },
          },
        },
      },
    },
    async (req) => {
      const filter: Record<string, unknown> = {};
      if (req.query.status) filter.status = req.query.status;
      if (req.query.endpointKey) filter.endpointKey = req.query.endpointKey;

      const limit = Math.min(Number(req.query.limit) || 20, 100);
      return WebhookEvent.find(filter)
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();
    },
  );

  // GET /api/events/stats — MongoDB aggregation metrics
  app.get(
    "/api/events/stats",
    {
      schema: {
        tags: ["Events & DLQ"],
        summary:
          "Get delivery status counts and average latency via MongoDB aggregation",
      },
    },
    async () => {
      const [statusCounts, latencyStats] = await Promise.all([
        WebhookEvent.aggregate([
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ]),
        WebhookEvent.aggregate([
          { $unwind: "$attempts" },
          {
            $group: {
              _id: null,
              totalAttempts: { $sum: 1 },
              avgDurationMs: { $avg: "$attempts.durationMs" },
            },
          },
        ]),
      ]);

      const byStatus: Record<string, number> = {
        pending: 0,
        delivered: 0,
        retrying: 0,
        dead_letter: 0,
      };
      for (const row of statusCounts) {
        byStatus[String(row._id)] = row.count;
      }

      return {
        byStatus,
        totalAttempts: latencyStats[0]?.totalAttempts ?? 0,
        avgDeliveryLatencyMs: Math.round(latencyStats[0]?.avgDurationMs ?? 0),
      };
    },
  );

  // POST /api/events/:eventId/replay — Replay a dead-letter or failed event
  app.post<{ Params: { eventId: string } }>(
    "/api/events/:eventId/replay",
    {
      schema: {
        tags: ["Events & DLQ"],
        summary:
          "Re-queue a dead-letter or failed webhook event for immediate delivery",
        params: {
          type: "object",
          properties: { eventId: { type: "string" } },
        },
      },
    },
    async (req, reply) => {
      const { eventId } = req.params;
      if (!mongoose.isValidObjectId(eventId)) {
        return reply.code(400).send({ error: "Invalid eventId" });
      }

      const event = await WebhookEvent.findByIdAndUpdate(
        eventId,
        {
          $set: {
            status: "pending",
            attemptCount: 0,
            nextRetryAt: new Date(),
            lastError: null,
          },
        },
        { returnDocument: 'after' },
      ).lean();

      if (!event) {
        return reply.code(404).send({ error: "Webhook event not found" });
      }

      return reply.code(202).send({
        message: "Event re-queued for immediate delivery",
        eventId: event._id,
        status: event.status,
      });
    },
  );

  // POST /test-receiver — Built-in mock downstream target for live demos
  app.post<{ Querystring: { fail?: string } }>(
    "/test-receiver",
    {
      schema: {
        tags: ["Demo Receiver"],
        summary:
          "Built-in test target (pass ?fail=true to simulate downstream 500 outages)",
        querystring: {
          type: "object",
          properties: { fail: { type: "string", examples: ["false"] } },
        },
      },
    },
    async (req, reply) => {
      if (req.query.fail === "true") {
        return reply
          .code(500)
          .send({ error: "Simulated downstream service outage" });
      }
      return reply
        .code(200)
        .send({ received: true, at: new Date().toISOString() });
    },
  );
}
