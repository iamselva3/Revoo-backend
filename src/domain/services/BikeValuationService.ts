import { IBikeModelDocument } from '../../infrastructure/database/models/BikeModel.js';
import { IBikePricingConfigDocument } from '../../infrastructure/database/models/BikePricingConfig.js';

export interface BikeEstimateInput {
  basePrice: number;
  manufacturingYear?: number | string;
  kilometersDriven?: number | string;
  ownersCount?: string;
  condition?: {
    runsSmoothly?: boolean | null;
    engineOpenedBefore?: boolean | null;
    hasActiveWarranty?: boolean | null;
    tyresCondition?: string | null;
    bodyCondition?: string | null;
    lightsCondition?: string | null;
    faults?: Record<string, boolean>;
  };
}

export interface BikeBreakdownLine {
  label: string;
  pct: number;
  amount: number;
}

export interface BikeEstimateResult {
  basePrice: number;
  estimatedPrice: number;
  maxPrice: number;
  breakdown: BikeBreakdownLine[];
}

function parseYear(input?: number | string): number {
  if (typeof input === 'number' && input >= 1980 && input <= 2035) return input;
  const s = String(input || '').trim();
  const m = /(\d{4})/.exec(s);
  if (m) return Number(m[1]);
  if (/before\s*2005/i.test(s)) return 2004;
  return new Date().getFullYear() - 2;
}

function parseKm(input?: number | string): number {
  if (typeof input === 'number') return Math.max(0, input);
  const digits = String(input || '').replace(/[^\d]/g, '');
  return digits ? Number(digits) : 10000;
}

function agePctFor(ageYears: number, cfg: IBikePricingConfigDocument['ageDepreciation']): { label: string; pct: number } {
  if (ageYears <= 1) return { label: 'Age depreciation (0–1 yr)', pct: cfg.under1YearPct };
  if (ageYears <= 2) return { label: 'Age depreciation (1–2 yrs)', pct: cfg.years1To2Pct };
  if (ageYears <= 3) return { label: 'Age depreciation (2–3 yrs)', pct: cfg.years2To3Pct };
  if (ageYears <= 5) return { label: 'Age depreciation (3–5 yrs)', pct: cfg.years3To5Pct };
  if (ageYears <= 7) return { label: 'Age depreciation (5–7 yrs)', pct: cfg.years5To7Pct };
  if (ageYears <= 10) return { label: 'Age depreciation (7–10 yrs)', pct: cfg.years7To10Pct };
  return { label: 'Age depreciation (10+ yrs)', pct: cfg.above10YearsPct };
}

function kmPctFor(km: number, cfg: IBikePricingConfigDocument['kmDepreciation']): { label: string; pct: number } {
  if (km < 5000) return { label: 'Odometer usage (< 5,000 km)', pct: cfg.under5kPct };
  if (km < 15000) return { label: 'Odometer usage (5k–15k km)', pct: cfg.km5kTo15kPct };
  if (km < 30000) return { label: 'Odometer usage (15k–30k km)', pct: cfg.km15kTo30kPct };
  if (km < 50000) return { label: 'Odometer usage (30k–50k km)', pct: cfg.km30kTo50kPct };
  return { label: 'Odometer usage (50,000+ km)', pct: cfg.above50kPct };
}

function ownerPctFor(ownersCount: string | undefined, cfg: IBikePricingConfigDocument['ownerDepreciation']): { label: string; pct: number } {
  const s = String(ownersCount || '').toLowerCase();
  if (s.includes('4') || s.includes('+')) return { label: 'Ownership (4+ owners)', pct: cfg.owner4PlusPct };
  if (s.includes('3')) return { label: 'Ownership (3rd owner)', pct: cfg.owner3Pct };
  if (s.includes('2')) return { label: 'Ownership (2nd owner)', pct: cfg.owner2Pct };
  return { label: 'Ownership (1st owner)', pct: cfg.owner1Pct };
}

const FAULT_LABELS: Record<keyof IBikePricingConfigDocument['conditionDeductions']['faults'], string> = {
  engineProblem: 'Engine problem (smoke / knocking / oil leak)',
  batterySelfStart: 'Battery weak / Self-start issue',
  brakesWorn: 'Brakes / Disc pad worn',
  chainSprocket: 'Chain & sprocket worn',
  suspensionLeak: 'Front fork / Suspension oil leak',
  clutchGearbox: 'Clutch slip / Gearbox issue',
  speedometerIssue: 'Speedometer / Digital cluster issue',
  hornSwitches: 'Horn / Handlebar switches issue',
  spareKeyMissing: 'Spare key missing',
};

