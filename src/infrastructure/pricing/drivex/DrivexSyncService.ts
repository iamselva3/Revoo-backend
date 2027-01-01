import { BikeBrandModel } from '../../database/models/BikeBrand.js';
import { BikeModel } from '../../database/models/BikeModel.js';
import { getOrCreateBikePricingConfig } from '../../database/models/BikePricingConfig.js';

const DRIVEX_TYPESENSE_BASE = 'https://search.drivex.in';
const DRIVEX_TYPESENSE_KEY = process.env.DRIVEX_TYPESENSE_KEY || 'fxuu7IVmciPfsi4DK8RPqmHryQbYvp4B';

interface DrivexInventoryHit {
  brand?: string;
  modelName?: string;
  vehicleName?: string;
  manufactureYear?: number;
  ownerShip?: number;
  kmDriven?: { value?: number };
  price?: { value?: number };
  imagePaths?: string[];
}

interface DrivexAggregatedModel {
  brand: string;
  modelName: string;
  medianPrice: number;
  topRecentPrice: number;
  sampleCount: number;
  latestYear: number;
  imageUrl?: string;
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function tokenScore(ourModel: string, ourBrand: string, drivexBrand: string, drivexModel: string): number {
  const b1 = norm(ourBrand);
  const b2 = norm(drivexBrand);
  if (!b1 || !b2) return 0;
  if (b1 !== b2 && !b1.includes(b2) && !b2.includes(b1)) return 0;

  const m1 = norm(ourModel);
  const m2 = norm(drivexModel);
  if (!m1 || !m2) return 0;
  if (m1 === m2) return 1000;

  const t1 = m1.split(' ').filter(Boolean);
  const t2 = m2.split(' ').filter(Boolean);
  // Require numeric displacement/version tokens (like 350, 160, 125) to match
  const nums1 = t1.filter((w) => /\d/.test(w));
  if (nums1.some((n) => !t2.some((x) => x === n || x.includes(n)))) return 0;

  let hits = 0;
  for (const tk of t1) {
    if (t2.some((x) => x === tk || (tk.length >= 3 && x.includes(tk)))) hits += tk.length;
  }
  return hits >= Math.max(3, t1[0].length) ? hits : 0;
}

async function fetchDrivexInventoryPage(page: number): Promise<{ found: number; docs: DrivexInventoryHit[] }> {
  const url = `${DRIVEX_TYPESENSE_BASE}/collections/inventory/documents/search?q=*&per_page=250&page=${page}`;
  const res = await fetch(url, {
    headers: { 'X-TYPESENSE-API-KEY': DRIVEX_TYPESENSE_KEY },
  });
  if (!res.ok) throw new Error(`DriveX Typesense HTTP ${res.status}`);
  const data: any = await res.json();
  const docs = Array.isArray(data?.hits) ? data.hits.map((h: any) => h.document as DrivexInventoryHit).filter(Boolean) : [];
  return { found: Number(data?.found || 0), docs };
}

export async function fetchAllDrivexInventoryAggregated(): Promise<{
  scannedInventoryCount: number;
  models: DrivexAggregatedModel[];
}> {
  const first = await fetchDrivexInventoryPage(1);
  const totalPages = Math.min(35, Math.ceil(first.found / 250));
  const allDocs: DrivexInventoryHit[] = [...first.docs];

  for (let p = 2; p <= totalPages; p += 4) {
    const batch = [];
    for (let k = p; k < Math.min(p + 4, totalPages + 1); k++) {
      batch.push(fetchDrivexInventoryPage(k));
    }
    const results = await Promise.all(batch);
    for (const r of results) allDocs.push(...r.docs);
  }

  // Group by normalized brand + modelName
  const groups = new Map<string, { brand: string; modelName: string; items: DrivexInventoryHit[] }>();
  for (const doc of allDocs) {
    const brand = String(doc.brand || '').trim();
    const modelName = String(doc.modelName || '').trim();
    const price = Number(doc.price?.value || 0);
    if (!brand || !modelName || price < 8000) continue;

    // Clean DriveX variant suffixes like "Activa 5G 110" -> keep readable modelName
    const key = `${norm(brand)}::${norm(modelName)}`;
    const existing = groups.get(key);
    if (existing) existing.items.push(doc);
    else groups.set(key, { brand, modelName, items: [doc] });
  }

  const currentYear = new Date().getFullYear();
  const aggregated: DrivexAggregatedModel[] = [];

  for (const g of groups.values()) {
    const prices = g.items.map((i) => Number(i.price?.value || 0)).sort((a, b) => a - b);
    const medianPrice = prices[Math.floor(prices.length / 2)] || 0;

    // Estimate a top-condition reference basePrice by normalizing recent/1st-owner prices upward slightly for age
    const normalized = g.items.map((item) => {
      const p = Number(item.price?.value || 0);
      const yr = Number(item.manufactureYear || currentYear - 2);
      const age = Math.max(0, Math.min(12, currentYear - yr));
      // Rough inverse depreciation factor so older listings don't drag the base price down
      const factor = Math.max(0.35, 1 - age * 0.08);
      return Math.round(p / factor);
    });
    normalized.sort((a, b) => a - b);
    const topRecentPrice = Math.round((normalized[Math.floor(normalized.length * 0.65)] || medianPrice) / 100) * 100;
    const latestYear = Math.max(...g.items.map((i) => Number(i.manufactureYear || 2022)));
    const imageUrl = g.items.find((i) => Array.isArray(i.imagePaths) && i.imagePaths[0])?.imagePaths?.[0];

    aggregated.push({
      brand: g.brand,
      modelName: g.modelName,
      medianPrice,
      topRecentPrice,
      sampleCount: g.items.length,
      latestYear,
      imageUrl,
    });
  }

  return { scannedInventoryCount: allDocs.length, models: aggregated };
}

export interface DrivexScanResult {
  scannedInventoryCount: number;
  drivexModelGroups: number;
  matchedModels: number;
  updatedModels: number;
  newModelsFound: number;
  importedModels: number;
  changes: Array<{
    modelId: string;
    brandName: string;
    modelName: string;
    drivexModelName: string;
    previousPrice: number;
    drivexPrice: number;
    newBasePrice: number;
    sampleCount: number;
  }>;
  newDiscoveries: Array<{
    brand: string;
    modelName: string;
    drivexPrice: number;
    sampleCount: number;
  }>;
}

export async function runDrivexSync(options: { apply?: boolean; importNew?: boolean } = {}): Promise<DrivexScanResult> {
  const apply = options.apply !== false;
  const importNew = Boolean(options.importNew);
  const cfg = await getOrCreateBikePricingConfig();
  const multiplier = (cfg.drivexPriceMultiplierPct || 100) / 100;

  const { scannedInventoryCount, models: drivexModels } = await fetchAllDrivexInventoryAggregated();
  const [ourBrands, ourModels] = await Promise.all([
    BikeBrandModel.find({}).lean(),
    BikeModel.find({}).populate('brandId', 'name slug'),
  ]);

  const brandById = new Map<string, { _id: any; name: string; slug: string }>();
  for (const b of ourBrands) brandById.set(String(b._id), b as any);

  const usedDrivexKeys = new Set<string>();
  const changes: DrivexScanResult['changes'] = [];
  let matchedModels = 0;
  let updatedModels = 0;

  for (const doc of ourModels) {
    const brandObj: any = doc.brandId;
    const brandName = brandObj?.name || '';
    let best: DrivexAggregatedModel | null = null;
    let bestScore = 0;

    for (const dx of drivexModels) {
      const s = tokenScore(doc.name, brandName, dx.brand, dx.modelName);
      if (s > bestScore) {
        bestScore = s;
        best = dx;
      }
    }

    if (!best) continue;
    matchedModels++;
    usedDrivexKeys.add(`${norm(best.brand)}::${norm(best.modelName)}`);

    const newBasePrice = Math.round((best.topRecentPrice * multiplier) / 100) * 100;
    const prevPrice = Number(doc.basePrice || 0);

    if (prevPrice !== newBasePrice || Number(doc.drivexPrice || 0) !== best.topRecentPrice) {
      changes.push({
        modelId: String(doc._id),
        brandName,
        modelName: doc.name,
        drivexModelName: `${best.brand} ${best.modelName}`,
        previousPrice: prevPrice,
        drivexPrice: best.topRecentPrice,
        newBasePrice,
        sampleCount: best.sampleCount,
      });

      if (apply) {
        if (prevPrice !== newBasePrice) {
          doc.priceHistory.push({
            date: new Date(),
            source: 'DRIVEX',
            previousPrice: prevPrice,
            newPrice: newBasePrice,
            note: `DriveX ref ₹${best.topRecentPrice.toLocaleString('en-IN')} (${best.sampleCount} listings, ${cfg.drivexPriceMultiplierPct}%)`,
          });
          if (doc.priceHistory.length > 30) {
            doc.priceHistory = doc.priceHistory.slice(-30);
          }
          doc.basePrice = newBasePrice;
        }
        doc.drivexPrice = best.topRecentPrice;
        doc.drivexModelName = `${best.brand} ${best.modelName}`;
        doc.lastDrivexSyncAt = new Date();
        await doc.save();
        updatedModels++;
      }
    }
  }

  // Find new DriveX models not yet in our DB
  const newDiscoveries: DrivexScanResult['newDiscoveries'] = [];
  let importedModels = 0;

  for (const dx of drivexModels) {
    const key = `${norm(dx.brand)}::${norm(dx.modelName)}`;
    if (usedDrivexKeys.has(key) || dx.sampleCount < 2) continue;

    // Match existing brand
    const matchedBrand = ourBrands.find(
      (b) => norm(b.name) === norm(dx.brand) || norm(b.name).includes(norm(dx.brand)) || norm(dx.brand).includes(norm(b.name))
    );
    if (!matchedBrand) continue;

    newDiscoveries.push({
      brand: matchedBrand.name,
      modelName: dx.modelName,
      drivexPrice: dx.topRecentPrice,
      sampleCount: dx.sampleCount,
    });

    if (apply && importNew) {
      const baseSlug = slugify(`${matchedBrand.slug}-${dx.modelName}`);
      if (!(await BikeModel.exists({ slug: baseSlug }))) {
        const newBasePrice = Math.round((dx.topRecentPrice * multiplier) / 100) * 100;
        await BikeModel.create({
          brandId: matchedBrand._id,
          name: dx.modelName,
          slug: baseSlug,
          imageUrl: dx.imageUrl,
          releaseYear: dx.latestYear || 2024,
          basePrice: newBasePrice,
          drivexPrice: dx.topRecentPrice,
          drivexModelName: `${dx.brand} ${dx.modelName}`,
          lastDrivexSyncAt: new Date(),
          priceHistory: [
            {
              date: new Date(),
              source: 'DRIVEX',
              previousPrice: 0,
              newPrice: newBasePrice,
              note: 'Auto-imported from DriveX',
            },
          ],
          isActive: true,
        });
        importedModels++;
      }
    }
  }

  if (apply) {
    cfg.lastDrivexScanAt = new Date();
    cfg.lastDrivexScanSummary = {
      matchedModels,
      updatedModels,
      newModelsFound: newDiscoveries.length,
      scannedInventoryCount,
    };
    await cfg.save();
  }

  return {
    scannedInventoryCount,
    drivexModelGroups: drivexModels.length,
    matchedModels,
    updatedModels,
    newModelsFound: newDiscoveries.length,
    importedModels,
    changes,
    newDiscoveries: newDiscoveries.slice(0, 80),
  };
}
