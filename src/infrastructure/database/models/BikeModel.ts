import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IBikePriceHistoryEntry {
  date: Date;
  source: string;
  previousPrice: number;
  newPrice: number;
  note?: string;
}

export interface IBikeCustomPricingRules {
  ageDepreciation?: Partial<{
    under1YearPct: number;
    years1To2Pct: number;
    years2To3Pct: number;
    years3To5Pct: number;
    years5To7Pct: number;
    years7To10Pct: number;
    above10YearsPct: number;
  }>;
  kmDepreciation?: Partial<{
    under5kPct: number;
    km5kTo15kPct: number;
    km15kTo30kPct: number;
    km30kTo50kPct: number;
    above50kPct: number;
  }>;
  ownerDepreciation?: Partial<{
    owner1Pct: number;
    owner2Pct: number;
    owner3Pct: number;
    owner4PlusPct: number;
  }>;
  conditionDeductions?: {
    notRunningPct?: number;
    engineOpenedPct?: number;
    noWarrantyPct?: number;
    tyresAveragePct?: number;
    tyresWornPct?: number;
    bodyMinorScratchesPct?: number;
    bodyDentsMajorPct?: number;
    bodyAccidentPct?: number;
    lightsPartialPct?: number;
    lightsDamagedPct?: number;
    faults?: Record<string, number>;
  };
  minFloorPct?: number;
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
  customPricingRules?: IBikeCustomPricingRules;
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
    customPricingRules: { type: Schema.Types.Mixed },
    priceHistory: { type: [BikePriceHistorySchema], default: [] },
    displayOrder: { type: Number, default: 9999, index: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

BikeModelSchema.index({ brandId: 1, isActive: 1, displayOrder: 1 });

export const BikeModel = mongoose.model<IBikeModelDocument>('BikeModel', BikeModelSchema);
