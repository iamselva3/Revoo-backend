import mongoose, { Schema, Document, Types } from 'mongoose';

/**
 * One "Scan Turncash" in the admin Pricing Engine: what turncash.in charged at that moment, every one
 * of our prices that differed, and (once the admin applied it) exactly which prices were changed from
 * what to what, so the update can be undone.
 */
export type PriceSyncSource = 'TURNCASH' | 'DOFY' | 'CASHIFY' | 'LOWEST_ALL' | 'HIGHEST_ALL' | 'EXTRA_ALL';
export type PriceSyncStatus = 'SCANNED' | 'APPLYING' | 'APPLIED' | 'UNDOING' | 'UNDONE';

export interface PriceSyncChange {
  modelId: Types.ObjectId;
  variantId: Types.ObjectId;
  brandName: string;
  modelName: string;
  variant: string;
  ourPrice: number;
  turncashPrice: number;
  turncashModel: string;
  turncashVariant: string;
  url?: string;
  turncashSitePrice?: number;
  dofyPrice?: number;
  cashifyPrice?: number;
  lowestSource?: 'TURNCASH' | 'DOFY' | 'CASHIFY';
  highestSource?: 'TURNCASH' | 'DOFY' | 'CASHIFY';
}

export interface PriceSyncModelWrite {
  modelId: Types.ObjectId;
  modelName: string;
  basePriceBefore: number;
  basePriceAfter: number;
  variants: Array<{ variantId: Types.ObjectId; capacity: string; modifierBefore: number; modifierAfter: number; priceBefore: number; priceAfter: number }>;
}

export interface IPriceSyncDocument extends Document {
  source: PriceSyncSource;
  status: PriceSyncStatus;
  scannedAt: Date;
  scannedBy?: { adminId?: string; name?: string };
  turncash: { revision: number | null; catalogue: string; brandPages: number; modelsOnPages: number; phones: number; variants: number; hidden: string[]; noPrice: string[] };
  summary: {
    compared: number;
    same: number;
    different: number;
    turncashHigher: number;
    turncashLower: number;
    turncashOnlyModels: number;
    turncashOnlyVariants: number;
    ourModelsNotOnTurncash: number;
    ourVariantsNotOnTurncash: number;
  };
  changes: PriceSyncChange[];
  turncashOnlyModels: Array<{ brandName: string; model: string; url?: string; variants: Array<{ variant: string; price: number }> }>;
  turncashOnlyVariants: Array<{ modelId: Types.ObjectId; brandName: string; modelName: string; variant: string; price: number; url?: string }>;
  autoAddedModels?: Array<{ modelId: Types.ObjectId; brandName: string; modelName: string; basePrice: number; imageUrl?: string; source?: string; variants: Array<{ variant: string; price: number }> }>;
  autoAddedVariants?: Array<{ modelId: Types.ObjectId; variantId: Types.ObjectId; brandName: string; modelName: string; variant: string; price: number; source?: string }>;
  ourModelsNotOnTurncash: Array<{ modelId: Types.ObjectId; brandName: string; modelName: string }>;
  ourVariantsNotOnTurncash: Array<{ modelId: Types.ObjectId; variantId: Types.ObjectId; brandName: string; modelName: string; variant: string }>;
  nameDifferences: Array<{ ours: string; turncash: string }>;
  applied?: {
    at: Date;
    by?: { adminId?: string; name?: string };
    /** Prices changed */
    count: number;
    skipped: Array<{ variantId: Types.ObjectId; modelName: string; variant: string; reason: string }>;
    models: PriceSyncModelWrite[];
  };
  undone?: {
    at: Date;
    by?: { adminId?: string; name?: string };
    restored: number;
    skipped: Array<{ modelName: string; reason: string }>;
  };
  createdAt: Date;
  updatedAt: Date;
}

const ActorSchema = new Schema({ adminId: String, name: String }, { _id: false });

