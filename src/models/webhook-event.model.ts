import { Schema, model, Document, Types } from 'mongoose';

export type EventStatus = 'pending' | 'delivered' | 'retrying' | 'dead_letter';

export interface IDeliveryAttempt {
  attemptNumber: number;
  statusCode?: number;
  durationMs: number;
  error?: string;
  attemptedAt: Date;
}

export interface IWebhookEvent extends Document {
  endpointId: Types.ObjectId;
  endpointKey: string;
  idempotencyKey: string;
  eventType: string;
  headers: Record<string, string>;
  payload: Record<string, unknown>;
  status: EventStatus;
  attemptCount: number;
  maxRetries: number;
  nextRetryAt?: Date | null;
  lastError?: string | null;
  attempts: IDeliveryAttempt[];
  createdAt: Date;
  updatedAt: Date;
}

const deliveryAttemptSchema = new Schema<IDeliveryAttempt>(
  {
    attemptNumber: { type: Number, required: true },
    statusCode: { type: Number },
    durationMs: { type: Number, required: true },
    error: { type: String },
    attemptedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const webhookEventSchema = new Schema<IWebhookEvent>(
  {
    endpointId: { type: Schema.Types.ObjectId, ref: 'Endpoint', required: true },
    endpointKey: { type: String, required: true, index: true },
    idempotencyKey: { type: String, required: true },
    eventType: { type: String, default: 'unknown' },
    headers: { type: Schema.Types.Mixed, default: {} },
    payload: { type: Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: ['pending', 'delivered', 'retrying', 'dead_letter'],
      default: 'pending',
    },
    attemptCount: { type: Number, default: 0 },
    maxRetries: { type: Number, default: 3 },
    nextRetryAt: { type: Date, default: null },
    lastError: { type: String, default: null },
    attempts: { type: [deliveryAttemptSchema], default: [] },
  },
  { timestamps: true }
);

// Prevent duplicate processing of the same webhook event per endpoint
webhookEventSchema.index({ endpointKey: 1, idempotencyKey: 1 }, { unique: true });

// Fast polling index for the retry worker
webhookEventSchema.index({ status: 1, nextRetryAt: 1 });

// Auto-expire event logs after 14 days (1,209,600 seconds)
webhookEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 1209600 });

export const WebhookEvent = model<IWebhookEvent>('WebhookEvent', webhookEventSchema);
