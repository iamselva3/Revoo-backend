import { Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { BrandModel } from '../../infrastructure/database/models/Brand.js';
import { SmartphoneModel, deviceCategoryFilter } from '../../infrastructure/database/models/SmartphoneModel.js';
import { StorageVariantModel } from '../../infrastructure/database/models/StorageVariant.js';
import { PriceSyncModel, PriceSyncModelWrite, PriceSyncSource } from '../../infrastructure/database/models/PriceSync.js';
import { readTurncashPrices, TurncashReadError } from '../../infrastructure/pricing/turncash/turncashSource.js';
import { readDofyPrices } from '../../infrastructure/pricing/competitors/dofySource.js';
import { readCashifyPrices } from '../../infrastructure/pricing/competitors/cashifySource.js';
import { matchTurncash } from '../../infrastructure/pricing/turncash/turncashMatch.js';
import { TurncashAutoSyncService } from '../../infrastructure/pricing/turncash/TurncashAutoSyncService.js';
import { AppError } from '../../shared/types.js';
import { logAuditEvent } from '../middlewares/audit.middleware.js';
import { AuthenticatedAdminRequest } from '../middlewares/auth.middleware.js';

/** Swappable in tests (the real ones read turncash.in, dofy.in, cashify.in). */
export const turncashReader = { read: () => readTurncashPrices() };
export const dofyReader = { read: (brandSlug?: string) => readDofyPrices(brandSlug) };
export const cashifyReader = { read: (brandSlug?: string) => readCashifyPrices(brandSlug) };

/** A scan is applied only while it's fresh: Turncash changes prices often. */
export const SCAN_VALID_MINUTES = 60;
/** Scans nobody applied are kept this long. */
const KEEP_UNAPPLIED_DAYS = 30;

let scanRunning = false;
const scanJobState: {
  running: boolean;
  source: PriceSyncSource | null;
  brandSlug: string | null;
  startedAt: string | null;
  lastError: string | null;
  lastSyncId: string | null;
} = {
  running: false,
  source: null,
  brandSlug: null,
  startedAt: null,
  lastError: null,
  lastSyncId: null,
};

const actor = (req: AuthenticatedAdminRequest) => ({ adminId: req.admin?.id, name: req.admin?.fullName });
const priceOf = (basePrice: unknown, modifier: unknown) => Math.max(0, Math.round((Number(basePrice) || 0) + (Number(modifier) || 0)));
const validId = (id: unknown) => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);

/** History list: everything but the long lists. */
const SUMMARY_FIELDS = 'source status scannedAt scannedBy turncash.revision turncash.catalogue summary applied.at applied.by applied.count undone.at undone.by undone.restored createdAt';

const normalizeSource = (raw: unknown): PriceSyncSource => {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'DOFY' || s === 'CASHIFY' || s === 'LOWEST_ALL' || s === 'HIGHEST_ALL') return s;
  return 'TURNCASH';
};

