import Fastify, { FastifyInstance } from "fastify";
import helmet from "@fastify/helmet";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import swaggerUi from '@fastify/swagger-ui';
import { getDbStatus } from "./config/db";

export async function buildApp(): Promise<FastifyInstance> {
  const isDev = process.env.NODE_ENV === "development";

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

  // Register routes and plugins here
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors);

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'HookRelay API',
        description:
          'Reliable webhook ingestion proxy with HMAC-SHA256 signature verification, idempotency deduplication, exponential backoff retries, and dead-letter replay.',
        version: '1.0.0',
      },
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
  });

  app.get('/', async (_req, reply) => {
    return reply.redirect('/docs');
  });

  app.get('/health', async (_req, reply) => {
    const dbStatus = getDbStatus();
    const isHealthy = dbStatus === 'connected';
    return reply.status(isHealthy ? 200 : 503).send({
      status: isHealthy ? 'ok' : 'error',
      dbStatus,
      upTime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  return app;
}
