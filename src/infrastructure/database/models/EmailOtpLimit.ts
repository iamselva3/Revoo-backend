import mongoose, { Schema, Document } from 'mongoose';

export interface IEmailOtpLimitDocument extends Document {
  email: string;
  requestCount: number;
  windowStartedAt: Date;
  lockedUntil?: Date | null;
  expiresAt: Date;
}

/**
 * Tracks email sign-in OTP sends per address so clicking "Send code" more than 3 times
 * within 24 hours locks that email for 24 hours (protects customer inboxes and Resend quota).
 */
const EmailOtpLimitSchema = new Schema<IEmailOtpLimitDocument>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    requestCount: { type: Number, default: 0 },
    windowStartedAt: { type: Date, required: true },
    lockedUntil: { type: Date, default: null },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { timestamps: true }
);

export const EmailOtpLimitModel = mongoose.model<IEmailOtpLimitDocument>('EmailOtpLimit', EmailOtpLimitSchema);
