import mongoose, { Document, Schema } from 'mongoose';

export type VendorRegistrationStatus = 'NEW' | 'CONTACTED' | 'APPROVED' | 'REJECTED';
export type VendorRegistrationSource = 'WEBSITE' | 'ADMIN';

export interface IVendorRegistrationDocument extends Document {
  name: string;
  phone: string;
  address: string;
  city: string;
  district: string;
  state: string;
  status: VendorRegistrationStatus;
  source: VendorRegistrationSource;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const VendorRegistrationSchema = new Schema<IVendorRegistrationDocument>(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phone: { type: String, required: true, trim: true, index: true },
    address: { type: String, required: true, trim: true, maxlength: 300 },
    city: { type: String, required: true, trim: true, maxlength: 100 },
    district: { type: String, required: true, trim: true, maxlength: 100 },
    state: { type: String, required: true, trim: true, maxlength: 100 },
    status: {
      type: String,
      enum: ['NEW', 'CONTACTED', 'APPROVED', 'REJECTED'],
      default: 'NEW',
      index: true,
    },
    source: {
      type: String,
      enum: ['WEBSITE', 'ADMIN'],
      default: 'WEBSITE',
    },
    notes: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true }
);

VendorRegistrationSchema.index({ createdAt: -1 });

export const VendorRegistrationModel = mongoose.model<IVendorRegistrationDocument>(
  'VendorRegistration',
  VendorRegistrationSchema
);
