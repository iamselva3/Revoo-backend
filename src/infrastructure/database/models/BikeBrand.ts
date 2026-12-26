import mongoose, { Schema, Document } from 'mongoose';

export interface IBikeBrandDocument extends Document {
  name: string;
  slug: string;
  logoUrl?: string;
  displayOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const BikeBrandSchema = new Schema<IBikeBrandDocument>(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    logoUrl: { type: String, trim: true },
    displayOrder: { type: Number, default: 999, index: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export const BikeBrandModel = mongoose.model<IBikeBrandDocument>('BikeBrand', BikeBrandSchema);
