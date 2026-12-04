import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeSignature, verifyWebhookSignature } from './signature.service';

const SECRET = 'whsec_test_9f8a7b6c5d4e3f2a1b0c';

const SAMPLE_PAYLOAD = JSON.stringify({
  event: 'payment.captured',
  eventId: 'evt_20261204_001',
  data: {
    orderId: 'ord_987654',
    customerEmail: 'customer@example.com',
    amount: 49900,
    currency: 'INR',
  },
});

describe('HMAC-SHA256 Webhook Signature Verification', () => {
  it('accepts a valid signature within the 5-minute replay window', () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = computeSignature(SECRET, timestamp, SAMPLE_PAYLOAD);

    const result = verifyWebhookSignature({
      secret: SECRET,
      timestampHeader: timestamp,
      signatureHeader: signature,
      rawBody: SAMPLE_PAYLOAD,
    });

    assert.equal(result.valid, true);
  });

  it('rejects a tampered payload even if only 1 digit changes (49900 -> 49901)', () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = computeSignature(SECRET, timestamp, SAMPLE_PAYLOAD);
    const tamperedBody = SAMPLE_PAYLOAD.replace('49900', '49901');

    const result = verifyWebhookSignature({
      secret: SECRET,
      timestampHeader: timestamp,
      signatureHeader: signature,
      rawBody: tamperedBody,
    });

    assert.equal(result.valid, false);
    assert.equal(result.reason, 'Invalid webhook signature');
  });

  it('rejects a replay attack older than 5 minutes (360 seconds old)', () => {
    const expiredTimestamp = String(Math.floor(Date.now() / 1000) - 360);
    const signature = computeSignature(SECRET, expiredTimestamp, SAMPLE_PAYLOAD);

    const result = verifyWebhookSignature({
      secret: SECRET,
      timestampHeader: expiredTimestamp,
      signatureHeader: signature,
      rawBody: SAMPLE_PAYLOAD,
    });

    assert.equal(result.valid, false);
    // assert.equal(result.reason, 'Timestamp outside 5-minute replay window');
    assert.match(result.reason ?? '', /replay window/i);
  });

  it('rejects a signature signed with the wrong secret', () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const wrongSignature = computeSignature('whsec_wrong_secret', timestamp, SAMPLE_PAYLOAD);

    const result = verifyWebhookSignature({
      secret: SECRET,
      timestampHeader: timestamp,
      signatureHeader: wrongSignature,
      rawBody: SAMPLE_PAYLOAD,
    });

    assert.equal(result.valid, false);
    assert.equal(result.reason, 'Invalid webhook signature');
  });

  it('rejects requests with missing signature or timestamp headers', () => {
    const result = verifyWebhookSignature({
      secret: SECRET,
      rawBody: SAMPLE_PAYLOAD,
    });

    assert.equal(result.valid, false);
    assert.match(result.reason ?? '', /Missing/);
  });
});