export class PriceSyncController {
  /** Core competitor price scan logic shared by Turncash, Dofy, Cashify, Lowest-All-3, and scheduled auto-sync. */
  public static async runScan(
    scannedBy: { adminId?: string; name?: string },
    options?: { source?: PriceSyncSource; brandSlug?: string }
  ) {
    if (scanRunning) throw new AppError('A price scan is already running. Please wait for it to finish.', 409);
    scanRunning = true;
    const source: PriceSyncSource = normalizeSource(options?.source);
    const brandSlug = typeof options?.brandSlug === 'string' && options.brandSlug.trim() ? options.brandSlug.trim().toLowerCase() : undefined;
    scanJobState.running = true;
    scanJobState.source = source;
    scanJobState.brandSlug = brandSlug || null;
    scanJobState.startedAt = new Date().toISOString();
    scanJobState.lastError = null;

    try {
      const [brands, allModels] = await Promise.all([
        BrandModel.find({}).select('name slug').lean(),
        SmartphoneModel.find({ ...deviceCategoryFilter('phone'), isArchived: { $ne: true } }).select('name brandId basePrice').lean(),
      ]);

      const matchedBrand = brandSlug
        ? brands.find(
            (b) =>
              b.slug.toLowerCase() === brandSlug ||
              b.name.toLowerCase() === brandSlug ||
              (brandSlug === 'google' && b.slug.toLowerCase() === 'google-pixel')
          )
        : undefined;
      const models = matchedBrand
        ? allModels.filter((m) => String(m.brandId) === String(matchedBrand._id))
        : allModels;

      const variants = await StorageVariantModel.find({ modelId: { $in: models.map((m) => m._id) }, isPublished: true })
        .select('modelId capacity priceModifier')
        .lean();
      const variantsByModel = new Map<string, Array<{ _id: string; capacity: string; priceModifier: number }>>();
      for (const v of variants) {
        const key = String(v.modelId);
        if (!variantsByModel.has(key)) variantsByModel.set(key, []);
        variantsByModel.get(key)!.push({ _id: String(v._id), capacity: v.capacity, priceModifier: Number(v.priceModifier) || 0 });
      }

      const brandArgs = brands.map((b) => ({ _id: String(b._id), name: b.name, slug: b.slug }));
      const modelArgs = models.map((m) => ({
        _id: String(m._id),
        brandId: String(m.brandId),
        name: m.name,
        basePrice: Number(m.basePrice) || 0,
        variants: variantsByModel.get(String(m._id)) || [],
      }));

      if (source === 'HIGHEST_ALL' || source === 'LOWEST_ALL') {
        const [tcRes, dofyRes, cashifyRes] = await Promise.allSettled([
          turncashReader.read(),
          dofyReader.read(brandSlug),
          cashifyReader.read(brandSlug),
        ]);

        const tcSnap = tcRes.status === 'fulfilled' ? tcRes.value : null;
        const dofySnap = dofyRes.status === 'fulfilled' ? dofyRes.value : null;
        const cashifySnap = cashifyRes.status === 'fulfilled' ? cashifyRes.value : null;

        if (!tcSnap && !dofySnap && !cashifySnap) {
          throw new AppError('Could not read any competitor website (Turncash, Dofy, Cashify). Nothing was changed.', 502);
        }

        // If scanning a specific brand, filter Turncash phones to that brand too for apples-to-apples totals
        const tcPhones = tcSnap
          ? brandSlug
            ? tcSnap.phones.filter((p) => p.brandSlug.toLowerCase() === brandSlug || (brandSlug === 'google' && p.brandSlug.toLowerCase() === 'google-pixel'))
            : tcSnap.phones
          : [];

        const tcMatch = tcSnap ? matchTurncash(tcPhones, brandArgs, modelArgs) : null;
        const dofyMatch = dofySnap ? matchTurncash(dofySnap.phones, brandArgs, modelArgs) : null;
        const cashifyMatch = cashifySnap ? matchTurncash(cashifySnap.phones, brandArgs, modelArgs) : null;

        type CombinedEntry = {
          modelId: string;
          variantId: string;
          brandName: string;
          modelName: string;
          variant: string;
          ourPrice: number;
          turncashSitePrice?: number;
          dofyPrice?: number;
          cashifyPrice?: number;
          turncashModel: string;
          turncashVariant: string;
          url?: string;
        };

        const byVariant = new Map<string, CombinedEntry>();
        const ingest = (pairs: any[] | undefined, key: 'turncashSitePrice' | 'dofyPrice' | 'cashifyPrice') => {
          for (const p of pairs || []) {
            const id = String(p.variantId);
            const cur: CombinedEntry = byVariant.get(id) || {
              modelId: String(p.modelId),
              variantId: id,
              brandName: p.brandName,
              modelName: p.modelName,
              variant: p.variant,
              ourPrice: p.ourPrice,
              turncashModel: p.turncashModel,
              turncashVariant: p.turncashVariant,
              url: p.url,
            };
            cur[key] = p.turncashPrice;
            if (!cur.url && p.url) cur.url = p.url;
            byVariant.set(id, cur);
          }
        };

        ingest(tcMatch?.pairs, 'turncashSitePrice');
        ingest(dofyMatch?.pairs, 'dofyPrice');
        ingest(cashifyMatch?.pairs, 'cashifyPrice');

        const allMatched = [...byVariant.values()];
        const changes = allMatched
          .map((e) => {
            const candidates: Array<{ src: 'TURNCASH' | 'DOFY' | 'CASHIFY'; price: number }> = [];
            if (typeof e.turncashSitePrice === 'number' && e.turncashSitePrice > 0) candidates.push({ src: 'TURNCASH', price: e.turncashSitePrice });
            if (typeof e.dofyPrice === 'number' && e.dofyPrice > 0) candidates.push({ src: 'DOFY', price: e.dofyPrice });
            if (typeof e.cashifyPrice === 'number' && e.cashifyPrice > 0) candidates.push({ src: 'CASHIFY', price: e.cashifyPrice });
            const isHighest = source === 'HIGHEST_ALL';
            candidates.sort((a, b) => (isHighest ? b.price - a.price : a.price - b.price));
            const best = candidates[0];
            if (!best) return null;
            return {
              ...e,
              turncashPrice: best.price,
              ...(isHighest ? { highestSource: best.src } : { lowestSource: best.src }),
            };
          })
          .filter((c): c is NonNullable<typeof c> => Boolean(c && c.ourPrice !== c.turncashPrice))
          .sort((a, b) => a.brandName.localeCompare(b.brandName) || a.modelName.localeCompare(b.modelName) || a.ourPrice - b.ourPrice);

        const sync = await PriceSyncModel.create({
          source,
          status: 'SCANNED',
          scannedAt: new Date(),
          scannedBy,
          turncash: {
            revision: tcSnap?.revision ?? null,
            catalogue: [
              tcSnap ? 'turncash.in' : null,
              dofySnap ? 'dofy.in' : null,
              cashifySnap ? 'cashify.in' : null,
            ]
              .filter(Boolean)
              .join(' + '),
            brandPages: (tcSnap?.brandPages || 0) + (dofySnap?.brandPages || 0) + (cashifySnap?.brandPages || 0),
            modelsOnPages: (tcSnap?.modelsOnPages || 0) + (dofySnap?.modelsOnPages || 0) + (cashifySnap?.modelsOnPages || 0),
            phones: (tcSnap?.phones.length || 0) + (dofySnap?.phones.length || 0) + (cashifySnap?.phones.length || 0),
            variants:
              (tcSnap?.phones.reduce((s, p) => s + p.variants.length, 0) || 0) +
              (dofySnap?.phones.reduce((s, p) => s + p.variants.length, 0) || 0) +
              (cashifySnap?.phones.reduce((s, p) => s + p.variants.length, 0) || 0),
            hidden: [],
            noPrice: [],
          },
          summary: {
            compared: allMatched.length,
            same: allMatched.length - changes.length,
            different: changes.length,
            turncashHigher: changes.filter((c) => c.turncashPrice > c.ourPrice).length,
            turncashLower: changes.filter((c) => c.turncashPrice < c.ourPrice).length,
            turncashOnlyModels: 0,
            turncashOnlyVariants: 0,
            ourModelsNotOnTurncash: 0,
            ourVariantsNotOnTurncash: 0,
          },
          changes,
          turncashOnlyModels: [],
          turncashOnlyVariants: [],
          ourModelsNotOnTurncash: [],
          ourVariantsNotOnTurncash: [],
          nameDifferences: [],
        });

        scanJobState.lastSyncId = String(sync._id);
        return sync;
      }

      let snapshot;
      try {
        if (source === 'DOFY') snapshot = await dofyReader.read(brandSlug);
        else if (source === 'CASHIFY') snapshot = await cashifyReader.read(brandSlug);
        else snapshot = await turncashReader.read();
      } catch (err) {
        if (err instanceof TurncashReadError) throw new AppError(`${err.message} Nothing was changed.`, 502);
        throw err;
      }

      const result = matchTurncash(snapshot.phones, brandArgs, modelArgs);

      const changes = result.pairs
        .filter((p) => p.ourPrice !== p.turncashPrice)
        .sort((a, b) => a.brandName.localeCompare(b.brandName) || a.modelName.localeCompare(b.modelName) || a.ourPrice - b.ourPrice);

      const sync = await PriceSyncModel.create({
        source,
        status: 'SCANNED',
        scannedAt: snapshot.fetchedAt,
        scannedBy,
        turncash: {
          revision: snapshot.revision,
          catalogue: snapshot.catalogue,
          brandPages: snapshot.brandPages,
          modelsOnPages: snapshot.modelsOnPages,
          phones: snapshot.phones.length,
          variants: snapshot.phones.reduce((s, p) => s + p.variants.length, 0),
          hidden: snapshot.hidden,
          noPrice: snapshot.noPrice,
        },
        summary: {
          compared: result.pairs.length,
          same: result.pairs.length - changes.length,
          different: changes.length,
          turncashHigher: changes.filter((c) => c.turncashPrice > c.ourPrice).length,
          turncashLower: changes.filter((c) => c.turncashPrice < c.ourPrice).length,
          turncashOnlyModels: result.turncashOnlyModels.length,
          turncashOnlyVariants: result.turncashOnlyVariants.length,
          ourModelsNotOnTurncash: result.ourModelsNotOnTurncash.length,
          ourVariantsNotOnTurncash: result.ourVariantsNotOnTurncash.length,
        },
        changes,
        turncashOnlyModels: result.turncashOnlyModels,
        turncashOnlyVariants: result.turncashOnlyVariants,
        ourModelsNotOnTurncash: result.ourModelsNotOnTurncash,
        ourVariantsNotOnTurncash: result.ourVariantsNotOnTurncash,
        nameDifferences: result.nameDifferences,
      });

      // Housekeeping: scans nobody applied, after a month (they never changed anything)
      await PriceSyncModel.deleteMany({ status: 'SCANNED', scannedAt: { $lt: new Date(Date.now() - KEEP_UNAPPLIED_DAYS * 86_400_000) } });

        scanJobState.lastSyncId = String(sync._id);
        return sync;
      } catch (err: any) {
        scanJobState.lastError = err?.message || 'Scan failed.';
        throw err;
      } finally {
        scanRunning = false;
        scanJobState.running = false;
      }
    }

