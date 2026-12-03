import crypto from "crypto";

const REPLAY_WINDOW_SECONDS = 300; // 5 minutes

export function computeSignature(
  secret: string,
  timestamp: string,
  rawBody: string,
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
}

export function verifyWebhookSignature(params: {
  secret: string;
  timestampHeader?: string;
  signatureHeader?: string;
  rawBody: string;
}): { valid: boolean; reason?: string } {
  const { secret, timestampHeader, signatureHeader, rawBody } = params;

  if (!timestampHeader || !signatureHeader) {
    return {
      valid: false,
      reason: "Missing x-hookrelay-timestamp or x-hookrelay-signature header",
    };
  }

  const timestamp = Number(timestampHeader);
  if (!Number.isFinite(timestamp)) {
    return { valid: false, reason: "Invalid timestamp header" };
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - timestamp) > REPLAY_WINDOW_SECONDS) {
    return {
      valid: false,
      reason: "Timestamp is outside the replay window(5-minute)",
    };
  }

  const expected = computeSignature(secret, timestampHeader, rawBody);
  const expectedBuffer = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(signatureHeader.trim(), "utf8");

  if (!expectedBuffer.equals(providedBuf)) {
    return { valid: false, reason: "Invalid webhook signature" };
  }

  // Constant-time comparison to prevent timing attacks
  const match = crypto.timingSafeEqual(expectedBuffer, providedBuf);
  return match
    ? { valid: true }
    : { valid: false, reason: "Invalid webhook signature" };
}
