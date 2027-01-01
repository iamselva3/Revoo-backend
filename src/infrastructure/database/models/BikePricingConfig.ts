import mongoose, { Schema, Document } from 'mongoose';

export interface IBikePricingConfigDocument extends Document {
  key: string;
  ageDepreciation: {
    under1YearPct: number;
    years1To2Pct: number;
    years2To3Pct: number;
    years3To5Pct: number;
    years5To7Pct: number;
    years7To10Pct: number;
    above10YearsPct: number;
  };
  kmDepreciation: {
    under5kPct: number;
    km5kTo15kPct: number;
    km15kTo30kPct: number;
    km30kTo50kPct: number;
    above50kPct: number;
  };
  ownerDepreciation: {
    owner1Pct: number;
    owner2Pct: number;
    owner3Pct: number;
    owner4PlusPct: number;
  };
  conditionDeductions: {
    notRunningPct: number;
    engineOpenedPct: number;
    noWarrantyPct: number;
    tyresAveragePct: number;
    tyresWornPct: number;
    bodyMinorScratchesPct: number;
    bodyDentsMajorPct: number;
    bodyAccidentPct: number;
    lightsPartialPct: number;
    lightsDamagedPct: number;
    faults: {
      engineProblem: number;
      batterySelfStart: number;
      brakesWorn: number;
      chainSprocket: number;
      suspensionLeak: number;
      clutchGearbox: number;
      speedometerIssue: number;
      hornSwitches: number;
      spareKeyMissing: number;
    };
  };
  minFloorPct: number;
  drivexAutoSyncEnabled: boolean;
  drivexPriceMultiplierPct: number;
  lastDrivexScanAt?: Date;
  lastDrivexScanSummary?: {
    matchedModels: number;
    updatedModels: number;
    newModelsFound: number;
    scannedInventoryCount: number;
  };
  updatedAt: Date;
}

const BikePricingConfigSchema = new Schema<IBikePricingConfigDocument>(
  {
    key: { type: String, required: true, unique: true, default: 'default' },
    ageDepreciation: {
      under1YearPct: { type: Number, default: 10, min: 0, max: 95 },
      years1To2Pct: { type: Number, default: 18, min: 0, max: 95 },
      years2To3Pct: { type: Number, default: 25, min: 0, max: 95 },
      years3To5Pct: { type: Number, default: 35, min: 0, max: 95 },
      years5To7Pct: { type: Number, default: 48, min: 0, max: 95 },
      years7To10Pct: { type: Number, default: 60, min: 0, max: 95 },
      above10YearsPct: { type: Number, default: 72, min: 0, max: 95 },
    },
    kmDepreciation: {
      under5kPct: { type: Number, default: 0, min: 0, max: 90 },
      km5kTo15kPct: { type: Number, default: 5, min: 0, max: 90 },
      km15kTo30kPct: { type: Number, default: 10, min: 0, max: 90 },
      km30kTo50kPct: { type: Number, default: 16, min: 0, max: 90 },
      above50kPct: { type: Number, default: 24, min: 0, max: 90 },
    },
    ownerDepreciation: {
      owner1Pct: { type: Number, default: 0, min: 0, max: 80 },
      owner2Pct: { type: Number, default: 7, min: 0, max: 80 },
      owner3Pct: { type: Number, default: 15, min: 0, max: 80 },
      owner4PlusPct: { type: Number, default: 25, min: 0, max: 80 },
    },
    conditionDeductions: {
      notRunningPct: { type: Number, default: 35, min: 0, max: 90 },
      engineOpenedPct: { type: Number, default: 15, min: 0, max: 90 },
      noWarrantyPct: { type: Number, default: 3, min: 0, max: 50 },
      tyresAveragePct: { type: Number, default: 4, min: 0, max: 50 },
      tyresWornPct: { type: Number, default: 9, min: 0, max: 50 },
      bodyMinorScratchesPct: { type: Number, default: 3, min: 0, max: 50 },
      bodyDentsMajorPct: { type: Number, default: 8, min: 0, max: 50 },
      bodyAccidentPct: { type: Number, default: 22, min: 0, max: 80 },
      lightsPartialPct: { type: Number, default: 3, min: 0, max: 50 },
      lightsDamagedPct: { type: Number, default: 7, min: 0, max: 50 },
      faults: {
        engineProblem: { type: Number, default: 18, min: 0, max: 80 },
        batterySelfStart: { type: Number, default: 4, min: 0, max: 50 },
        brakesWorn: { type: Number, default: 3, min: 0, max: 50 },
        chainSprocket: { type: Number, default: 4, min: 0, max: 50 },
        suspensionLeak: { type: Number, default: 6, min: 0, max: 50 },
        clutchGearbox: { type: Number, default: 9, min: 0, max: 50 },
        speedometerIssue: { type: Number, default: 4, min: 0, max: 50 },
        hornSwitches: { type: Number, default: 2, min: 0, max: 50 },
        spareKeyMissing: { type: Number, default: 2, min: 0, max: 50 },
      },
    },
    minFloorPct: { type: Number, default: 15, min: 5, max: 60 },
    drivexAutoSyncEnabled: { type: Boolean, default: false },
    drivexPriceMultiplierPct: { type: Number, default: 100, min: 40, max: 150 },
    lastDrivexScanAt: { type: Date },
    lastDrivexScanSummary: {
      matchedModels: { type: Number, default: 0 },
      updatedModels: { type: Number, default: 0 },
      newModelsFound: { type: Number, default: 0 },
      scannedInventoryCount: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

export const BikePricingConfigModel = mongoose.model<IBikePricingConfigDocument>(
  'BikePricingConfig',
  BikePricingConfigSchema
);

export async function getOrCreateBikePricingConfig(): Promise<IBikePricingConfigDocument> {
  let doc = await BikePricingConfigModel.findOne({ key: 'default' });
  if (!doc) {
    doc = await BikePricingConfigModel.create({ key: 'default' });
  }
  return doc;
}
