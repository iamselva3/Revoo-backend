import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IBikePriceHistoryEntry {
  date: Date;
  source: string;
  previousPrice: number;
  newPrice: number;
  note?: string;
}

export interface IBikeModelDocument extends Document {
  brandId: Types.ObjectId;
  name: string;
  slug: string;
  imageUrl?: string;
  releaseYear: number;
  basePrice: number;
  drivexPrice: number;
  drivexModelName?: string;
  lastDrivexSyncAt?: Date;
  priceHistory: IBikePriceHistoryEntry[];
  displayOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const BikePriceHistorySchema = new Schema<IBikePriceHistoryEntry>(
  {
    date: { type: Date, default: Date.now },
    source: { type: String, required: true, trim: true },
    previousPrice: { type: Number, required: true },
    newPrice: { type: Number, required: true },
    note: { type: String, trim: true },
  },
  { _id: false }
);

const BikeModelSchema = new Schema<IBikeModelDocument>(
  {
    brandId: { type: Schema.Types.ObjectId, ref: 'BikeBrand', required: true, index: true },
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    imageUrl: { type: String, trim: true },
    releaseYear: { type: Number, default: 2024 },
    basePrice: { type: Number, default: 0, min: 0 },
    drivexPrice: { type: Number, default: 0, min: 0 },
    drivexModelName: { type: String, trim: true },
    lastDrivexSyncAt: { type: Date },
    priceHistory: { type: [BikePriceHistorySchema], default: [] },
    displayOrder: { type: Number, default: 9999, index: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

BikeModelSchema.index({ brandId: 1, isActive: 1, displayOrder: 1 });

export const BikeModel = mongoose.model<IBikeModelDocument>('BikeModel', BikeModelSchema);
