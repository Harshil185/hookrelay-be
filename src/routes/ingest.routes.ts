import { FastifyInstance } from "fastify";
import { properties, trim } from "zod";
import { Endpoint } from "../models/endpoint.model";
import { verifyWebhookSignature } from "../services/signature.service";
import { WebhookEvent } from "../models/webhook-event.model";

export async function ingestRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Params: { endpointKey: string } }>(
    "/ingest/:endpointKey",
    {
      schema: {
        tags: ["Ingestion"],
        summary:
          "'Ingest a signed webhook event with replay protection and idempotency",
        params: {
          type: "object",
          properties: { endpointKey: { type: "string" } },
        },
        headers: {
          type: "object",
          properties: {
            "x-hookrelay-timestamp": { type: "string" },
            "x-hookrelay-signature": { type: "string" },
            "x-idempotency-key": { type: "string" },
          },
        },
        body: {
          type: "object",
          additionalProperties: true,
          examples: [{
            event: "payment.succeeded",
            amount: 49900,
            currency: "INR",
          }],
        },
      },
    },
    async (req, reply) => {
      const { endpointKey } = req.params;
      const endpoint = await Endpoint.findOne({
        endpointKey,
        isActive: true,
      }).lean();

      if (!endpoint) {
        return reply
          .code(404)
          .send({ error: "Active webhook endpoint not found" });
      }

      const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});
      const timestampHeader = req.headers["x-hookrelay-timestamp"] as
        | string
        | undefined;
      const signatureHeader = req.headers["x-hookrelay-signature"] as
        | string
        | undefined;

      const check = verifyWebhookSignature({
        secret: endpoint.signingSecret,
        timestampHeader,
        signatureHeader,
        rawBody,
      });

      if (!check.valid) {
        req.log.warn(
          { endpointKey, reason: check.reason },
          "Rejected webhook signature",
        );
        return reply.code(401).send({ error: check.reason });
      }

      const idempotencyKey =
        (req.headers["x-idempotency-key"] as string | undefined)?.trim() ||
        signatureHeader!;

      const payload = (
        req.body && typeof req.body === "object" ? req.body : {}
      ) as Record<string, unknown>;
      const eventType =
        typeof payload.event === "string" ? payload.event : "webhook.event";

      try {
        const event = await WebhookEvent.create({
          endpointId: endpoint._id,
          endpointKey: endpoint.endpointKey,
          idempotencyKey,
          eventType,
          headers: {
            "content-type": String(
              req.headers["content-type"] ?? "application/json",
            ),
            "user-agent": String(req.headers["user-agent"] ?? "unknown"),
          },
          payload,
          status: "pending",
          maxRetries: endpoint.maxRetries,
          nextRetryAt: new Date(),
        });

        return reply.code(202).send({
          eventId: event._id,
          status: event.status,
          duplicate: false,
        });
      } catch (err: unknown) {
        // Duplicate (endpointKey + idempotencyKey) -> acknowledge cleanly with 200 OK
        if (
          typeof err === "object" &&
          err !== null &&
          "code" in err &&
          (err as { code?: number }).code === 11000
        ) {
          req.log.info(
            { endpointKey, idempotencyKey },
            "Duplicate webhook ignored",
          );
          return reply.code(200).send({
            duplicate: true,
            message: "Event already ingested (idempotency key matched)",
          });
        }
        throw err;
      }
    },
  );
}
