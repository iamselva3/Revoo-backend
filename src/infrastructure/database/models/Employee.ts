import mongoose, { Schema, Document } from 'mongoose';

export interface IEmployeeDocument extends Document {
  fullName: string;
  employeeCode: string;
  phone: string;
  email: string;
  state: string;
  district: string;
  assignedPincodes: string[];
  role: 'PICKUP_PARTNER' | 'FIELD_INSPECTOR' | 'LOGISTICS_LEAD';
  groupName: string;
  status: 'ACTIVE' | 'ON_DUTY' | 'LEAVE' | 'INACTIVE';
  vehicleType: 'BIKE' | 'EV_SCOOTER' | 'VAN';
  completedPickups: number;
  rating: number;
  /** Partner app (genietn.in/partner): sign in with the phone number and a PIN the admin sets. */
  partnerAccessEnabled?: boolean;
  partnerPinHash?: string;
  partnerPinEncrypted?: string;
  partnerFailedAttempts?: number;
  partnerLockedUntil?: Date;
  partnerLastLoginAt?: Date;
  partnerTokenVersion?: number;
  createdAt: Date;
  updatedAt: Date;
}

const EmployeeSchema = new Schema<IEmployeeDocument>(
  {
    fullName: { type: String, required: true, trim: true },
    employeeCode: { type: String, required: true, unique: true, uppercase: true, trim: true },
    phone: { type: String, required: true, trim: true },
    email: { type: String, default: '', lowercase: true, trim: true },
    state: { type: String, required: true, default: 'Tamil Nadu', trim: true },
    district: { type: String, required: true, trim: true, index: true },
    assignedPincodes: [{ type: String, trim: true, index: true }],
    role: {
      type: String,
      enum: ['PICKUP_PARTNER', 'FIELD_INSPECTOR', 'LOGISTICS_LEAD'],
      default: 'PICKUP_PARTNER',
    },
    groupName: { type: String, default: 'District Flying Squad', trim: true },
    status: {
      type: String,
      enum: ['ACTIVE', 'ON_DUTY', 'LEAVE', 'INACTIVE'],
      default: 'ACTIVE',
      index: true,
    },
    vehicleType: {
      type: String,
      enum: ['BIKE', 'EV_SCOOTER', 'VAN'],
      default: 'BIKE',
    },
    completedPickups: { type: Number, default: 0 },
    rating: { type: Number, default: 4.8 },
    partnerAccessEnabled: { type: Boolean, default: false },
    partnerPinHash: { type: String, select: false },
    partnerPinEncrypted: { type: String, select: false },
    partnerFailedAttempts: { type: Number, default: 0, select: false },
    partnerLockedUntil: { type: Date, select: false },
    partnerLastLoginAt: { type: Date },
    partnerTokenVersion: { type: Number, default: 0, select: false },
  },
  { timestamps: true }
);

EmployeeSchema.index({ district: 1, status: 1 });
EmployeeSchema.index({ assignedPincodes: 1 });

export const EmployeeModel = mongoose.model<IEmployeeDocument>('Employee', EmployeeSchema);

