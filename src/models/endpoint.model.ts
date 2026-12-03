import { Schema, model, Document } from 'mongoose';

export interface IEndpoint extends Document {
  endpointKey: string;
  name: string;
  targetUrl: string;
  signingSecret: string;
  maxRetries: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const endpointSchema = new Schema<IEndpoint>(
  {
    endpointKey: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    targetUrl: { type: String, required: true, trim: true },
    signingSecret: { type: String, required: true },
    maxRetries: { type: Number, default: 3, min: 1, max: 5 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Endpoint = model<IEndpoint>('Endpoint', endpointSchema);
