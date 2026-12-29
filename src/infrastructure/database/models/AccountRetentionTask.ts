import mongoose, { Schema } from 'mongoose';

// Durable work items survive the customer account. They contain references for restricted
// fulfillment and erasure work, never account credentials or contact details.
const schema = new Schema({
  _id: { type: String, required: true },
  booking: { type: Schema.Types.ObjectId },
  reason: { type: String, enum: ['FULFILLMENT', 'EVIDENCE', 'TRANSACTION_REVIEW'], required: true },
  evidence: { type: [String], default: undefined },
}, { timestamps: true });

export const AccountRetentionTaskModel = mongoose.model('AccountRetentionTask', schema);
