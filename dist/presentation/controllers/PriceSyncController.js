"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PriceSyncController = exports.SCAN_VALID_MINUTES = exports.cashifyReader = exports.dofyReader = exports.turncashReader = void 0;
const mongoose_1 = __importDefault(require("mongoose"));
const Brand_js_1 = require("../../infrastructure/database/models/Brand.js");
const SmartphoneModel_js_1 = require("../../infrastructure/database/models/SmartphoneModel.js");
const StorageVariant_js_1 = require("../../infrastructure/database/models/StorageVariant.js");
const PriceSync_js_1 = require("../../infrastructure/database/models/PriceSync.js");
const turncashSource_js_1 = require("../../infrastructure/pricing/turncash/turncashSource.js");
const dofySource_js_1 = require("../../infrastructure/pricing/competitors/dofySource.js");
const cashifySource_js_1 = require("../../infrastructure/pricing/competitors/cashifySource.js");
const turncashMatch_js_1 = require("../../infrastructure/pricing/turncash/turncashMatch.js");
const TurncashAutoSyncService_js_1 = require("../../infrastructure/pricing/turncash/TurncashAutoSyncService.js");
const types_js_1 = require("../../shared/types.js");
const audit_middleware_js_1 = require("../middlewares/audit.middleware.js");
const phonePriceHistory_js_1 = require("../../application/phonePriceHistory.js");
/** Swappable in tests (the real ones read turncash.in, dofy.in, cashify.in). */
exports.turncashReader = { read: () => (0, turncashSource_js_1.readTurncashPrices)() };
exports.dofyReader = { read: (brandSlug) => (0, dofySource_js_1.readDofyPrices)(brandSlug) };
exports.cashifyReader = { read: (brandSlug) => (0, cashifySource_js_1.readCashifyPrices)(brandSlug) };
/** A scan is applied only while it's fresh: Turncash changes prices often. */
exports.SCAN_VALID_MINUTES = 60;
/** Scans nobody applied are kept this long. */
const KEEP_UNAPPLIED_DAYS = 30;
let scanRunning = false;
const scanJobState = {
    running: false,
    source: null,
    brandSlug: null,
    startedAt: null,
    lastError: null,
    lastSyncId: null,
};
const actor = (req) => ({ adminId: req.admin?.id, name: req.admin?.fullName });
const priceOf = (basePrice, modifier) => Math.max(0, Math.round((Number(basePrice) || 0) + (Number(modifier) || 0)));
const validId = (id) => typeof id === 'string' && mongoose_1.default.Types.ObjectId.isValid(id);
const parseRamStorage = (capacity) => {
    const parts = capacity.split('/').map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2)
        return { ram: parts[0], storage: parts.slice(1).join(' / ') };
    return { storage: parts[0] || capacity.trim() };
};
const slugifyModel = (text) => text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
const normalizeModelKey = (brandName, modelName) => {
    const b = brandName.toLowerCase().replace(/[^a-z0-9]/g, '');
    let m = modelName.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (b && m.startsWith(b))
        m = m.slice(b.length);
    return `${b}::${m}`;
};
/** History list: everything but the long lists. */
const SUMMARY_FIELDS = 'source status scannedAt scannedBy turncash.revision turncash.catalogue summary applied.at applied.by applied.count undone.at undone.by undone.restored createdAt';
const normalizeSource = (raw) => {
    const s = String(raw || '').trim().toUpperCase();
    if (s === 'DOFY' || s === 'CASHIFY' || s === 'LOWEST_ALL' || s === 'HIGHEST_ALL')
        return s;
    return 'TURNCASH';
};
class PriceSyncController {
    /** All retained changes for one stable model ID, with pagination applied after event sorting. */
    static async phoneTimeline(req, res, next) {
        try {
            if (!validId(req.params.modelId))
                return next(new types_js_1.AppError('Invalid phone ID.', 400));
            const page = Number(req.query.page || 1);
            const limit = Number(req.query.limit || 25);
            if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
                return next(new types_js_1.AppError('Page must be a positive integer and limit must be between 1 and 100.', 400));
            }
            const [result] = await PriceSync_js_1.PriceSyncModel.aggregate((0, phonePriceHistory_js_1.phonePriceHistoryPipeline)(new mongoose_1.default.Types.ObjectId(req.params.modelId), page, limit));
            const total = result?.total?.[0]?.count || 0;
            res.status(200).json({ success: true, data: result?.data || [], meta: { page, limit, total, totalPages: Math.ceil(total / limit), scope: 'all-recorded-history' } });
        }
        catch (err) {
            next(err);
        }
    }
    /** Core competitor price scan logic shared by Turncash, Dofy, Cashify, Lowest-All-3, and scheduled auto-sync. */
    static async runScan(scannedBy, options) {
        if (scanRunning)
            throw new types_js_1.AppError('A price scan is already running. Please wait for it to finish.', 409);
        scanRunning = true;
        const source = normalizeSource(options?.source);
        const brandSlug = typeof options?.brandSlug === 'string' && options.brandSlug.trim() ? options.brandSlug.trim().toLowerCase() : undefined;
        scanJobState.running = true;
        scanJobState.source = source;
        scanJobState.brandSlug = brandSlug || null;
        scanJobState.startedAt = new Date().toISOString();
        scanJobState.lastError = null;
        try {
            const [brands, allModels] = await Promise.all([
                Brand_js_1.BrandModel.find({}).select('name slug').lean(),
                SmartphoneModel_js_1.SmartphoneModel.find({ ...(0, SmartphoneModel_js_1.deviceCategoryFilter)('phone'), isArchived: { $ne: true } }).select('name brandId basePrice').lean(),
            ]);
            const matchedBrand = brandSlug
                ? brands.find((b) => b.slug.toLowerCase() === brandSlug ||
                    b.name.toLowerCase() === brandSlug ||
                    (brandSlug === 'google' && b.slug.toLowerCase() === 'google-pixel'))
                : undefined;
            const models = matchedBrand
                ? allModels.filter((m) => String(m.brandId) === String(matchedBrand._id))
                : allModels;
            const variants = await StorageVariant_js_1.StorageVariantModel.find({ modelId: { $in: models.map((m) => m._id) }, isPublished: true })
                .select('modelId capacity priceModifier')
                .lean();
            const variantsByModel = new Map();
            for (const v of variants) {
                const key = String(v.modelId);
                if (!variantsByModel.has(key))
                    variantsByModel.set(key, []);
                variantsByModel.get(key).push({ _id: String(v._id), capacity: v.capacity, priceModifier: Number(v.priceModifier) || 0 });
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
                    exports.turncashReader.read(),
                    exports.dofyReader.read(brandSlug),
                    exports.cashifyReader.read(brandSlug),
                ]);
                const tcSnap = tcRes.status === 'fulfilled' ? tcRes.value : null;
                const dofySnap = dofyRes.status === 'fulfilled' ? dofyRes.value : null;
                const cashifySnap = cashifyRes.status === 'fulfilled' ? cashifyRes.value : null;
                if (!tcSnap && !dofySnap && !cashifySnap) {
                    throw new types_js_1.AppError('Could not read any competitor website (Turncash, Dofy, Cashify). Nothing was changed.', 502);
                }
                // If scanning a specific brand, filter Turncash phones to that brand too for apples-to-apples totals
                const tcPhones = tcSnap
                    ? brandSlug
                        ? tcSnap.phones.filter((p) => p.brandSlug.toLowerCase() === brandSlug || (brandSlug === 'google' && p.brandSlug.toLowerCase() === 'google-pixel'))
                        : tcSnap.phones
                    : [];
                const tcMatch = tcSnap ? (0, turncashMatch_js_1.matchTurncash)(tcPhones, brandArgs, modelArgs) : null;
                const dofyMatch = dofySnap ? (0, turncashMatch_js_1.matchTurncash)(dofySnap.phones, brandArgs, modelArgs) : null;
                const cashifyMatch = cashifySnap ? (0, turncashMatch_js_1.matchTurncash)(cashifySnap.phones, brandArgs, modelArgs) : null;
                const byVariant = new Map();
                const ingest = (pairs, key) => {
                    for (const p of pairs || []) {
                        const id = String(p.variantId);
                        const cur = byVariant.get(id) || {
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
                        if (!cur.url && p.url)
                            cur.url = p.url;
                        byVariant.set(id, cur);
                    }
                };
                ingest(tcMatch?.pairs, 'turncashSitePrice');
                ingest(dofyMatch?.pairs, 'dofyPrice');
                ingest(cashifyMatch?.pairs, 'cashifyPrice');
                const activeExtra = source === 'HIGHEST_ALL' ? (await TurncashAutoSyncService_js_1.TurncashAutoSyncService.getSettings()).extraAmount : 0;
                const allMatched = [...byVariant.values()];
                const changes = allMatched
                    .map((e) => {
                    const candidates = [];
                    if (typeof e.turncashSitePrice === 'number' && e.turncashSitePrice > 0)
                        candidates.push({ src: 'TURNCASH', price: e.turncashSitePrice });
                    if (typeof e.dofyPrice === 'number' && e.dofyPrice > 0)
                        candidates.push({ src: 'DOFY', price: e.dofyPrice });
                    if (typeof e.cashifyPrice === 'number' && e.cashifyPrice > 0)
                        candidates.push({ src: 'CASHIFY', price: e.cashifyPrice });
                    const isHighest = source === 'HIGHEST_ALL';
                    candidates.sort((a, b) => (isHighest ? b.price - a.price : a.price - b.price));
                    const best = candidates[0];
                    if (!best)
                        return null;
                    return {
                        ...e,
                        turncashPrice: Math.max(0, best.price + (isHighest ? activeExtra : 0)),
                        ...(isHighest ? { highestSource: best.src } : { lowestSource: best.src }),
                    };
                })
                    .filter((c) => Boolean(c && c.ourPrice !== c.turncashPrice))
                    .sort((a, b) => a.brandName.localeCompare(b.brandName) || a.modelName.localeCompare(b.modelName) || a.ourPrice - b.ourPrice);
                const shouldAutoAdd = options?.autoAddNew !== false && source === 'HIGHEST_ALL';
                const autoAddedVariants = [];
                const autoAddedModels = [];
                // Collect & merge missing variants for existing models (pick highest price across all 3 sites)
                const missingVariantMap = new Map();
                const ingestMissingVariants = (items, srcLabel) => {
                    for (const item of items || []) {
                        if (!item.price || item.price <= 0)
                            continue;
                        const vKey = `${item.modelId}::${item.variant.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
                        const cur = missingVariantMap.get(vKey);
                        if (!cur || item.price > cur.price) {
                            missingVariantMap.set(vKey, {
                                modelId: String(item.modelId),
                                brandName: item.brandName,
                                modelName: item.modelName,
                                variant: item.variant,
                                price: Math.round(item.price),
                                source: srcLabel,
                            });
                        }
                    }
                };
                ingestMissingVariants(tcMatch?.turncashOnlyVariants, 'TURNCASH');
                ingestMissingVariants(dofyMatch?.turncashOnlyVariants, 'DOFY');
                ingestMissingVariants(cashifyMatch?.turncashOnlyVariants, 'CASHIFY');
                // Collect & merge missing models (pick highest price per variant across all 3 sites)
                const missingModelMap = new Map();
                const ingestMissingModels = (items, srcLabel) => {
                    for (const m of items || []) {
                        const validVars = (m.variants || []).filter((v) => v.price > 0);
                        if (validVars.length === 0)
                            continue;
                        const mKey = normalizeModelKey(m.brandName, m.model);
                        let entry = missingModelMap.get(mKey);
                        if (!entry) {
                            entry = { brandName: m.brandName, modelName: m.model.trim(), source: srcLabel, variants: new Map() };
                            missingModelMap.set(mKey, entry);
                        }
                        for (const v of validVars) {
                            const vKey = v.variant.toLowerCase().replace(/[^a-z0-9]/g, '');
                            const curV = entry.variants.get(vKey);
                            if (!curV || v.price > curV.price) {
                                entry.variants.set(vKey, { variant: v.variant, price: Math.round(v.price), source: srcLabel });
                            }
                        }
                    }
                };
                ingestMissingModels(tcMatch?.turncashOnlyModels, 'TURNCASH');
                ingestMissingModels(dofyMatch?.turncashOnlyModels, 'DOFY');
                ingestMissingModels(cashifyMatch?.turncashOnlyModels, 'CASHIFY');
                if (shouldAutoAdd) {
                    const modelBaseById = new Map(modelArgs.map((m) => [m._id, m.basePrice]));
                    for (const mv of missingVariantMap.values()) {
                        const existingVar = await StorageVariant_js_1.StorageVariantModel.findOne({ modelId: mv.modelId, capacity: mv.variant }).lean();
                        if (existingVar)
                            continue;
                        const base = modelBaseById.get(mv.modelId) ?? mv.price;
                        const { ram, storage } = parseRamStorage(mv.variant);
                        try {
                            const createdVar = await StorageVariant_js_1.StorageVariantModel.create({
                                modelId: new mongoose_1.default.Types.ObjectId(mv.modelId),
                                capacity: mv.variant,
                                ram,
                                storage,
                                priceModifier: Math.round(mv.price - base),
                                isPublished: true,
                            });
                            autoAddedVariants.push({
                                modelId: new mongoose_1.default.Types.ObjectId(mv.modelId),
                                variantId: createdVar._id,
                                brandName: mv.brandName,
                                modelName: mv.modelName,
                                variant: mv.variant,
                                price: mv.price,
                                source: mv.source,
                            });
                        }
                        catch {
                            // Ignore duplicate capacity race conditions
                        }
                    }
                    const brandByName = new Map();
                    for (const b of brands) {
                        brandByName.set(b.name.toLowerCase(), b);
                        brandByName.set(b.slug.toLowerCase(), b);
                    }
                    const existingModelKeys = new Set(allModels.map((m) => {
                        const bName = brands.find((b) => String(b._id) === String(m.brandId))?.name || '';
                        return normalizeModelKey(bName, m.name);
                    }));
                    for (const [mKey, mm] of missingModelMap.entries()) {
                        if (existingModelKeys.has(mKey))
                            continue;
                        const brandDoc = brandByName.get(mm.brandName.toLowerCase()) ||
                            brandByName.get(slugifyModel(mm.brandName)) ||
                            (mm.brandName.toLowerCase() === 'google' ? brandByName.get('google-pixel') : undefined);
                        if (!brandDoc)
                            continue;
                        const variantsList = [...mm.variants.values()].sort((a, b) => a.price - b.price);
                        if (variantsList.length === 0)
                            continue;
                        // Strip redundant brand prefix if competitor repeated it (e.g. "Apple iPhone 18" -> "iPhone 18")
                        let cleanName = mm.modelName;
                        if (cleanName.toLowerCase().startsWith(`${brandDoc.name.toLowerCase()} `)) {
                            cleanName = cleanName.slice(brandDoc.name.length + 1).trim();
                        }
                        const baseSlug = slugifyModel(`${brandDoc.slug}-${cleanName}`) || slugifyModel(cleanName);
                        let slug = baseSlug;
                        let suffix = 2;
                        while (await SmartphoneModel_js_1.SmartphoneModel.exists({ slug })) {
                            slug = `${baseSlug}-${suffix++}`;
                        }
                        const basePrice = variantsList[0].price;
                        const defaultImage = '/default-phone.svg';
                        const createdModel = await SmartphoneModel_js_1.SmartphoneModel.create({
                            brandId: brandDoc._id,
                            name: cleanName,
                            slug,
                            releaseYear: new Date().getFullYear(),
                            imageUrl: defaultImage,
                            basePrice,
                            category: 'phone',
                            isPublished: true,
                            isArchived: false,
                        });
                        existingModelKeys.add(mKey);
                        const addedVarsForModel = [];
                        for (const v of variantsList) {
                            const { ram, storage } = parseRamStorage(v.variant);
                            try {
                                await StorageVariant_js_1.StorageVariantModel.create({
                                    modelId: createdModel._id,
                                    capacity: v.variant,
                                    ram,
                                    storage,
                                    priceModifier: Math.round(v.price - basePrice),
                                    isPublished: true,
                                });
                                addedVarsForModel.push({ variant: v.variant, price: v.price });
                            }
                            catch {
                                // Ignore duplicate variant
                            }
                        }
                        autoAddedModels.push({
                            modelId: createdModel._id,
                            brandName: brandDoc.name,
                            modelName: cleanName,
                            basePrice,
                            imageUrl: defaultImage,
                            source: variantsList[variantsList.length - 1].source,
                            variants: addedVarsForModel,
                        });
                    }
                }
                const sync = await PriceSync_js_1.PriceSyncModel.create({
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
                        variants: (tcSnap?.phones.reduce((s, p) => s + p.variants.length, 0) || 0) +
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
                        turncashOnlyModels: missingModelMap.size,
                        turncashOnlyVariants: missingVariantMap.size,
                        ourModelsNotOnTurncash: 0,
                        ourVariantsNotOnTurncash: 0,
                    },
                    changes,
                    turncashOnlyModels: [],
                    turncashOnlyVariants: [],
                    autoAddedModels,
                    autoAddedVariants,
                    ourModelsNotOnTurncash: [],
                    ourVariantsNotOnTurncash: [],
                    nameDifferences: [],
                });
                scanJobState.lastSyncId = String(sync._id);
                return sync;
            }
            let snapshot;
            try {
                if (source === 'DOFY')
                    snapshot = await exports.dofyReader.read(brandSlug);
                else if (source === 'CASHIFY')
                    snapshot = await exports.cashifyReader.read(brandSlug);
                else
                    snapshot = await exports.turncashReader.read();
            }
            catch (err) {
                if (err instanceof turncashSource_js_1.TurncashReadError)
                    throw new types_js_1.AppError(`${err.message} Nothing was changed.`, 502);
                throw err;
            }
            const result = (0, turncashMatch_js_1.matchTurncash)(snapshot.phones, brandArgs, modelArgs);
            const changes = result.pairs
                .filter((p) => p.ourPrice !== p.turncashPrice)
                .sort((a, b) => a.brandName.localeCompare(b.brandName) || a.modelName.localeCompare(b.modelName) || a.ourPrice - b.ourPrice);
            const sync = await PriceSync_js_1.PriceSyncModel.create({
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
            // Discard only scans that never changed anything. Auto-added phones/variants are history.
            await PriceSync_js_1.PriceSyncModel.deleteMany({
                status: 'SCANNED', scannedAt: { $lt: new Date(Date.now() - KEEP_UNAPPLIED_DAYS * 86_400_000) },
                'autoAddedModels.0': { $exists: false }, 'autoAddedVariants.0': { $exists: false },
                'applied.models.0': { $exists: false },
            });
            scanJobState.lastSyncId = String(sync._id);
            return sync;
        }
        catch (err) {
            scanJobState.lastError = err?.message || 'Scan failed.';
            throw err;
        }
        finally {
            scanRunning = false;
            scanJobState.running = false;
        }
    }
    /** GET /pricing/turncash/scan-status */
    static async scanStatus(_req, res) {
        res.status(200).json({ success: true, data: { ...scanJobState } });
    }
    /** Reads turncash.in, dofy.in, cashify.in, or all 3 (lowest price), compares with ours and saves the result. */
    static async scan(req, res, next) {
        try {
            const source = normalizeSource(req.body?.source ?? req.query?.source);
            const brandSlug = typeof (req.body?.brandSlug ?? req.query?.brandSlug) === 'string'
                ? String(req.body?.brandSlug ?? req.query?.brandSlug).trim()
                : undefined;
            const runAsync = Boolean(req.body?.async === true || req.query?.async === 'true');
            if (runAsync) {
                if (scanRunning) {
                    return next(new types_js_1.AppError('A price scan is already running. Please wait for it to finish.', 409));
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
        }
        catch (err) {
            next(err);
        }
    }
    static async list(req, res, next) {
        try {
            const rawSource = typeof req.query.source === 'string' ? req.query.source.trim().toUpperCase() : '';
            const filter = {};
            if (rawSource === 'HIGHEST_ALL') {
                filter.source = { $in: ['HIGHEST_ALL', 'EXTRA_ALL'] };
            }
            else if (rawSource === 'DOFY' || rawSource === 'CASHIFY' || rawSource === 'LOWEST_ALL' || rawSource === 'EXTRA_ALL') {
                filter.source = rawSource;
            }
            else if (rawSource === 'TURNCASH') {
                filter.$or = [{ source: 'TURNCASH' }, { source: { $exists: false } }, { source: null }];
            }
            const syncs = await PriceSync_js_1.PriceSyncModel.find(filter).select(SUMMARY_FIELDS).sort({ scannedAt: -1 }).limit(20).lean();
            res.status(200).json({ success: true, data: syncs, meta: { scanValidMinutes: exports.SCAN_VALID_MINUTES } });
        }
        catch (err) {
            next(err);
        }
    }
    static async get(req, res, next) {
        try {
            if (!validId(req.params.id))
                return next(new types_js_1.AppError('Scan not found.', 404));
            const sync = await PriceSync_js_1.PriceSyncModel.findById(req.params.id).lean();
            if (!sync)
                return next(new types_js_1.AppError('Scan not found.', 404));
            res.status(200).json({ success: true, data: sync, meta: { scanValidMinutes: exports.SCAN_VALID_MINUTES } });
        }
        catch (err) {
            next(err);
        }
    }
    /** Core price-update logic shared by manual Apply and scheduled Auto-Sync. */
    static async applyChanges(syncId, variantIds, appliedBy, req, extraAmount = 0) {
        const parsedExtra = Number.isFinite(Number(extraAmount)) ? Math.round(Number(extraAmount)) : 0;
        const fresh = new Date(Date.now() - exports.SCAN_VALID_MINUTES * 60_000);
        const sync = await PriceSync_js_1.PriceSyncModel.findOneAndUpdate({ _id: syncId, status: 'SCANNED', scannedAt: { $gte: fresh } }, { $set: { status: 'APPLYING' } }, { new: true });
        if (!sync) {
            const existing = await PriceSync_js_1.PriceSyncModel.findById(syncId).select('status scannedAt').lean();
            if (!existing)
                throw new types_js_1.AppError('Scan not found.', 404);
            if (existing.status !== 'SCANNED')
                throw new types_js_1.AppError('This scan was already used to update prices.', 409);
            throw new types_js_1.AppError(`This scan is more than ${exports.SCAN_VALID_MINUTES} minutes old and Turncash may have changed since. Scan again.`, 409);
        }
        try {
            const wanted = new Set(variantIds.map(String));
            const chosen = sync.changes.filter((c) => wanted.has(String(c.variantId)));
            if (chosen.length === 0)
                throw new types_js_1.AppError('None of the chosen prices are in this scan.', 400);
            const modelIds = [...new Set(chosen.map((c) => String(c.modelId)))];
            const [models, variants] = await Promise.all([
                SmartphoneModel_js_1.SmartphoneModel.find({ _id: { $in: modelIds } }).select('name basePrice').lean(),
                StorageVariant_js_1.StorageVariantModel.find({ modelId: { $in: modelIds } }).select('modelId capacity priceModifier isPublished').lean(),
            ]);
            const modelById = new Map(models.map((m) => [String(m._id), m]));
            const skipped = [];
            const writes = [];
            let count = 0;
            for (const modelId of modelIds) {
                const model = modelById.get(modelId);
                const mine = chosen.filter((c) => String(c.modelId) === modelId);
                if (!model) {
                    for (const c of mine)
                        skipped.push({ variantId: c.variantId, modelName: c.modelName, variant: c.variant, reason: 'Phone no longer in the catalogue' });
                    continue;
                }
                const all = variants.filter((v) => String(v.modelId) === modelId);
                const price = new Map(all.map((v) => [String(v._id), priceOf(model.basePrice, v.priceModifier)]));
                const target = new Map();
                for (const c of mine) {
                    const v = all.find((x) => String(x._id) === String(c.variantId));
                    if (!v || v.isPublished === false) {
                        skipped.push({ variantId: c.variantId, modelName: c.modelName, variant: c.variant, reason: 'Variant no longer listed' });
                    }
                    else if (price.get(String(v._id)) !== c.ourPrice) {
                        skipped.push({ variantId: c.variantId, modelName: c.modelName, variant: c.variant, reason: 'Price was changed after the scan' });
                    }
                    else if (!Number.isInteger(c.turncashPrice) || c.turncashPrice <= 0) {
                        skipped.push({ variantId: c.variantId, modelName: c.modelName, variant: c.variant, reason: 'Turncash price is not valid' });
                    }
                    else {
                        const finalTarget = Math.max(0, c.turncashPrice + parsedExtra);
                        if (finalTarget <= 0) {
                            skipped.push({ variantId: c.variantId, modelName: c.modelName, variant: c.variant, reason: 'Resulting price is not valid' });
                        }
                        else {
                            target.set(String(v._id), finalTarget);
                        }
                    }
                }
                if (target.size === 0)
                    continue;
                // Base price = the lowest variant price; every other variant keeps its exact price
                const after = new Map(all.map((v) => [String(v._id), target.get(String(v._id)) ?? price.get(String(v._id))]));
                const basePriceAfter = Math.min(...after.values());
                const write = {
                    modelId: model._id,
                    modelName: model.name,
                    basePriceBefore: Number(model.basePrice) || 0,
                    basePriceAfter,
                    variants: [],
                };
                for (const v of all) {
                    const modifierBefore = Number(v.priceModifier) || 0;
                    const modifierAfter = after.get(String(v._id)) - basePriceAfter;
                    if (modifierBefore !== modifierAfter || target.has(String(v._id))) {
                        write.variants.push({
                            variantId: v._id,
                            capacity: v.capacity,
                            modifierBefore,
                            modifierAfter,
                            priceBefore: price.get(String(v._id)),
                            priceAfter: after.get(String(v._id)),
                        });
                    }
                }
                writes.push(write);
                count += target.size;
            }
            // Record what will change first, so it can always be undone
            sync.applied = { at: new Date(), by: appliedBy, count, skipped, models: writes };
            await sync.save();
            if (writes.length > 0) {
                await SmartphoneModel_js_1.SmartphoneModel.bulkWrite(writes.map((w) => ({ updateOne: { filter: { _id: w.modelId }, update: { $set: { basePrice: w.basePriceAfter } } } })));
                const variantOps = writes.flatMap((w) => w.variants.filter((v) => v.modifierBefore !== v.modifierAfter).map((v) => ({ updateOne: { filter: { _id: v.variantId }, update: { $set: { priceModifier: v.modifierAfter } } } })));
                if (variantOps.length > 0)
                    await StorageVariant_js_1.StorageVariantModel.bulkWrite(variantOps);
            }
            sync.status = 'APPLIED';
            await sync.save();
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: appliedBy.adminId ? 'ADMIN' : 'SYSTEM',
                actorId: appliedBy.adminId || undefined,
                actorEmail: req?.admin?.email || 'autosync@genietn.in',
                action: 'TURNCASH_PRICE_UPDATE',
                resourceType: 'PriceSync',
                resourceId: String(sync._id),
                diff: { pricesChanged: count, skipped: skipped.length, phones: writes.length, extraAmount: parsedExtra, turncashRevision: sync.turncash?.revision, mode: appliedBy.adminId ? 'manual' : 'auto' },
            });
            return { sync, count };
        }
        catch (err) {
            // Nothing was written yet: the scan can be used again
            if (sync.status === 'APPLYING' && !sync.applied)
                await PriceSync_js_1.PriceSyncModel.updateOne({ _id: sync._id }, { $set: { status: 'SCANNED' } });
            throw err;
        }
    }
    /**
     * Sets the chosen prices to Turncash's. Each price changes only if it's still what the scan saw.
     * Other variants of the same phone keep their exact price.
     */
    static async apply(req, res, next) {
        try {
            const { id } = req.params;
            if (!validId(id))
                return next(new types_js_1.AppError('Scan not found.', 404));
            const variantIds = req.body?.variantIds;
            if (!Array.isArray(variantIds) || variantIds.length === 0 || !variantIds.every(validId)) {
                return next(new types_js_1.AppError('Choose at least one price to update.', 400));
            }
            const rawExtra = req.body?.extraAmount;
            const extraAmount = rawExtra === undefined || rawExtra === null || rawExtra === '' ? 0 : Number(rawExtra);
            if (!Number.isFinite(extraAmount) || extraAmount < -100000 || extraAmount > 100000) {
                return next(new types_js_1.AppError('Extra amount must be a valid number.', 400));
            }
            const { sync, count } = await PriceSyncController.applyChanges(id, variantIds, actor(req), req, Math.round(extraAmount));
            res.status(200).json({ success: true, message: `${count} price${count === 1 ? '' : 's'} updated.`, data: sync });
        }
        catch (err) {
            next(err);
        }
    }
    /** Puts back the prices an update changed, for every phone nobody has re-priced since. */
    static async undo(req, res, next) {
        try {
            const { id } = req.params;
            if (!validId(id))
                return next(new types_js_1.AppError('Scan not found.', 404));
            // Also an update that stopped half-way (server restart): each phone is only put back if its prices
            // are still exactly what the update set
            const stuck = new Date(Date.now() - 5 * 60_000);
            const sync = await PriceSync_js_1.PriceSyncModel.findOneAndUpdate({ _id: id, $or: [{ status: 'APPLIED' }, { status: 'APPLYING', 'applied.at': { $lt: stuck } }] }, { $set: { status: 'UNDOING' } }, { new: true });
            if (!sync) {
                const existing = await PriceSync_js_1.PriceSyncModel.findById(id).select('status').lean();
                if (!existing)
                    return next(new types_js_1.AppError('Scan not found.', 404));
                return next(new types_js_1.AppError(existing.status === 'UNDONE' ? 'This update was already undone.' : 'Only an applied update can be undone.', 409));
            }
            const writes = sync.applied?.models || [];
            let restored = 0;
            let skipped = [];
            try {
                const [models, variants] = await Promise.all([
                    SmartphoneModel_js_1.SmartphoneModel.find({ _id: { $in: writes.map((w) => w.modelId) } }).select('basePrice').lean(),
                    StorageVariant_js_1.StorageVariantModel.find({ _id: { $in: writes.flatMap((w) => w.variants.map((v) => v.variantId)) } }).select('priceModifier').lean(),
                ]);
                const baseNow = new Map(models.map((m) => [String(m._id), Number(m.basePrice) || 0]));
                const modifierNow = new Map(variants.map((v) => [String(v._id), Number(v.priceModifier) || 0]));
                const modelOps = [];
                const variantOps = [];
                for (const w of writes) {
                    const untouched = baseNow.get(String(w.modelId)) === w.basePriceAfter && w.variants.every((v) => modifierNow.get(String(v.variantId)) === v.modifierAfter);
                    if (!untouched) {
                        skipped.push({ modelName: w.modelName, reason: baseNow.has(String(w.modelId)) ? 'Prices were changed after this update' : 'Phone no longer in the catalogue' });
                        continue;
                    }
                    modelOps.push({ updateOne: { filter: { _id: w.modelId }, update: { $set: { basePrice: w.basePriceBefore } } } });
                    for (const v of w.variants) {
                        if (v.modifierBefore !== v.modifierAfter)
                            variantOps.push({ updateOne: { filter: { _id: v.variantId }, update: { $set: { priceModifier: v.modifierBefore } } } });
                        if (v.priceBefore !== v.priceAfter)
                            restored++;
                    }
                }
                if (modelOps.length > 0)
                    await SmartphoneModel_js_1.SmartphoneModel.bulkWrite(modelOps);
                if (variantOps.length > 0)
                    await StorageVariant_js_1.StorageVariantModel.bulkWrite(variantOps);
                sync.status = 'UNDONE';
                sync.undone = { at: new Date(), by: actor(req), restored, skipped };
                await sync.save();
                if (sync.source === 'EXTRA_ALL' && writes.length > 0 && restored > 0) {
                    const delta = writes[0].basePriceAfter - writes[0].basePriceBefore;
                    if (delta !== 0)
                        await TurncashAutoSyncService_js_1.TurncashAutoSyncService.adjustExtraAmount(-delta);
                }
            }
            catch (undoErr) {
                // Restore previous status so the sync does not stay permanently stuck in UNDOING
                await PriceSync_js_1.PriceSyncModel.updateOne({ _id: sync._id, status: 'UNDOING' }, { $set: { status: 'APPLIED' } }).catch(() => { });
                throw undoErr;
            }
            await (0, audit_middleware_js_1.logAuditEvent)({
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
        }
        catch (err) {
            next(err);
        }
    }
    /** GET /pricing/turncash/auto-sync: returns scheduled 11 AM & 6 PM IST auto-sync toggle state & last run info. */
    static async getAutoSync(_req, res, next) {
        try {
            const data = await TurncashAutoSyncService_js_1.TurncashAutoSyncService.getSettings();
            res.status(200).json({ success: true, data });
        }
        catch (err) {
            next(err);
        }
    }
    /** PUT /pricing/turncash/auto-sync: toggles automatic 11 AM & 6 PM IST Turncash sync ON or OFF. */
    static async setAutoSync(req, res, next) {
        try {
            const enabled = req.body?.enabled;
            if (typeof enabled !== 'boolean') {
                return next(new types_js_1.AppError('enabled (boolean) is required.', 400));
            }
            const data = await TurncashAutoSyncService_js_1.TurncashAutoSyncService.setEnabled(enabled, req.admin?.id);
            await (0, audit_middleware_js_1.logAuditEvent)({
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
        }
        catch (err) {
            next(err);
        }
    }
    /**
     * GET /pricing/turncash/phone-history?search=...&brand=...&limit=100
     * Returns per-phone price update history showing when each phone's price was updated,
     * old -> new price, all 3 competitor prices (Turncash, Dofy, Cashify), and which app had the highest price.
     */
    static async phoneHistory(req, res, next) {
        try {
            const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
            const brandFilter = typeof req.query.brand === 'string' ? req.query.brand.trim().toLowerCase() : '';
            const limit = Math.min(300, Math.max(10, Number(req.query.limit) || 150));
            const syncs = await PriceSync_js_1.PriceSyncModel.find({
                $or: [
                    { status: { $in: ['APPLIED', 'UNDONE'] } },
                    { 'autoAddedModels.0': { $exists: true } },
                    { 'autoAddedVariants.0': { $exists: true } },
                ],
            })
                .select('source status scannedAt scannedBy applied changes autoAddedModels autoAddedVariants')
                .sort({ scannedAt: -1 })
                .limit(80)
                .lean();
            const rows = [];
            for (const sync of syncs) {
                const changeByVarId = new Map();
                for (const c of sync.changes || []) {
                    changeByVarId.set(String(c.variantId), c);
                }
                if (sync.applied?.models?.length) {
                    const appliedDate = sync.applied.at || sync.scannedAt;
                    const updatedBy = sync.applied.by?.name || sync.scannedBy?.name || 'Admin';
                    const action = sync.status === 'UNDONE' ? 'UNDONE' : 'APPLIED';
                    for (const m of sync.applied.models) {
                        for (const v of m.variants || []) {
                            const ch = changeByVarId.get(String(v.variantId));
                            rows.push({
                                modelId: String(m.modelId),
                                variantId: String(v.variantId),
                                date: appliedDate,
                                syncId: String(sync._id),
                                action,
                                brandName: ch?.brandName || '',
                                modelName: ch?.modelName || m.modelName,
                                variant: ch?.variant || v.capacity,
                                priceBefore: v.priceBefore,
                                priceAfter: v.priceAfter,
                                turncashSitePrice: ch?.turncashSitePrice ?? (sync.source === 'TURNCASH' ? v.priceAfter : undefined),
                                dofyPrice: ch?.dofyPrice ?? (sync.source === 'DOFY' ? v.priceAfter : undefined),
                                cashifyPrice: ch?.cashifyPrice ?? (sync.source === 'CASHIFY' ? v.priceAfter : undefined),
                                winningSource: ch?.highestSource || ch?.lowestSource || sync.source || 'TURNCASH',
                                updatedBy,
                            });
                        }
                    }
                }
                for (const av of sync.autoAddedVariants || []) {
                    rows.push({
                        modelId: String(av.modelId),
                        variantId: String(av.variantId),
                        date: sync.scannedAt,
                        syncId: String(sync._id),
                        action: 'AUTO_ADDED_VARIANT',
                        brandName: av.brandName || '',
                        modelName: av.modelName || '',
                        variant: av.variant || '',
                        priceBefore: null,
                        priceAfter: av.price,
                        winningSource: av.source || 'HIGHEST_ALL',
                        updatedBy: sync.scannedBy?.name || 'Auto-Sync',
                    });
                }
                for (const am of sync.autoAddedModels || []) {
                    rows.push({
                        modelId: String(am.modelId),
                        date: sync.scannedAt,
                        syncId: String(sync._id),
                        action: 'AUTO_ADDED_MODEL',
                        brandName: am.brandName || '',
                        modelName: am.modelName || '',
                        variant: (am.variants || []).map((v) => v.variant).join(', ') || 'Base',
                        priceBefore: null,
                        priceAfter: am.basePrice,
                        winningSource: am.source || 'HIGHEST_ALL',
                        updatedBy: sync.scannedBy?.name || 'Auto-Sync',
                    });
                }
            }
            const filtered = rows
                .filter((r) => {
                if (brandFilter && r.brandName.toLowerCase() !== brandFilter)
                    return false;
                if (search) {
                    const hay = `${r.brandName} ${r.modelName} ${r.variant} ${r.winningSource} ${r.updatedBy}`.toLowerCase();
                    if (!hay.includes(search))
                        return false;
                }
                return true;
            })
                .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
                .slice(0, limit);
            res.status(200).json({ success: true, data: filtered });
        }
        catch (err) {
            next(err);
        }
    }
    /**
     * POST /pricing/turncash/apply-extra
     * Adds (or subtracts) a flat ₹ extraAmount across ALL active phones' basePrice so every variant shifts by that amount.
     */
    static async applyExtraToAll(req, res, next) {
        try {
            const rawExtra = req.body?.extraAmount;
            const extraAmount = Math.round(Number(rawExtra));
            if (!Number.isFinite(extraAmount) || extraAmount === 0 || extraAmount < -100000 || extraAmount > 100000) {
                return next(new types_js_1.AppError('Enter a non-zero extra amount between -100000 and 100000.', 400));
            }
            const models = await SmartphoneModel_js_1.SmartphoneModel.find({
                ...(0, SmartphoneModel_js_1.deviceCategoryFilter)('phone'),
                isArchived: { $ne: true },
            })
                .select('_id name basePrice')
                .lean();
            if (models.length === 0) {
                return res.status(200).json({ success: true, message: 'No active phones found.', data: { updatedModels: 0, extraAmount } });
            }
            const allVariants = await StorageVariant_js_1.StorageVariantModel.find({
                modelId: { $in: models.map((m) => m._id) },
                isPublished: true,
            })
                .select('_id modelId capacity priceModifier')
                .lean();
            const varsByModel = new Map();
            for (const v of allVariants) {
                const k = String(v.modelId);
                if (!varsByModel.has(k))
                    varsByModel.set(k, []);
                varsByModel.get(k).push(v);
            }
            const writes = [];
            const ops = [];
            let variantCount = 0;
            for (const m of models) {
                const baseBefore = Number(m.basePrice) || 0;
                const baseAfter = Math.max(0, Math.round(baseBefore + extraAmount));
                if (baseBefore === baseAfter)
                    continue;
                ops.push({
                    updateOne: {
                        filter: { _id: m._id },
                        update: { $set: { basePrice: baseAfter } },
                    },
                });
                const mVars = varsByModel.get(String(m._id)) || [];
                writes.push({
                    modelId: m._id,
                    modelName: m.name,
                    basePriceBefore: baseBefore,
                    basePriceAfter: baseAfter,
                    variants: mVars.map((v) => {
                        const mod = Number(v.priceModifier) || 0;
                        return {
                            variantId: v._id,
                            capacity: v.capacity,
                            modifierBefore: mod,
                            modifierAfter: mod,
                            priceBefore: Math.max(0, Math.round(baseBefore + mod)),
                            priceAfter: Math.max(0, Math.round(baseAfter + mod)),
                        };
                    }),
                });
                variantCount += mVars.length || 1;
            }
            if (ops.length > 0) {
                await SmartphoneModel_js_1.SmartphoneModel.bulkWrite(ops);
            }
            const activeExtraTotal = await TurncashAutoSyncService_js_1.TurncashAutoSyncService.adjustExtraAmount(extraAmount);
            const sign = extraAmount > 0 ? `+₹${extraAmount}` : `-₹${Math.abs(extraAmount)}`;
            const now = new Date();
            const sync = await PriceSync_js_1.PriceSyncModel.create({
                source: 'EXTRA_ALL',
                status: 'APPLIED',
                scannedAt: now,
                scannedBy: actor(req),
                turncash: {
                    revision: null,
                    catalogue: `Bulk Extra (${sign}) · All Mobiles`,
                    brandPages: 0,
                    modelsOnPages: ops.length,
                    phones: ops.length,
                    variants: variantCount,
                    hidden: [],
                    noPrice: [],
                },
                summary: {
                    compared: variantCount,
                    same: 0,
                    different: variantCount,
                    turncashHigher: extraAmount > 0 ? variantCount : 0,
                    turncashLower: extraAmount < 0 ? variantCount : 0,
                    turncashOnlyModels: 0,
                    turncashOnlyVariants: 0,
                    ourModelsNotOnTurncash: 0,
                    ourVariantsNotOnTurncash: 0,
                },
                changes: [],
                turncashOnlyModels: [],
                turncashOnlyVariants: [],
                ourModelsNotOnTurncash: [],
                ourVariantsNotOnTurncash: [],
                nameDifferences: [],
                applied: {
                    at: now,
                    by: actor(req),
                    count: variantCount,
                    skipped: [],
                    models: writes,
                },
            });
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id,
                actorEmail: req.admin?.email,
                action: 'TURNCASH_EXTRA_ALL_UPDATE',
                resourceType: 'PriceSync',
                resourceId: String(sync._id),
                diff: { extraAmount, updatedModels: ops.length, variantCount },
            });
            res.status(200).json({
                success: true,
                message: `Applied ${sign} across all ${ops.length} phones.`,
                data: { updatedModels: ops.length, extraAmount, activeExtraTotal, sync },
            });
        }
        catch (err) {
            next(err);
        }
    }
}
exports.PriceSyncController = PriceSyncController;
//# sourceMappingURL=PriceSyncController.js.map