export function mergeBikePricingConfig(
  globalCfg: IBikePricingConfigDocument,
  custom?: IBikeModelDocument['customPricingRules']
): IBikePricingConfigDocument {
  if (!custom) return globalCfg;
  return {
    ...globalCfg,
    ageDepreciation: { ...globalCfg.ageDepreciation, ...(custom.ageDepreciation || {}) },
    kmDepreciation: { ...globalCfg.kmDepreciation, ...(custom.kmDepreciation || {}) },
    ownerDepreciation: { ...globalCfg.ownerDepreciation, ...(custom.ownerDepreciation || {}) },
    conditionDeductions: {
      ...globalCfg.conditionDeductions,
      ...(custom.conditionDeductions || {}),
      faults: {
        ...globalCfg.conditionDeductions.faults,
        ...(custom.conditionDeductions?.faults || {}),
      },
    },
    minFloorPct: custom.minFloorPct ?? globalCfg.minFloorPct,
  } as IBikePricingConfigDocument;
}

export function calculateBikeEstimate(input: BikeEstimateInput, cfg: IBikePricingConfigDocument): BikeEstimateResult {
  const basePrice = Math.max(0, Math.round(input.basePrice || 0));
  if (basePrice <= 0) {
    return { basePrice: 0, estimatedPrice: 0, maxPrice: 0, breakdown: [] };
  }

  const currentYear = Math.max(2026, new Date().getFullYear());
  const mfgYear = parseYear(input.manufacturingYear);
  const ageYears = Math.max(0, currentYear - mfgYear);
  const km = parseKm(input.kilometersDriven);

  const breakdown: BikeBreakdownLine[] = [];
  let running = basePrice;

  const applyStep = (label: string, pct: number) => {
    const cleanPct = Math.max(0, Math.min(95, Number(pct) || 0));
    if (cleanPct <= 0) return;
    const deducted = Math.round((running * cleanPct) / 100);
    running = Math.max(0, running - deducted);
    breakdown.push({ label, pct: cleanPct, amount: -deducted });
  };

  // 1. Age depreciation
  const ageStep = agePctFor(ageYears, cfg.ageDepreciation);
  applyStep(ageStep.label, ageStep.pct);

  // 2. Odometer / KM usage depreciation
  const kmStep = kmPctFor(km, cfg.kmDepreciation);
  applyStep(kmStep.label, kmStep.pct);

  // 3. Ownership depreciation
  const ownerStep = ownerPctFor(input.ownersCount, cfg.ownerDepreciation);
  applyStep(ownerStep.label, ownerStep.pct);

  // 4. Condition & Mechanical/Electrical faults
  const c = input.condition || {};
  const cd = cfg.conditionDeductions;

  if (c.runsSmoothly === false) applyStep('Bike not starting / major running issue', cd.notRunningPct);
  if (c.engineOpenedBefore === true) applyStep('Engine opened / rebuilt before', cd.engineOpenedPct);
  if (c.hasActiveWarranty === false) applyStep('No active warranty', cd.noWarrantyPct);

  if (c.tyresCondition === 'AVERAGE_TREAD') applyStep('Tyres average tread (40–70%)', cd.tyresAveragePct);
  else if (c.tyresCondition === 'WORN_OUT') applyStep('Tyres worn out (< 40%)', cd.tyresWornPct);

  if (c.bodyCondition === 'MINOR_SCRATCHES') applyStep('Body minor scratches', cd.bodyMinorScratchesPct);
  else if (c.bodyCondition === 'DENTS_MAJOR') applyStep('Body dents / major scratches', cd.bodyDentsMajorPct);
  else if (c.bodyCondition === 'ACCIDENT_DAMAGE') applyStep('Broken panels / accident frame damage', cd.bodyAccidentPct);

  if (c.lightsCondition === 'PARTIAL_ISSUE') applyStep('Dim / 1 light not working', cd.lightsPartialPct);
  else if (c.lightsCondition === 'HEADLIGHT_DAMAGED') applyStep('Headlight / assembly damaged', cd.lightsDamagedPct);

  const faults = c.faults || {};
  for (const key of Object.keys(FAULT_LABELS) as Array<keyof typeof FAULT_LABELS>) {
    if (faults[key]) {
      applyStep(FAULT_LABELS[key], cd.faults[key]);
    }
  }

  const floorAmount = Math.round((basePrice * (cfg.minFloorPct || 15)) / 100);
  const estimatedPrice = Math.max(floorAmount, Math.round(running / 100) * 100);
  const maxPrice = Math.round((basePrice * (100 - cfg.ageDepreciation.under1YearPct)) / 100);

  return {
    basePrice,
    estimatedPrice,
    maxPrice: Math.max(estimatedPrice, maxPrice),
    breakdown,
  };
}
