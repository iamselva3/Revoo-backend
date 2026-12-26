import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IBikeModelDocument extends Document {
  brandId: Types.ObjectId;
  name: string;
  slug: string;
  imageUrl?: string;
  releaseYear: number;
  displayOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const BikeModelSchema = new Schema<IBikeModelDocument>(
  {
    brandId: { type: Schema.Types.ObjectId, ref: 'BikeBrand', required: true, index: true },
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    imageUrl: { type: String, trim: true },
    releaseYear: { type: Number, default: 2024 },
    displayOrder: { type: Number, default: 9999, index: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

BikeModelSchema.index({ brandId: 1, isActive: 1, displayOrder: 1 });

export const BikeModel = mongoose.model<IBikeModelDocument>('BikeModel', BikeModelSchema);
