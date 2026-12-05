import { FastifyBaseLogger } from "fastify";
import { IWebhookEvent, WebhookEvent } from "../models/webhook-event.model";
import { Endpoint } from "../models/endpoint.model";
import { computeSignature } from "../services/signature.service";

// Exponential backoff: 10s -> 20s -> 40s (fast enough to demo live in interviews)
function getBackoffMs(attemptNumber: number): number {
  return Math.pow(2, attemptNumber) * 5_000;
}

async function deliverEvent(
  event: IWebhookEvent,
  log: FastifyBaseLogger,
): Promise<void> {
  const endpoint = await Endpoint.findById(event.endpointId).lean();

  if (!endpoint || !endpoint.isActive) {
    ((event.status = "dead_letter"), (event.nextRetryAt = null));
    event.lastError = "Target endpoint missing or inactive";
    await event.save();
    return;
  }

  const attemptNumber = event.attemptCount + 1;
  const rawBody = JSON.stringify(event.payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = computeSignature(
    endpoint.signingSecret,
    timestamp,
    rawBody,
  );

  const startedAt = Date.now();
  let statusCode: number | undefined;
  let errorMsg: string | undefined;
  let succeeded = false;

  try {
    const response = await fetch(endpoint.targetUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-hookrelay-event-id": String(event._id),
        "x-hookrelay-attempt": String(attemptNumber),
        "x-hookrelay-timestamp": timestamp,
        "x-hookrelay-signature": signature,
      },
      body: rawBody,
      signal: AbortSignal.timeout(5000), // 5-second timeout gurad
    });

    statusCode = response.status;
    if (response.ok) {
      succeeded = true;
    } else {
      errorMsg = `Downstream returned HTTP ${response.status}`;
    }
  } catch (err: unknown) {
    errorMsg = err instanceof Error ? err.message : "Network error";
  }

  const durationMs = Date.now() - startedAt;

  event.attemptCount = attemptNumber;
  event.attempts.push({
    attemptNumber,
    statusCode,
    durationMs,
    error: errorMsg,
    attemptedAt: new Date(),
  });

  if (succeeded) {
    event.status = "delivered";
    event.nextRetryAt = null;
    event.lastError = null;
    log.info(
      { eventId: event._id, statusCode, durationMs },
      "Webhook delivered",
    );
  } else if (attemptNumber >= event.maxRetries) {
    event.status = "dead_letter";
    event.nextRetryAt = null;
    event.lastError = errorMsg ?? "Max retries exceeded";
    log.warn(
      { eventId: event._id, attemptNumber, errorMsg },
      "Moved webhook to dead_letter",
    );
  } else {
    const delayMs = getBackoffMs(attemptNumber);
    event.status = "retrying";
    event.nextRetryAt = new Date(Date.now() + delayMs);
    event.lastError = errorMsg ?? "Delivery failed";
    log.warn(
      {
        eventId: event._id,
        attemptNumber,
        retryInSec: delayMs / 1000,
        errorMsg,
      },
      "Scheduled webhook retry",
    );
  }

  await event.save();
}

export function startDeliveryWorker(
  log: FastifyBaseLogger,
  intervalMs = 5000,
): () => void {
  let isProcessing = false;

  const tick = async () => {
    if (isProcessing) return;
    isProcessing = true;
    try {
      const dueEvents = await WebhookEvent.find({
        status: { $in: ["pending", "retrying"] },
        nextRetryAt: { $lte: new Date() },
      })
        .sort({ nextRetryAt: 1 })
        .limit(10);

      for (const event of dueEvents) {
        await deliverEvent(event, log);
      }
    } catch (err) {
      log.error(err, "Delivery worker tick error");
    } finally {
      isProcessing = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  log.info({ intervalMs }, "HookRelay delivery worker started");

  return () => {
    clearInterval(timer);
    log.info("HookRelay delivery worker stopped");
  };
}