const PriceSyncSchema = new Schema<IPriceSyncDocument>(
  {
    source: { type: String, enum: ['TURNCASH', 'DOFY', 'CASHIFY', 'LOWEST_ALL', 'HIGHEST_ALL', 'EXTRA_ALL'], default: 'TURNCASH', index: true },
    status: { type: String, enum: ['SCANNED', 'APPLYING', 'APPLIED', 'UNDOING', 'UNDONE'], default: 'SCANNED', index: true },
    scannedAt: { type: Date, required: true, index: true },
    scannedBy: ActorSchema,
    turncash: {
      revision: { type: Number, default: null },
      catalogue: String,
      brandPages: Number,
      modelsOnPages: Number,
      phones: Number,
      variants: Number,
      hidden: [String],
      noPrice: [String],
    },
    summary: {
      compared: Number,
      same: Number,
      different: Number,
      turncashHigher: Number,
      turncashLower: Number,
      turncashOnlyModels: Number,
      turncashOnlyVariants: Number,
      ourModelsNotOnTurncash: Number,
      ourVariantsNotOnTurncash: Number,
    },
    changes: [
      new Schema(
        {
          modelId: { type: Schema.Types.ObjectId, ref: 'SmartphoneModel' },
          variantId: { type: Schema.Types.ObjectId, ref: 'StorageVariant' },
          brandName: String,
          modelName: String,
          variant: String,
          ourPrice: Number,
          turncashPrice: Number,
          turncashModel: String,
          turncashVariant: String,
          url: String,
          turncashSitePrice: Number,
          dofyPrice: Number,
          cashifyPrice: Number,
          lowestSource: String,
          highestSource: String,
        },
        { _id: false }
      ),
    ],
    turncashOnlyModels: [
      new Schema({ brandName: String, model: String, url: String, variants: [new Schema({ variant: String, price: Number }, { _id: false })] }, { _id: false }),
    ],
    turncashOnlyVariants: [
      new Schema({ modelId: Schema.Types.ObjectId, brandName: String, modelName: String, variant: String, price: Number, url: String }, { _id: false }),
    ],
    autoAddedModels: [
      new Schema(
        {
          modelId: Schema.Types.ObjectId,
          brandName: String,
          modelName: String,
          basePrice: Number,
          imageUrl: String,
          source: String,
          variants: [new Schema({ variant: String, price: Number }, { _id: false })],
        },
        { _id: false }
      ),
    ],
    autoAddedVariants: [
      new Schema(
        {
          modelId: Schema.Types.ObjectId,
          variantId: Schema.Types.ObjectId,
          brandName: String,
          modelName: String,
          variant: String,
          price: Number,
          source: String,
        },
        { _id: false }
      ),
    ],
    ourModelsNotOnTurncash: [new Schema({ modelId: Schema.Types.ObjectId, brandName: String, modelName: String }, { _id: false })],
    ourVariantsNotOnTurncash: [
      new Schema({ modelId: Schema.Types.ObjectId, variantId: Schema.Types.ObjectId, brandName: String, modelName: String, variant: String }, { _id: false }),
    ],
    nameDifferences: [new Schema({ ours: String, turncash: String }, { _id: false })],
    applied: {
      type: new Schema(
        {
          at: Date,
          by: ActorSchema,
          count: Number,
          skipped: [new Schema({ variantId: Schema.Types.ObjectId, modelName: String, variant: String, reason: String }, { _id: false })],
          models: [
            new Schema(
              {
                modelId: Schema.Types.ObjectId,
                modelName: String,
                basePriceBefore: Number,
                basePriceAfter: Number,
                variants: [
                  new Schema(
                    {
                      variantId: Schema.Types.ObjectId,
                      capacity: String,
                      modifierBefore: Number,
                      modifierAfter: Number,
                      priceBefore: Number,
                      priceAfter: Number,
                    },
                    { _id: false }
                  ),
                ],
              },
              { _id: false }
            ),
          ],
        },
        { _id: false }
      ),
      default: undefined,
    },
    undone: {
      type: new Schema(
        { at: Date, by: ActorSchema, restored: Number, skipped: [new Schema({ modelName: String, reason: String }, { _id: false })] },
        { _id: false }
      ),
      default: undefined,
    },
  },
  { timestamps: true }
);

PriceSyncSchema.index({ 'applied.models.modelId': 1 });
PriceSyncSchema.index({ 'autoAddedModels.modelId': 1 });
PriceSyncSchema.index({ 'autoAddedVariants.modelId': 1 });

export const PriceSyncModel = mongoose.model<IPriceSyncDocument>('PriceSync', PriceSyncSchema);
