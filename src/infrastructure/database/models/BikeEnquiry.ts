import mongoose, { Schema, Document, Types } from 'mongoose';

export type BikeEnquiryStatus = 'NEW' | 'CONTACTED' | 'QUOTED' | 'BOUGHT' | 'CLOSED';

export interface IBikeEnquiryDocument extends Document {
  enquiryNumber: string;
  brandId: Types.ObjectId;
  brandName: string;
  modelId: Types.ObjectId;
  modelName: string;
  purchasedDate: string;
  ownersCount: string;
  vehicleNumber: string;
  rcNumber?: string;
  insuranceDetails?: string;
  kilometersDriven?: string;
  notes?: string;
  customerName: string;
  phone: string;
  email?: string;
  city: string;
  pincode?: string;
  status: BikeEnquiryStatus;
  quotedPrice?: number;
  adminNotes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const BikeEnquirySchema = new Schema<IBikeEnquiryDocument>(
  {
    enquiryNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
    brandId: { type: Schema.Types.ObjectId, ref: 'BikeBrand', required: true, index: true },
    brandName: { type: String, required: true, trim: true },
    modelId: { type: Schema.Types.ObjectId, ref: 'BikeModel', required: true, index: true },
    modelName: { type: String, required: true, trim: true },
    purchasedDate: { type: String, required: true, trim: true },
    ownersCount: { type: String, required: true, trim: true },
    vehicleNumber: { type: String, required: true, uppercase: true, trim: true },
    rcNumber: { type: String, uppercase: true, trim: true },
    insuranceDetails: { type: String, trim: true },
    kilometersDriven: { type: String, trim: true },
    notes: { type: String, trim: true },
    customerName: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true, index: true },
    email: { type: String, lowercase: true, trim: true },
    city: { type: String, required: true, trim: true },
    pincode: { type: String, trim: true },
    status: {
      type: String,
      enum: ['NEW', 'CONTACTED', 'QUOTED', 'BOUGHT', 'CLOSED'],
      default: 'NEW',
      index: true,
    },
    quotedPrice: { type: Number, min: 0 },
    adminNotes: { type: String, trim: true },
  },
  { timestamps: true }
);

BikeEnquirySchema.index({ createdAt: -1, status: 1 });

export const BikeEnquiryModel = mongoose.model<IBikeEnquiryDocument>('BikeEnquiry', BikeEnquirySchema);
