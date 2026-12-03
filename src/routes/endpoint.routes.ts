import { FastifyInstance } from "fastify";
import z, { properties } from "zod";
import crypto from "crypto";
import { Endpoint } from "../models/endpoint.model";
import { computeSignature } from "../services/signature.service";

const createEndpointSchema = z.object({
  name: z
    .string()
    .min(2, "Name is required")
    .max(80, "Name must be less than 80 characters"),
  targetUrl: z
    .string()
    .url("targetUrl must be a valid URL")
    .refine(
      (u) => u.startsWith("http://") || u.startsWith("https://"),
      "targetUrl must start with http:// or https://",
    ),
  maxRetries: z
    .number()
    .int()
    .min(1)
    .max(5, "maxRetries must be at most 5")
    .optional(),
});

export async function endpointRoutes(app: FastifyInstance): Promise<void> {
  // POST /api/endpoints - Register a new webhook endpoint
  app.post(
    "/api/endpoints",
    {
      schema: {
        tags: ["Endpoints"],
        summary: "Register a webhook endpoint and generate a signing secret",
        description:
          "Registers a new webhook endpoint with the provided name, target URL, and optional maxRetries.",
        body: {
          type: "object",
          required: ["name", "targetUrl"],
          properties: {
            name: { type: "string", example: "Stripe Billing Hook" },
            targetUrl: {
              type: "string",
              format: "uri",
              example: "http://localhost:4001/test-receiver",
            },
            maxRetries: { type: "number", minimum: 1, maximum: 5, example: 3 },
          },
        },
      },
    },
    async (req, reply) => {
      const parsed = createEndpointSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply
          .status(400)
          .send({ error: "Validation failed", details: parsed.error.issues });
      }

      const endpointKey = `ep_${crypto.randomBytes(6).toString("hex")}`;
      const signingSecret = `whsec_${crypto.randomBytes(16).toString("hex")}`;

      const endpoint = await Endpoint.create({
        endpointKey,
        name: parsed.data.name,
        targetUrl: parsed.data.targetUrl,
        signingSecret,
        maxRetries: parsed.data.maxRetries ?? 3,
      });

      return reply.code(201).send({
        endpointKey: endpoint.endpointKey,
        name: endpoint.name,
        targetUrl: endpoint.targetUrl,
        signingSecret: endpoint.signingSecret, // Returned in full only on creation
        maxRetries: endpoint.maxRetries,
        ingestPath: `/ingest/${endpoint.endpointKey}`,
      });
    },
  );

  // GET /api/endpoints - List registered endpoints (with masked secrets)
  app.get(
    "/api/endpoints",
    {
      schema: {
        tags: ["Endpoints"],
        summary: "List all registered webhook endpoints",
      },
    },
    async () => {
      const endpoints = await Endpoint.find().sort({ createdAt: -1 }).lean();
      return endpoints.map((ep) => ({
        endpointKey: ep.endpointKey,
        name: ep.name,
        targetUrl: ep.targetUrl,
        signingSecret: `${ep.signingSecret.slice(0, 10)}...`,
        maxRetries: ep.maxRetries,
        isActive: ep.isActive,
        createdAt: ep.createdAt,
      }));
    },
  );

  // POST /api/endpoints/:endpointKey/sign-test - Helper to generate valid HMAC header for testing
  app.post<{ Params: { endpointKey: string } }>(
    "/api/endpoints/:endpointKey/sign-test",
    {
      schema: {
        tags: ["Endpoints"],
        summary:
          "'Generate valid HMAC-SHA256 headers for a sample payload (for Swagger/Postman testing)",
        params: {
          type: "object",
          properties: { endpointKey: { type: "string" } },
        },
        body: {
          type: "object",
          additionalProperties: true,
          example: {
            event: "payment.succeeded",
            amount: 49900,
            currency: "INR",
          },
        },
      },
    },
    async (req, reply) => {
      const endpoint = await Endpoint.findOne({
        endpointKey: req.params.endpointKey,
      }).lean();
      if (!endpoint) {
        return reply.code(404).send({ error: "Endpoint not found" });
      }

      const rawBody =
        (req as typeof req & { rawBody?: string }).rawBody ??
        JSON.stringify(req.body ?? {});
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = computeSignature(
        endpoint.signingSecret,
        timestamp,
        rawBody,
      );

      return {
        headersToSend: {
          "x-hookrelay-timestamp": timestamp,
          "x-hookrelay-signature": signature,
          "x-idempotency-key": `evt_${crypto.randomBytes(6).toString("hex")}`,
        },
        rawBodyUsed: rawBody,
      };
    },
  );
}