  /** GET /pricing/turncash/scan-status */
  public static async scanStatus(_req: AuthenticatedAdminRequest, res: Response) {
    res.status(200).json({ success: true, data: { ...scanJobState } });
  }

  /** Reads turncash.in, dofy.in, cashify.in, or all 3 (lowest price), compares with ours and saves the result. */
  public static async scan(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const source = normalizeSource(req.body?.source ?? req.query?.source);
      const brandSlug = typeof (req.body?.brandSlug ?? req.query?.brandSlug) === 'string'
        ? String(req.body?.brandSlug ?? req.query?.brandSlug).trim()
        : undefined;
      const runAsync = Boolean(req.body?.async === true || req.query?.async === 'true');

      if (runAsync) {
        if (scanRunning) {
          return next(new AppError('A price scan is already running. Please wait for it to finish.', 409));
        }
        const scanActor = actor(req);
        void PriceSyncController.runScan(scanActor, { source, brandSlug }).catch((err) => {
          console.error('[PriceSyncController] Background scan failed:', err);
        });
        return res.status(202).json({
          success: true,
          async: true,
          message: 'Full competitor scan started in background.',
          data: { running: true, source, brandSlug: brandSlug || null },
        });
      }

      const sync = await PriceSyncController.runScan(actor(req), { source, brandSlug });
      res.status(201).json({ success: true, data: sync });
    } catch (err) {
      next(err);
    }
  }

  public static async list(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const rawSource = typeof req.query.source === 'string' ? req.query.source.trim().toUpperCase() : '';
      const filter: Record<string, any> = {};
      if (rawSource === 'DOFY' || rawSource === 'CASHIFY' || rawSource === 'LOWEST_ALL' || rawSource === 'HIGHEST_ALL') {
        filter.source = rawSource;
      } else if (rawSource === 'TURNCASH') {
        filter.$or = [{ source: 'TURNCASH' }, { source: { $exists: false } }, { source: null }];
      }
      const syncs = await PriceSyncModel.find(filter).select(SUMMARY_FIELDS).sort({ scannedAt: -1 }).limit(20).lean();
      res.status(200).json({ success: true, data: syncs, meta: { scanValidMinutes: SCAN_VALID_MINUTES } });
    } catch (err) {
      next(err);
    }
  }

  public static async get(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      if (!validId(req.params.id)) return next(new AppError('Scan not found.', 404));
      const sync = await PriceSyncModel.findById(req.params.id).lean();
      if (!sync) return next(new AppError('Scan not found.', 404));
      res.status(200).json({ success: true, data: sync, meta: { scanValidMinutes: SCAN_VALID_MINUTES } });
    } catch (err) {
      next(err);
    }
  }

  /** Core price-update logic shared by manual Apply and scheduled Auto-Sync. */
  public static async applyChanges(
    syncId: string,
    variantIds: string[],
    appliedBy: { adminId?: string; name?: string },
    req?: AuthenticatedAdminRequest
  ) {
    const fresh = new Date(Date.now() - SCAN_VALID_MINUTES * 60_000);
    const sync = await PriceSyncModel.findOneAndUpdate(
      { _id: syncId, status: 'SCANNED', scannedAt: { $gte: fresh } },
      { $set: { status: 'APPLYING' } },
      { new: true }
    );
    if (!sync) {
      const existing = await PriceSyncModel.findById(syncId).select('status scannedAt').lean();
      if (!existing) throw new AppError('Scan not found.', 404);
      if (existing.status !== 'SCANNED') throw new AppError('This scan was already used to update prices.', 409);
      throw new AppError(`This scan is more than ${SCAN_VALID_MINUTES} minutes old and Turncash may have changed since. Scan again.`, 409);
    }

    try {
      const wanted = new Set(variantIds.map(String));
      const chosen = sync.changes.filter((c) => wanted.has(String(c.variantId)));
      if (chosen.length === 0) throw new AppError('None of the chosen prices are in this scan.', 400);

      const modelIds = [...new Set(chosen.map((c) => String(c.modelId)))];
      const [models, variants] = await Promise.all([
        SmartphoneModel.find({ _id: { $in: modelIds } }).select('name basePrice').lean(),
        StorageVariantModel.find({ modelId: { $in: modelIds } }).select('modelId capacity priceModifier isPublished').lean(),
      ]);
      const modelById = new Map(models.map((m) => [String(m._id), m]));

      const skipped: Array<{ variantId: any; modelName: string; variant: string; reason: string }> = [];
      const writes: PriceSyncModelWrite[] = [];
      let count = 0;

      for (const modelId of modelIds) {
        const model = modelById.get(modelId);
        const mine = chosen.filter((c) => String(c.modelId) === modelId);
        if (!model) {
          for (const c of mine) skipped.push({ variantId: c.variantId, modelName: c.modelName, variant: c.variant, reason: 'Phone no longer in the catalogue' });
          continue;
        }
        const all = variants.filter((v) => String(v.modelId) === modelId);
        const price = new Map(all.map((v) => [String(v._id), priceOf(model.basePrice, v.priceModifier)]));
        const target = new Map<string, number>();
        for (const c of mine) {
          const v = all.find((x) => String(x._id) === String(c.variantId));
          if (!v || v.isPublished === false) {
            skipped.push({ variantId: c.variantId, modelName: c.modelName, variant: c.variant, reason: 'Variant no longer listed' });
          } else if (price.get(String(v._id)) !== c.ourPrice) {
            skipped.push({ variantId: c.variantId, modelName: c.modelName, variant: c.variant, reason: 'Price was changed after the scan' });
          } else if (!Number.isInteger(c.turncashPrice) || c.turncashPrice <= 0) {
            skipped.push({ variantId: c.variantId, modelName: c.modelName, variant: c.variant, reason: 'Turncash price is not valid' });
          } else {
            target.set(String(v._id), c.turncashPrice);
          }
        }
        if (target.size === 0) continue;

        // Base price = the lowest variant price; every other variant keeps its exact price
        const after = new Map(all.map((v) => [String(v._id), target.get(String(v._id)) ?? price.get(String(v._id))!]));
        const basePriceAfter = Math.min(...after.values());
        const write: PriceSyncModelWrite = {
          modelId: model._id as any,
          modelName: model.name,
          basePriceBefore: Number(model.basePrice) || 0,
          basePriceAfter,
          variants: [],
        };
        for (const v of all) {
          const modifierBefore = Number(v.priceModifier) || 0;
          const modifierAfter = after.get(String(v._id))! - basePriceAfter;
          if (modifierBefore !== modifierAfter || target.has(String(v._id))) {
            write.variants.push({
              variantId: v._id as any,
              capacity: v.capacity,
              modifierBefore,
              modifierAfter,
              priceBefore: price.get(String(v._id))!,
              priceAfter: after.get(String(v._id))!,
            });
          }
        }
        writes.push(write);
        count += target.size;
      }

      // Record what will change first, so it can always be undone
      sync.applied = { at: new Date(), by: appliedBy, count, skipped, models: writes } as any;
      await sync.save();

      if (writes.length > 0) {
        await SmartphoneModel.bulkWrite(writes.map((w) => ({ updateOne: { filter: { _id: w.modelId }, update: { $set: { basePrice: w.basePriceAfter } } } })));
        const variantOps = writes.flatMap((w) =>
          w.variants.filter((v) => v.modifierBefore !== v.modifierAfter).map((v) => ({ updateOne: { filter: { _id: v.variantId }, update: { $set: { priceModifier: v.modifierAfter } } } }))
        );
        if (variantOps.length > 0) await StorageVariantModel.bulkWrite(variantOps);
      }
      sync.status = 'APPLIED';
      await sync.save();

      await logAuditEvent({
        req,
        actorType: appliedBy.adminId ? 'ADMIN' : 'SYSTEM',
        actorId: appliedBy.adminId || undefined,
        actorEmail: req?.admin?.email || 'autosync@genietn.in',
        action: 'TURNCASH_PRICE_UPDATE',
        resourceType: 'PriceSync',
        resourceId: String(sync._id),
        diff: { pricesChanged: count, skipped: skipped.length, phones: writes.length, turncashRevision: sync.turncash?.revision, mode: appliedBy.adminId ? 'manual' : 'auto' },
      });

      return { sync, count };
    } catch (err) {
      // Nothing was written yet: the scan can be used again
      if (sync.status === 'APPLYING' && !sync.applied) await PriceSyncModel.updateOne({ _id: sync._id }, { $set: { status: 'SCANNED' } });
      throw err;
    }
  }

  /**
   * Sets the chosen prices to Turncash's. Each price changes only if it's still what the scan saw.
   * Other variants of the same phone keep their exact price.
   */
  public static async apply(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      if (!validId(id)) return next(new AppError('Scan not found.', 404));
      const variantIds: unknown = req.body?.variantIds;
      if (!Array.isArray(variantIds) || variantIds.length === 0 || !variantIds.every(validId)) {
        return next(new AppError('Choose at least one price to update.', 400));
      }

      const { sync, count } = await PriceSyncController.applyChanges(id, variantIds as string[], actor(req), req);
      res.status(200).json({ success: true, message: `${count} price${count === 1 ? '' : 's'} updated.`, data: sync });
    } catch (err) {
      next(err);
    }
  }

  /** Puts back the prices an update changed, for every phone nobody has re-priced since. */
  public static async undo(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      if (!validId(id)) return next(new AppError('Scan not found.', 404));
      // Also an update that stopped half-way (server restart): each phone is only put back if its prices
      // are still exactly what the update set
      const stuck = new Date(Date.now() - 5 * 60_000);
      const sync = await PriceSyncModel.findOneAndUpdate(
        { _id: id, $or: [{ status: 'APPLIED' }, { status: 'APPLYING', 'applied.at': { $lt: stuck } }] },
        { $set: { status: 'UNDOING' } },
        { new: true }
      );
      if (!sync) {
        const existing = await PriceSyncModel.findById(id).select('status').lean();
        if (!existing) return next(new AppError('Scan not found.', 404));
        return next(new AppError(existing.status === 'UNDONE' ? 'This update was already undone.' : 'Only an applied update can be undone.', 409));
      }

      const writes = sync.applied?.models || [];
      let restored = 0;
      let skipped: Array<{ modelName: string; reason: string }> = [];
      try {
        const [models, variants] = await Promise.all([
          SmartphoneModel.find({ _id: { $in: writes.map((w) => w.modelId) } }).select('basePrice').lean(),
          StorageVariantModel.find({ _id: { $in: writes.flatMap((w) => w.variants.map((v) => v.variantId)) } }).select('priceModifier').lean(),
        ]);
        const baseNow = new Map(models.map((m) => [String(m._id), Number(m.basePrice) || 0]));
        const modifierNow = new Map(variants.map((v) => [String(v._id), Number(v.priceModifier) || 0]));

        const modelOps: any[] = [];
        const variantOps: any[] = [];
        for (const w of writes) {
          const untouched =
            baseNow.get(String(w.modelId)) === w.basePriceAfter && w.variants.every((v) => modifierNow.get(String(v.variantId)) === v.modifierAfter);
          if (!untouched) {
            skipped.push({ modelName: w.modelName, reason: baseNow.has(String(w.modelId)) ? 'Prices were changed after this update' : 'Phone no longer in the catalogue' });
            continue;
          }
          modelOps.push({ updateOne: { filter: { _id: w.modelId }, update: { $set: { basePrice: w.basePriceBefore } } } });
          for (const v of w.variants) {
            if (v.modifierBefore !== v.modifierAfter) variantOps.push({ updateOne: { filter: { _id: v.variantId }, update: { $set: { priceModifier: v.modifierBefore } } } });
            if (v.priceBefore !== v.priceAfter) restored++;
          }
        }
        if (modelOps.length > 0) await SmartphoneModel.bulkWrite(modelOps);
        if (variantOps.length > 0) await StorageVariantModel.bulkWrite(variantOps);

        sync.status = 'UNDONE';
        sync.undone = { at: new Date(), by: actor(req), restored, skipped } as any;
        await sync.save();
      } catch (undoErr) {
        // Restore previous status so the sync does not stay permanently stuck in UNDOING
        await PriceSyncModel.updateOne({ _id: sync._id, status: 'UNDOING' }, { $set: { status: 'APPLIED' } }).catch(() => {});
        throw undoErr;
      }

      await logAuditEvent({
        req,
        actorType: 'ADMIN',
        actorId: req.admin?.id,
        actorEmail: req.admin?.email,
        action: 'TURNCASH_PRICE_UPDATE_UNDO',
        resourceType: 'PriceSync',
        resourceId: String(sync._id),
        diff: { pricesRestored: restored, phonesSkipped: skipped.length },
      });

      res.status(200).json({ success: true, message: `${restored} price${restored === 1 ? '' : 's'} put back.`, data: sync });
    } catch (err) {
      next(err);
    }
  }

  /** GET /pricing/turncash/auto-sync: returns scheduled 11 AM & 6 PM IST auto-sync toggle state & last run info. */
  public static async getAutoSync(_req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const data = await TurncashAutoSyncService.getSettings();
      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  /** PUT /pricing/turncash/auto-sync: toggles automatic 11 AM & 6 PM IST Turncash sync ON or OFF. */
  public static async setAutoSync(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const enabled = req.body?.enabled;
      if (typeof enabled !== 'boolean') {
        return next(new AppError('enabled (boolean) is required.', 400));
      }
      const data = await TurncashAutoSyncService.setEnabled(enabled, req.admin?.id);
      await logAuditEvent({
        req,
        actorType: 'ADMIN',
        actorId: req.admin?.id,
        actorEmail: req.admin?.email,
        action: 'TURNCASH_AUTO_SYNC_TOGGLE',
        resourceType: 'AppSetting',
        resourceId: 'turncash_auto_sync',
        diff: { enabled: data.enabled },
      });
      res.status(200).json({
        success: true,
        message: `Turncash Auto-Sync turned ${data.enabled ? 'ON' : 'OFF'}.`,
        data,
      });
    } catch (err) {
      next(err);
    }
  }
}
