import Fastify, { FastifyInstance } from "fastify";
import helmet from "@fastify/helmet";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { getDbStatus } from "./config/db";
import { endpointRoutes } from "./routes/endpoint.routes";
import { ingestRoutes } from "./routes/ingest.routes";
import { eventRoutes } from "./routes/event.routes";
import fs from "fs";
import path from "path";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: string;
  }
}

export async function buildApp(): Promise<FastifyInstance> {
  const isDev = process.env.NODE_ENV !== "production";

  const app = Fastify({
    logger: isDev
      ? {
          transport: {
            target: "pino-pretty",
            options: { colorize: true, translateTime: "HH:MM:ss" },
          },
        }
      : true,
  });

  // Preserve exact raw JSON string for HMAC-SHA256 signature verification
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (req, body, done) => {
      const raw = typeof body === "string" ? body : body.toString("utf8");
      req.rawBody = raw;
      try {
        const json = raw.length ? JSON.parse(raw) : {};
        done(null, json);
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  // Register routes and plugins here
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors);

  await app.register(swagger, {
    openapi: {
      info: {
        title: "HookRelay API",
        description:
          "Reliable webhook ingestion proxy with HMAC-SHA256 signature verification, idempotency deduplication, exponential backoff retries, and dead-letter replay.",
        version: "1.0.0",
      },
    },
  });

  const logoPath = path.join(process.cwd(), "public", "logo-icon.png");
  const logoBuffer = fs.existsSync(logoPath) ? fs.readFileSync(logoPath) : null;

  await app.register(swaggerUi, {
    routePrefix: "/docs",
    ...(logoBuffer
      ? {
          logo: {
            type: "image/png",
            content: logoBuffer,
            href: "/docs",
          },
          theme: {
            title: "HookRelay API Docs",
            favicon: [
              {
                filename: "favicon.png",
                rel: "icon",
                sizes: "32x32",
                type: "image/png",
                content: logoBuffer,
              },
            ],
          },
        }
      : {
          theme: { title: "HookRelay API Docs" },
        }),
  });

  app.get("/", async (_req, reply) => {
    return reply.redirect("/docs");
  });

  app.get("/health", async (_req, reply) => {
    const dbStatus = getDbStatus();
    const isHealthy = dbStatus === "connected";
    return reply.status(isHealthy ? 200 : 503).send({
      status: isHealthy ? "ok" : "error",
      dbStatus,
      upTime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  await app.register(endpointRoutes);
  await app.register(ingestRoutes);
  await app.register(eventRoutes);

  return app;
}
