"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CatalogueController = void 0;
const mongoose_1 = __importDefault(require("mongoose"));
const Brand_js_1 = require("../../infrastructure/database/models/Brand.js");
const SmartphoneModel_js_1 = require("../../infrastructure/database/models/SmartphoneModel.js");
const StorageVariant_js_1 = require("../../infrastructure/database/models/StorageVariant.js");
const PricingRule_js_1 = require("../../infrastructure/database/models/PricingRule.js");
const Category_js_1 = require("../../infrastructure/database/models/Category.js");
const RefurbishedProduct_js_1 = require("../../infrastructure/database/models/RefurbishedProduct.js");
const Banner_js_1 = require("../../infrastructure/database/models/Banner.js");
const AppSetting_js_1 = require("../../infrastructure/database/models/AppSetting.js");
const Invoice_js_1 = require("../../infrastructure/database/models/Invoice.js");
const ValuationEngine_js_1 = require("../../domain/services/ValuationEngine.js");
const types_js_1 = require("../../shared/types.js");
const regex_js_1 = require("../../shared/regex.js");
const audit_middleware_js_1 = require("../middlewares/audit.middleware.js");
const DevicePriceResolver_js_1 = require("../../infrastructure/pricing/DevicePriceResolver.js");
const NotificationService_js_1 = require("../../infrastructure/notifications/NotificationService.js");
const adminAlerts_js_1 = require("../../infrastructure/notifications/adminAlerts.js");
const sequence_js_1 = require("../../infrastructure/database/sequence.js");
const BANNER_FIELDS = [
    'tag', 'title', 'subtitle', 'badge', 'color1', 'color2', 'icon', 'imageUrl', 'sourceImageUrl', 'imageAdjust',
    'isPopupModal', 'popupActionText', 'popupActionUrl', 'linkUrl', 'isActive', 'displayOrder',
];
const clampNumber = (v, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
};
/** The admin's "Adjust" settings, checked; null when missing or unusable (then removed). */
const cleanImageAdjust = (v) => {
    if (!v || typeof v !== 'object')
        return null;
    const zoom = clampNumber(v.zoom, 0.1, 10);
    const x = clampNumber(v.x, -5, 5);
    const y = clampNumber(v.y, -5, 5);
    if (zoom === null || x === null || y === null)
        return null;
    const background = typeof v.background === 'string' && /^(blur|#[0-9a-f]{3,8})$/i.test(v.background.trim()) ? v.background.trim() : 'blur';
    return { zoom, x, y, background };
};
/**
 * The banner fields an admin sent, trimmed. An empty tag or title is removed rather than saved as
 * "", so the app shows its own default pill instead of an empty one.
 */
const bannerInput = (body) => {
    const set = {};
    const unset = [];
    for (const key of BANNER_FIELDS) {
        if (body?.[key] === undefined)
            continue;
        if (key === 'imageAdjust') {
            const adjust = cleanImageAdjust(body[key]);
            if (adjust)
                set[key] = adjust;
            else
                unset.push(key);
            continue;
        }
        const value = typeof body[key] === 'string' ? body[key].trim() : body[key];
        if ((key === 'tag' || key === 'title') && (value === '' || value === null))
            unset.push(key);
        else
            set[key] = value;
    }
    return { set, unset };
};
/** Text is optional, but a banner needs something to show: a photo, or a title for a text banner */
const bannerHasContent = (b) => Boolean((typeof b.imageUrl === 'string' && b.imageUrl.trim()) || (typeof b.title === 'string' && b.title.trim()));
const BANNER_EMPTY = 'Add a banner photo, or a title for a text banner.';
const BANNER_SETTINGS_KEY = 'banner_carousel';
const DEFAULT_BANNER_SWIPE_SECONDS = 5;
const parseAutoSwipeSeconds = (raw) => {
    if (raw === undefined || raw === null || raw === '')
        return null;
    const n = Number(raw);
    if (!Number.isFinite(n))
        return null;
    if (n === 0)
        return 0;
    if (n < 1 || n > 60)
        return null;
    return Math.round(n * 10) / 10;
};
const getBannerCarouselSettings = async () => {
    const doc = await AppSetting_js_1.AppSettingModel.findOne({ key: BANNER_SETTINGS_KEY }).lean();
    const parsed = parseAutoSwipeSeconds(doc?.value?.autoSwipeSeconds);
    return { autoSwipeSeconds: parsed ?? DEFAULT_BANNER_SWIPE_SECONDS };
};
class CatalogueController {
    // --- Public Customer Endpoints ---
    static async getActiveBrands(req, res, next) {
        try {
            // ?category=phone|laptop|tablet|tv: only brands that sell that kind of device
            const category = (0, SmartphoneModel_js_1.normalizeDeviceCategory)(req.query.category);
            const filter = { isActive: true };
            if (category) {
                filter._id = {
                    $in: await SmartphoneModel_js_1.SmartphoneModel.distinct('brandId', { isPublished: true, isArchived: false, ...(0, SmartphoneModel_js_1.deviceCategoryFilter)(category) }),
                };
            }
            const brands = await Brand_js_1.BrandModel.find(filter).sort({ displayOrder: 1, name: 1 });
            res.status(200).json({ success: true, data: brands });
        }
        catch (err) {
            next(err);
        }
    }
    static async getModelsByBrand(req, res, next) {
        try {
            const { brandId } = req.params;
            let targetBrandId = brandId;
            if (!mongoose_1.default.Types.ObjectId.isValid(brandId)) {
                const rawSlug = brandId.trim().toLowerCase();
                const escapedName = (0, regex_js_1.escapeRegex)(brandId.trim());
                let brandDoc = await Brand_js_1.BrandModel.findOne({
                    $or: [
                        { slug: rawSlug },
                        { name: new RegExp(`^${escapedName}$`, 'i') },
                    ],
                });
                if (!brandDoc && rawSlug.includes('-')) {
                    const baseSlug = rawSlug.split('-')[0];
                    if (baseSlug) {
                        brandDoc = await Brand_js_1.BrandModel.findOne({ slug: baseSlug });
                    }
                }
                if (brandDoc) {
                    targetBrandId = brandDoc._id;
                }
                else {
                    return res.status(200).json({ success: true, data: [] });
                }
            }
            // ?category=: phones, laptops, tablets and TVs are listed separately (stored on each model)
            const category = (0, SmartphoneModel_js_1.normalizeDeviceCategory)(req.query.category);
            const filterQuery = {
                brandId: targetBrandId,
                isPublished: true,
                isArchived: false,
                ...(category ? (0, SmartphoneModel_js_1.deviceCategoryFilter)(category) : {}),
            };
            const models = await SmartphoneModel_js_1.SmartphoneModel.find(filterQuery).sort({ displayOrder: 1, releaseYear: -1, name: 1 });
            const ranges = await DevicePriceResolver_js_1.DevicePriceResolver.priceRanges(models);
            // Each model carries its "Get up to" price (best variant, top condition)
            const data = models.map((m) => {
                const range = ranges.get(String(m._id));
                return {
                    ...m.toObject(),
                    maxPrice: range?.maxPrice ?? DevicePriceResolver_js_1.DevicePriceResolver.variantPrice(m),
                    minPrice: range?.minPrice ?? DevicePriceResolver_js_1.DevicePriceResolver.variantPrice(m),
                    variantCount: range?.variantCount ?? 0,
                };
            });
            res.status(200).json({ success: true, data });
        }
        catch (err) {
            next(err);
        }
    }
    static async getModelDetails(req, res, next) {
        try {
            const { modelId } = req.params;
            let model = null;
            if (mongoose_1.default.Types.ObjectId.isValid(modelId)) {
                model = await SmartphoneModel_js_1.SmartphoneModel.findById(modelId).populate('brandId', 'name logoUrl');
            }
            else {
                model = await SmartphoneModel_js_1.SmartphoneModel.findOne({
                    $or: [
                        { slug: modelId.toLowerCase() },
                        { name: new RegExp(`^${(0, regex_js_1.escapeRegex)(modelId)}$`, 'i') }
                    ]
                }).populate('brandId', 'name logoUrl');
            }
            if (!model || model.isArchived) {
                return next(new types_js_1.AppError('Smartphone model not found or currently unavailable.', 404));
            }
            const variantDocs = await StorageVariant_js_1.StorageVariantModel.find({
                modelId: model._id,
                isPublished: true,
            }).sort({ priceModifier: 1 });
            // Attach the top-condition price of every variant so the storefront can show
            // "Get up to ₹X" per variant without re-deriving the pricing formula client-side.
            const variants = variantDocs.map((v) => ({
                ...v.toObject(),
                price: DevicePriceResolver_js_1.DevicePriceResolver.variantPrice(model, v),
            }));
            const prices = variants.length > 0 ? variants.map((v) => v.price) : [DevicePriceResolver_js_1.DevicePriceResolver.variantPrice(model)];
            const maxPrice = Math.max(...prices);
            const minPrice = Math.min(...prices);
            res.status(200).json({
                success: true,
                data: {
                    model: { ...model.toObject(), maxPrice, minPrice },
                    variants,
                    maxPrice,
                    minPrice,
                },
            });
        }
        catch (err) {
            next(err);
        }
    }
    static async calculateIndicativeEstimate(req, res, next) {
        try {
            const { modelId, variantId, modelName, brandName, basePrice: customBasePrice, declaredCondition, 
            // DOFY fields
            basicQuestions, backPanelCondition, sidePanelCondition, hardwareFaults, isPhoneWorking, isTouchscreenWorking, isDisplayOriginal, hasValidWarranty, volumeButtonNotWorking, wifiOrBluetoothNotWorking, chargingPortNotWorking, proximitySensorNotWorking, powerButtonNotWorking, earSpeakerNotWorking, vibratorNotWorking, 
            // Legacy fields
            displayCondition = 'FLAWLESS', bodyCondition = 'FLAWLESS', batteryHealth = 'ABOVE_85', functionalFaults = {}, hasOriginalBox = false, hasOriginalCharger = false, hasValidBill = false, } = req.body;
            // 1. Resolve the catalogue price. When the model is in the catalogue its admin-configured
            //    price is authoritative and any client-supplied basePrice is ignored.
            const resolved = await DevicePriceResolver_js_1.DevicePriceResolver.resolve({
                modelId: typeof modelId === 'string' ? modelId : undefined,
                modelName: typeof modelName === 'string' ? modelName : undefined,
                variantId: typeof variantId === 'string' ? variantId : undefined,
                variantCapacity: typeof req.body.variantCapacity === 'string' ? req.body.variantCapacity : undefined,
            });
            const pricingRule = resolved?.configRule ?? null;
            let effectiveBasePrice = resolved
                ? resolved.basePrice
                : typeof customBasePrice === 'number' && customBasePrice > 0
                    ? customBasePrice
                    : 0;
            const storageModifier = resolved ? resolved.variantAdjustment : 0;
            // 2. Fallback estimated base price only when the model is not resolved from catalogue
            if (!resolved && !effectiveBasePrice) {
                const lowerName = (modelName || modelId || '').toLowerCase();
                if (lowerName.includes('pro max') || lowerName.includes('ultra')) {
                    effectiveBasePrice = 65000;
                }
                else if (lowerName.includes('pro') || lowerName.includes('plus')) {
                    effectiveBasePrice = 45000;
                }
                else if (lowerName.includes('macbook') || lowerName.includes('xps') || lowerName.includes('alienware')) {
                    effectiveBasePrice = 85000;
                }
                else if (lowerName.includes('laptop') || lowerName.includes('thinkpad') || lowerName.includes('zenbook')) {
                    effectiveBasePrice = 55000;
                }
                else {
                    effectiveBasePrice = 28000;
                }
            }
            // Resolve DOFY conditions from structured or flattened input
            const resolvedBasicQuestions = declaredCondition?.basicQuestions || basicQuestions || (isPhoneWorking !== undefined || isTouchscreenWorking !== undefined || isDisplayOriginal !== undefined || hasValidWarranty !== undefined
                ? {
                    isPhoneWorking: isPhoneWorking !== false && isPhoneWorking !== 'false',
                    isTouchscreenWorking: isTouchscreenWorking !== false && isTouchscreenWorking !== 'false',
                    isDisplayOriginal: isDisplayOriginal !== false && isDisplayOriginal !== 'false',
                    hasValidWarranty: hasValidWarranty === true || hasValidWarranty === 'true',
                }
                : undefined);
            const resolvedBackPanel = declaredCondition?.backPanelCondition || backPanelCondition;
            const resolvedSidePanel = declaredCondition?.sidePanelCondition || sidePanelCondition;
            const resolvedHardwareFaults = declaredCondition?.hardwareFaults || hardwareFaults || (volumeButtonNotWorking !== undefined || powerButtonNotWorking !== undefined || chargingPortNotWorking !== undefined ||
                wifiOrBluetoothNotWorking !== undefined || proximitySensorNotWorking !== undefined || earSpeakerNotWorking !== undefined || vibratorNotWorking !== undefined
                ? {
                    volumeButtonNotWorking: volumeButtonNotWorking === true || volumeButtonNotWorking === 'true',
                    wifiOrBluetoothNotWorking: wifiOrBluetoothNotWorking === true || wifiOrBluetoothNotWorking === 'true',
                    chargingPortNotWorking: chargingPortNotWorking === true || chargingPortNotWorking === 'true',
                    proximitySensorNotWorking: proximitySensorNotWorking === true || proximitySensorNotWorking === 'true',
                    powerButtonNotWorking: powerButtonNotWorking === true || powerButtonNotWorking === 'true',
                    earSpeakerNotWorking: earSpeakerNotWorking === true || earSpeakerNotWorking === 'true',
                    vibratorNotWorking: vibratorNotWorking === true || vibratorNotWorking === 'true',
                }
                : undefined);
            const toBool = (v) => v === true || v === 'true';
            const resolvedBox = declaredCondition?.hasOriginalBox !== undefined
                ? toBool(declaredCondition.hasOriginalBox)
                : declaredCondition?.box_same_imei !== undefined
                    ? toBool(declaredCondition.box_same_imei)
                    : req.body.hasOriginalBox !== undefined
                        ? toBool(req.body.hasOriginalBox)
                        : req.body.box_same_imei !== undefined
                            ? toBool(req.body.box_same_imei)
                            : toBool(hasOriginalBox);
            const resolvedCharger = declaredCondition?.hasOriginalCharger !== undefined
                ? toBool(declaredCondition.hasOriginalCharger)
                : declaredCondition?.original_charger !== undefined
                    ? toBool(declaredCondition.original_charger)
                    : req.body.hasOriginalCharger !== undefined
                        ? toBool(req.body.hasOriginalCharger)
                        : req.body.original_charger !== undefined
                            ? toBool(req.body.original_charger)
                            : toBool(hasOriginalCharger);
            const resolvedBill = declaredCondition?.hasValidBill !== undefined
                ? toBool(declaredCondition.hasValidBill)
                : declaredCondition?.bill_same_imei !== undefined
                    ? toBool(declaredCondition.bill_same_imei)
                    : req.body.hasValidBill !== undefined
                        ? toBool(req.body.hasValidBill)
                        : req.body.bill_same_imei !== undefined
                            ? toBool(req.body.bill_same_imei)
                            : req.body.hasValidWarranty !== undefined
                                ? toBool(req.body.hasValidWarranty)
                                : basicQuestions?.hasValidWarranty !== undefined
                                    ? toBool(basicQuestions.hasValidWarranty)
                                    : false;
            // Keep legacy defaults BEFORE declaredCondition/req.body so declaredCondition legacy fields are never overwritten
            const fullCondition = {
                displayCondition,
                bodyCondition,
                batteryHealth,
                functionalFaults,
                ...req.body,
                ...(declaredCondition || {}),
                basicQuestions: resolvedBasicQuestions,
                backPanelCondition: resolvedBackPanel,
                sidePanelCondition: resolvedSidePanel,
                hardwareFaults: resolvedHardwareFaults,
                hasOriginalBox: !!resolvedBox,
                hasOriginalCharger: !!resolvedCharger,
                hasValidBill: !!resolvedBill,
                bill_same_imei: !!resolvedBill,
                box_same_imei: !!resolvedBox,
                original_charger: !!resolvedCharger,
            };
            // STEP 3: The model's pricing settings (admin's % for every answer, accessories, phone age) on
            // the variant's price. The quote and its breakdown are both computed from this.
            const ruleForEngine = {
                ...(pricingRule || {}),
                deviceAgeDeductions: resolved?.model?.deviceAgeDeductions,
                ruleBasePrice: pricingRule?.basePrice,
                basePrice: effectiveBasePrice,
                storagePriceAdjustment: storageModifier,
                customScrapFloor: pricingRule?.customScrapFloor,
                version: pricingRule?.version || 1,
            };
            const phoneData = ValuationEngine_js_1.ValuationEngine.mapDbToPhone(ruleForEngine);
            // STEP 4: Map app's answers to engine's input object
            const engineInput = ValuationEngine_js_1.ValuationEngine.mapConditionToEngineInput(fullCondition);
            // STEP 5: Config with criticalKeys if configured in DB
            const engineConfig = DevicePriceResolver_js_1.DevicePriceResolver.engineConfig(pricingRule);
            // STEP 2 & 6: Authoritative calculation using calculatePrice
            const engineResult = (0, ValuationEngine_js_1.calculatePrice)(phoneData, engineInput, engineConfig);
            // Log engine result for every quote for debugging price mismatches
            console.log('[PRICING ENGINE RESULT]', JSON.stringify(engineResult, null, 2));
            // Build structured breakdown for mobile app & UI display
            const valuation = ValuationEngine_js_1.ValuationEngine.calculate(ruleForEngine, fullCondition, engineConfig);
            res.status(200).json({
                success: true,
                message: 'Indicative estimate calculated successfully.',
                data: {
                    // STEP 6: Engine's full result object
                    basePrice: engineResult.basePrice,
                    scrapFloor: engineResult.scrapFloor,
                    maxAccPool: engineResult.maxAccPool,
                    selectedAccBonus: engineResult.selectedAccBonus,
                    deductions: engineResult.deductions,
                    totalDeductions: engineResult.totalDeductions,
                    rawBodyPrice: engineResult.rawBodyPrice,
                    clampedBodyPrice: engineResult.clampedBodyPrice,
                    finalPrice: engineResult.finalPrice,
                    rule: engineResult.rule,
                    // Valuation object for existing UI and test suite compatibility
                    valuation: {
                        ...valuation,
                        basePrice: engineResult.basePrice,
                        storageAdjustment: storageModifier,
                        scrapFloor: engineResult.scrapFloor,
                        rawBodyPrice: engineResult.rawBodyPrice ?? engineResult.scrapFloor,
                        clampedBodyPrice: engineResult.clampedBodyPrice ?? engineResult.scrapFloor,
                        selectedAccBonus: engineResult.selectedAccBonus,
                        maxAccPool: engineResult.maxAccPool,
                        totalDeductions: engineResult.totalDeductions,
                        totalBonuses: engineResult.selectedAccBonus,
                        finalCalculatedAmount: engineResult.finalPrice,
                        finalPrice: engineResult.finalPrice,
                        rule: engineResult.rule,
                        deductions: engineResult.deductions,
                    },
                    disclaimer: 'This is an indicative estimate only. Your final offer will be confirmed after physical inspection of your device.',
                },
            });
        }
        catch (err) {
            if (err instanceof Error && (err.message.includes('Unknown condition key') ||
                err.message.includes('Invalid basePrice') ||
                err.message.includes('phone_working_condition'))) {
                return next(new types_js_1.AppError(err.message, 400));
            }
            next(err);
        }
    }
    // --- Admin Catalogue Operations ---
    static async adminListBrands(req, res, next) {
        try {
            const brands = await Brand_js_1.BrandModel.find().sort({ displayOrder: 1, name: 1 });
            res.status(200).json({ success: true, data: brands });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminCreateBrand(req, res, next) {
        try {
            const brand = await Brand_js_1.BrandModel.create(req.body);
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id,
                actorEmail: req.admin?.email,
                action: 'CREATE_BRAND',
                resourceType: 'Brand',
                resourceId: brand._id.toString(),
                diff: brand.toObject(),
            });
            res.status(201).json({ success: true, message: 'Brand created successfully.', data: brand });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminUpdateBrand(req, res, next) {
        try {
            const { id } = req.params;
            const brand = await Brand_js_1.BrandModel.findByIdAndUpdate(id, req.body, { new: true });
            if (!brand)
                return next(new types_js_1.AppError('Brand not found', 404));
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id,
                actorEmail: req.admin?.email,
                action: 'UPDATE_BRAND',
                resourceType: 'Brand',
                resourceId: brand._id.toString(),
                diff: req.body,
            });
            res.status(200).json({ success: true, message: 'Brand updated.', data: brand });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminListModels(req, res, next) {
        try {
            const { brandId, includeArchived } = req.query;
            const filter = {};
            if (brandId)
                filter.brandId = brandId;
            if (includeArchived !== 'true')
                filter.isArchived = false;
            const category = (0, SmartphoneModel_js_1.normalizeDeviceCategory)(req.query.category);
            if (category)
                Object.assign(filter, (0, SmartphoneModel_js_1.deviceCategoryFilter)(category));
            const models = await SmartphoneModel_js_1.SmartphoneModel.find(filter)
                .populate('brandId', 'name slug logoUrl')
                .sort({ displayOrder: 1, releaseYear: -1, name: 1 });
            const modelIds = models.map((m) => m._id);
            const variants = await StorageVariant_js_1.StorageVariantModel.find({ modelId: { $in: modelIds } });
            const variantMap = new Map();
            for (const v of variants) {
                const key = v.modelId.toString();
                if (!variantMap.has(key))
                    variantMap.set(key, []);
                variantMap.get(key).push(v);
            }
            const modelsWithVariants = models.map((m) => {
                const obj = m.toObject();
                obj.variants = variantMap.get(m._id.toString()) || [];
                return obj;
            });
            res.status(200).json({ success: true, data: modelsWithVariants });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminCreateModel(req, res, next) {
        try {
            if (req.body && 'category' in req.body)
                req.body.category = (0, SmartphoneModel_js_1.normalizeDeviceCategory)(req.body.category) ?? 'phone';
            if (req.body && 'deviceAgeDeductions' in req.body) {
                req.body.deviceAgeDeductions = ValuationEngine_js_1.ValuationEngine.sanitizeDeviceAgePercentages(req.body.deviceAgeDeductions) || {};
            }
            const model = await SmartphoneModel_js_1.SmartphoneModel.create(req.body);
            // Create default base pricing rule for this model
            await PricingRule_js_1.PricingRuleModel.create({
                modelId: model._id,
                basePrice: model.basePrice,
                version: 1,
                isActive: true,
            });
            // Save selected variants if provided
            if (Array.isArray(req.body.variants) && req.body.variants.length > 0) {
                for (const v of req.body.variants) {
                    if (!v.capacity)
                        continue;
                    const variant = await StorageVariant_js_1.StorageVariantModel.create({
                        modelId: model._id,
                        capacity: v.capacity,
                        ram: v.ram,
                        storage: v.storage,
                        priceModifier: Number(v.priceModifier) || 0,
                        isPublished: true,
                    });
                    await PricingRule_js_1.PricingRuleModel.create({
                        modelId: model._id,
                        storageVariantId: variant._id,
                        basePrice: model.basePrice,
                        storagePriceAdjustment: Number(v.priceModifier) || 0,
                        version: 1,
                        isActive: true,
                    });
                }
            }
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id,
                actorEmail: req.admin?.email,
                action: 'CREATE_MODEL',
                resourceType: 'SmartphoneModel',
                resourceId: model._id.toString(),
                diff: model.toObject(),
            });
            res.status(201).json({ success: true, message: 'Smartphone model created.', data: model });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminUpdateModel(req, res, next) {
        try {
            const { id } = req.params;
            if (req.body && 'category' in req.body) {
                const category = (0, SmartphoneModel_js_1.normalizeDeviceCategory)(req.body.category);
                if (category)
                    req.body.category = category;
                else
                    delete req.body.category;
            }
            if (req.body && 'deviceAgeDeductions' in req.body) {
                req.body.deviceAgeDeductions = ValuationEngine_js_1.ValuationEngine.sanitizeDeviceAgePercentages(req.body.deviceAgeDeductions) || {};
            }
            const model = await SmartphoneModel_js_1.SmartphoneModel.findByIdAndUpdate(id, req.body, { new: true, runValidators: true });
            if (!model)
                return next(new types_js_1.AppError('Model not found', 404));
            // Sync variants if provided
            if (Array.isArray(req.body.variants)) {
                await StorageVariant_js_1.StorageVariantModel.deleteMany({ modelId: model._id });
                await PricingRule_js_1.PricingRuleModel.deleteMany({
                    modelId: model._id,
                    $or: [{ storageVariantId: { $ne: null } }, { variantId: { $ne: null } }],
                });
                for (const v of req.body.variants) {
                    if (!v.capacity)
                        continue;
                    const variant = await StorageVariant_js_1.StorageVariantModel.create({
                        modelId: model._id,
                        capacity: v.capacity,
                        ram: v.ram,
                        storage: v.storage,
                        priceModifier: Number(v.priceModifier) || 0,
                        isPublished: true,
                    });
                    await PricingRule_js_1.PricingRuleModel.create({
                        modelId: model._id,
                        storageVariantId: variant._id,
                        variantId: variant._id,
                        basePrice: model.basePrice,
                        storagePriceAdjustment: Number(v.priceModifier) || 0,
                        version: 1,
                        isActive: true,
                    });
                }
            }
            if (req.body.basePrice !== undefined && req.body.basePrice !== null && Number.isFinite(Number(req.body.basePrice))) {
                await PricingRule_js_1.PricingRuleModel.updateMany({ modelId: model._id }, { $set: { basePrice: Number(req.body.basePrice) } });
            }
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id,
                actorEmail: req.admin?.email,
                action: 'UPDATE_MODEL',
                resourceType: 'SmartphoneModel',
                resourceId: model._id.toString(),
                diff: req.body,
            });
            res.status(200).json({ success: true, message: 'Model updated.', data: model });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminArchiveModel(req, res, next) {
        try {
            const { id } = req.params;
            // Soft-archive to preserve historical buyback records
            const model = await SmartphoneModel_js_1.SmartphoneModel.findByIdAndUpdate(id, { isArchived: true, isPublished: false }, { new: true });
            if (!model)
                return next(new types_js_1.AppError('Model not found', 404));
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id,
                actorEmail: req.admin?.email,
                action: 'ARCHIVE_MODEL',
                resourceType: 'SmartphoneModel',
                resourceId: model._id.toString(),
            });
            res.status(200).json({ success: true, message: 'Model archived safely.', data: model });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminDeleteModel(req, res, next) {
        try {
            const { id } = req.params;
            const model = await SmartphoneModel_js_1.SmartphoneModel.findByIdAndDelete(id);
            if (!model)
                return next(new types_js_1.AppError('Model not found', 404));
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id,
                actorEmail: req.admin?.email,
                action: 'DELETE_MODEL',
                resourceType: 'SmartphoneModel',
                resourceId: id,
            });
            res.status(200).json({ success: true, message: 'Model deleted successfully.' });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminCreateVariant(req, res, next) {
        try {
            const { priceModifier, isPublished, ram, storage, rom } = req.body;
            const modelId = req.params.id || req.body.modelId;
            const resolvedStorage = storage || rom || '';
            let capacity = req.body.capacity;
            if (!capacity && (ram || resolvedStorage)) {
                capacity = [ram, resolvedStorage].filter(Boolean).join(' / ');
            }
            if (!capacity)
                return next(new types_js_1.AppError('Enter the RAM and storage for the variant.', 400));
            if (!(await SmartphoneModel_js_1.SmartphoneModel.exists({ _id: modelId })))
                return next(new types_js_1.AppError('Model not found', 404));
            const variant = await StorageVariant_js_1.StorageVariantModel.create({
                modelId,
                capacity,
                ram: ram || undefined,
                storage: resolvedStorage || undefined,
                priceModifier: Number(priceModifier) || 0,
                isPublished: isPublished !== false,
            });
            // Create pricing rule variation for this storage variant
            const model = await SmartphoneModel_js_1.SmartphoneModel.findById(variant.modelId);
            if (model) {
                await PricingRule_js_1.PricingRuleModel.create({
                    modelId: model._id,
                    variantId: variant._id,
                    basePrice: model.basePrice,
                    storagePriceAdjustment: variant.priceModifier,
                    version: 1,
                    isActive: true,
                });
            }
            res.status(201).json({ success: true, message: 'RAM/Storage variant added.', data: variant });
        }
        catch (err) {
            next(err);
        }
    }
    // --- Multi-Category Endpoints ---
    static async getCategories(req, res, next) {
        try {
            let categories = await Category_js_1.CategoryModel.find({ isActive: true }).sort({ displayOrder: 1 });
            if (categories.length === 0 && (await Category_js_1.CategoryModel.countDocuments()) === 0) {
                // Default official categories (only when collection is truly empty)
                const defaults = [
                    { name: 'Mobile Phones', slug: 'mobile', iconName: 'phone_android', description: 'Instant valuation & free doorstep pickup', isActive: true, displayOrder: 1, badgeText: 'Most Popular' },
                    { name: 'Laptops', slug: 'laptop', iconName: 'laptop_chromebook', description: 'MacBook, Dell, HP, ThinkPad & more', isActive: true, displayOrder: 2, badgeText: 'High Value' },
                    { name: 'Tablets & iPads', slug: 'tablet', iconName: 'tablet_mac', description: 'Apple iPads, Galaxy Tab & Surface', isActive: true, displayOrder: 3, badgeText: 'Instant Cash' },
                    { name: 'MacBooks', slug: 'macbook', iconName: 'laptop_mac', description: 'MacBook Air & MacBook Pro M-Series', isActive: true, displayOrder: 4, badgeText: 'Top Payout' },
                    { name: 'Wireless Earbuds', slug: 'earbuds', iconName: 'headphones', description: 'AirPods, Galaxy Buds, Sony ANC', isActive: true, displayOrder: 5, badgeText: 'Doorstep Pickup' },
                    { name: 'Smart TVs', slug: 'smart_tv', iconName: 'tv', description: '4K UHD, OLED & QLED Large Screens', isActive: true, displayOrder: 6, badgeText: 'Free Inspection' },
                    { name: 'Refrigerators', slug: 'refrigerator', iconName: 'kitchen', description: 'Double Door, Frost Free & Smart Fridges', isActive: true, displayOrder: 7, badgeText: 'Heavy Appliance Pickup' },
                ];
                categories = await Category_js_1.CategoryModel.insertMany(defaults);
            }
            res.status(200).json({ success: true, data: categories });
        }
        catch (err) {
            next(err);
        }
    }
    // --- Refurbished Second-Hand Phones (Buy Section) ---
    static async getRefurbishedProducts(req, res, next) {
        try {
            const { search, brand, grade, maxPrice, category } = req.query;
            const query = { inStock: true };
            if (category && typeof category === 'string' && category !== 'all' && category !== 'ALL') {
                query.category = new RegExp((0, regex_js_1.escapeRegex)(category), 'i');
            }
            if (brand && typeof brand === 'string' && brand !== 'ALL') {
                query.brand = new RegExp((0, regex_js_1.escapeRegex)(brand), 'i');
            }
            if (grade && typeof grade === 'string') {
                query.grade = grade;
            }
            if (maxPrice && !isNaN(Number(maxPrice))) {
                query.salePrice = { $lte: Number(maxPrice) };
            }
            if (search && typeof search === 'string' && search.trim() !== '') {
                const safeSearch = (0, regex_js_1.escapeRegex)(search.trim());
                query.$or = [
                    { name: new RegExp(safeSearch, 'i') },
                    { brand: new RegExp(safeSearch, 'i') },
                    { offerTag: new RegExp(safeSearch, 'i') },
                ];
            }
            let products = await RefurbishedProduct_js_1.RefurbishedProductModel.find(query).sort({ isFeatured: -1, createdAt: -1 });
            if (products.length === 0 &&
                !search &&
                !brand &&
                !grade &&
                !maxPrice &&
                (!category || category === 'all' || category === 'ALL') &&
                (await RefurbishedProduct_js_1.RefurbishedProductModel.countDocuments()) === 0) {
                // Seed default high-quality second-hand inventory only when the collection is completely empty
                const defaultRefurbished = [
                    {
                        name: 'iPhone 15 Pro',
                        brand: 'Apple',
                        storage: '256GB',
                        color: 'Natural Titanium',
                        grade: RefurbishedProduct_js_1.DeviceGrade.PRISTINE,
                        batteryHealth: 99,
                        originalPrice: 134900,
                        salePrice: 84999,
                        discountPercentage: 37,
                        warrantyMonths: 12,
                        imageUrl: 'https://pub-ebb60884050ceb5a3565e132a7ef9394.r2.dev/revoo/uploads/devices/iphone-15-pro.png',
                        inspectionScore: 99,
                        inStock: true,
                        isFeatured: true,
                        highlights: ['A17 Pro Titanium Architecture', '12-Month REVOO Warranty', 'Original Box & Cable Included', 'Free 7-Day Replacement'],
                    },
                    {
                        name: 'Galaxy S24 Ultra 5G',
                        brand: 'Samsung',
                        storage: '256GB',
                        color: 'Titanium Gray',
                        grade: RefurbishedProduct_js_1.DeviceGrade.PRISTINE,
                        batteryHealth: 98,
                        originalPrice: 129999,
                        salePrice: 81999,
                        discountPercentage: 37,
                        warrantyMonths: 12,
                        imageUrl: 'https://pub-ebb60884050ceb5a3565e132a7ef9394.r2.dev/revoo/uploads/devices/galaxy-s24-ultra.png',
                        inspectionScore: 99,
                        inStock: true,
                        isFeatured: true,
                        highlights: ['Galaxy AI Enabled', 'S-Pen Verified & Pristine', '12-Month REVOO Warranty', 'Free Doorstep Delivery'],
                    },
                    {
                        name: 'Vivo X100 Pro 5G',
                        brand: 'Vivo',
                        storage: '256GB',
                        color: 'Sunset Orange',
                        grade: RefurbishedProduct_js_1.DeviceGrade.PRISTINE,
                        batteryHealth: 97,
                        originalPrice: 89999,
                        salePrice: 56999,
                        discountPercentage: 37,
                        warrantyMonths: 12,
                        imageUrl: 'https://pub-ebb60884050ceb5a3565e132a7ef9394.r2.dev/revoo/uploads/devices/vivo-x100-pro.png',
                        inspectionScore: 98,
                        inStock: true,
                        isFeatured: true,
                        highlights: ['Zeiss APO Telephoto Camera', 'Dimensity 9300 Flagship', '12-Month Warranty', '32-Point Quality Certified'],
                    },
                    {
                        name: 'Oppo Find X7 Ultra',
                        brand: 'Oppo',
                        storage: '256GB',
                        color: 'Sepia Brown Leather',
                        grade: RefurbishedProduct_js_1.DeviceGrade.EXCELLENT,
                        batteryHealth: 96,
                        originalPrice: 94999,
                        salePrice: 59999,
                        discountPercentage: 37,
                        warrantyMonths: 12,
                        imageUrl: 'https://pub-ebb60884050ceb5a3565e132a7ef9394.r2.dev/revoo/uploads/devices/oppo-find-x7-ultra.png',
                        inspectionScore: 97,
                        inStock: true,
                        isFeatured: false,
                        highlights: ['Dual Periscope Telephoto', 'Hasselblad Color Science', '100W Fast Charger Included', 'Zero Defects'],
                    },
                    {
                        name: 'Nothing Phone (2)',
                        brand: 'Nothing',
                        storage: '256GB',
                        color: 'Dark Gray',
                        grade: RefurbishedProduct_js_1.DeviceGrade.PRISTINE,
                        batteryHealth: 98,
                        originalPrice: 49999,
                        salePrice: 32999,
                        discountPercentage: 34,
                        warrantyMonths: 12,
                        imageUrl: 'https://pub-ebb60884050ceb5a3565e132a7ef9394.r2.dev/revoo/uploads/devices/nothing-phone-2.png',
                        inspectionScore: 98,
                        inStock: true,
                        isFeatured: true,
                        highlights: ['Glyph Interface Matrix 100% Tested', 'Snapdragon 8+ Gen 1', 'Clean Nothing OS 2.5', '12-Month Warranty'],
                    },
                    {
                        name: 'Redmi Note 13 Pro+ 5G',
                        brand: 'Redmi',
                        storage: '256GB',
                        color: 'Fusion Purple',
                        grade: RefurbishedProduct_js_1.DeviceGrade.EXCELLENT,
                        batteryHealth: 96,
                        originalPrice: 33999,
                        salePrice: 21999,
                        discountPercentage: 35,
                        warrantyMonths: 6,
                        imageUrl: 'https://pub-ebb60884050ceb5a3565e132a7ef9394.r2.dev/revoo/uploads/devices/redmi-note-13-pro-plus.png',
                        inspectionScore: 96,
                        inStock: true,
                        isFeatured: false,
                        highlights: ['200MP OIS Camera Verified', '120W HyperCharge Ready', 'IP68 Water Resistance Tested', '6-Month Warranty'],
                    },
                    {
                        name: 'Realme 12 Pro+ 5G',
                        brand: 'Realme',
                        storage: '256GB',
                        color: 'Submarine Blue',
                        grade: RefurbishedProduct_js_1.DeviceGrade.EXCELLENT,
                        batteryHealth: 95,
                        originalPrice: 31999,
                        salePrice: 20499,
                        discountPercentage: 36,
                        warrantyMonths: 6,
                        imageUrl: 'https://pub-ebb60884050ceb5a3565e132a7ef9394.r2.dev/revoo/uploads/devices/realme-12-pro-plus.png',
                        inspectionScore: 95,
                        inStock: true,
                        isFeatured: false,
                        highlights: ['Periscope Portrait Camera', 'Luxury Watch Dial Design', 'Vegan Leather Back', '6-Month Warranty'],
                    },
                    {
                        name: 'iQOO 12 5G',
                        brand: 'iQOO',
                        storage: '256GB',
                        color: 'Legend White BMW',
                        grade: RefurbishedProduct_js_1.DeviceGrade.PRISTINE,
                        batteryHealth: 99,
                        originalPrice: 59999,
                        salePrice: 42999,
                        discountPercentage: 28,
                        warrantyMonths: 12,
                        imageUrl: 'https://pub-ebb60884050ceb5a3565e132a7ef9394.r2.dev/revoo/uploads/devices/iqoo-12-5g.png',
                        inspectionScore: 99,
                        inStock: true,
                        isFeatured: true,
                        highlights: ['Snapdragon 8 Gen 3 Gaming Beast', 'Supercomputing Chip Q1', '120W FlashCharge', '12-Month Warranty'],
                    },
                    {
                        name: 'OnePlus 12 5G',
                        brand: 'OnePlus',
                        storage: '256GB',
                        color: 'Flowy Emerald',
                        grade: RefurbishedProduct_js_1.DeviceGrade.PRISTINE,
                        batteryHealth: 98,
                        originalPrice: 64999,
                        salePrice: 44999,
                        discountPercentage: 31,
                        warrantyMonths: 12,
                        imageUrl: 'https://pub-ebb60884050ceb5a3565e132a7ef9394.r2.dev/revoo/uploads/devices/oneplus-12.png',
                        inspectionScore: 98,
                        inStock: true,
                        isFeatured: true,
                        highlights: ['4th Gen Hasselblad Camera', '2K ProXDR 120Hz Display', '100W SuperVOOC', '12-Month Warranty'],
                    },
                    {
                        name: 'Pixel 8 Pro',
                        brand: 'Google',
                        storage: '128GB',
                        color: 'Bay Blue',
                        grade: RefurbishedProduct_js_1.DeviceGrade.EXCELLENT,
                        batteryHealth: 96,
                        originalPrice: 106999,
                        salePrice: 54999,
                        discountPercentage: 49,
                        warrantyMonths: 12,
                        imageUrl: 'https://pub-ebb60884050ceb5a3565e132a7ef9394.r2.dev/revoo/uploads/devices/pixel-8-pro.png',
                        inspectionScore: 97,
                        inStock: true,
                        isFeatured: true,
                        highlights: ['Google Tensor G3 & Best Take AI', 'Temperature Sensor Tested', 'Pro Camera Controls', '12-Month Warranty'],
                    },
                ];
                products = await RefurbishedProduct_js_1.RefurbishedProductModel.insertMany(defaultRefurbished);
            }
            res.status(200).json({ success: true, count: products.length, data: products });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminListRefurbishedProducts(req, res, next) {
        try {
            const { search, brand, category, inStock } = req.query;
            const query = {};
            if (brand && typeof brand === 'string' && brand !== 'ALL') {
                query.brand = new RegExp(`^${(0, regex_js_1.escapeRegex)(brand)}$`, 'i');
            }
            if (category && typeof category === 'string' && category !== 'ALL') {
                query.category = new RegExp((0, regex_js_1.escapeRegex)(category), 'i');
            }
            if (inStock !== undefined && inStock !== 'ALL' && inStock !== '') {
                query.inStock = String(inStock) === 'true';
            }
            if (search && typeof search === 'string' && search.trim() !== '') {
                const safeSearch = (0, regex_js_1.escapeRegex)(search.trim());
                query.$or = [
                    { name: new RegExp(safeSearch, 'i') },
                    { brand: new RegExp(safeSearch, 'i') },
                    { offerTag: new RegExp(safeSearch, 'i') },
                ];
            }
            const products = await RefurbishedProduct_js_1.RefurbishedProductModel.find(query).sort({ createdAt: -1 });
            res.status(200).json({ success: true, count: products.length, data: products });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminCreateRefurbishedProduct(req, res, next) {
        try {
            const payload = { ...req.body };
            if (payload.originalPrice && payload.salePrice && (!payload.discountPercentage || payload.discountPercentage === 0)) {
                payload.discountPercentage = Math.max(0, Math.round(((payload.originalPrice - payload.salePrice) / payload.originalPrice) * 100));
            }
            const product = await RefurbishedProduct_js_1.RefurbishedProductModel.create(payload);
            res.status(201).json({ success: true, message: 'Certified phone listed in buy store successfully.', data: product });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminUpdateRefurbishedProduct(req, res, next) {
        try {
            const { id } = req.params;
            const payload = { ...req.body };
            delete payload._id;
            delete payload.__v;
            delete payload.createdAt;
            delete payload.updatedAt;
            if (payload.originalPrice && payload.salePrice && (!payload.discountPercentage || payload.discountPercentage === 0)) {
                payload.discountPercentage = Math.max(0, Math.round(((payload.originalPrice - payload.salePrice) / payload.originalPrice) * 100));
            }
            let product = null;
            if (id && mongoose_1.default.Types.ObjectId.isValid(id)) {
                product = await RefurbishedProduct_js_1.RefurbishedProductModel.findByIdAndUpdate(id, { $set: payload }, { new: true });
            }
            if (!product && id) {
                product = await RefurbishedProduct_js_1.RefurbishedProductModel.findOneAndUpdate({ $or: [{ name: new RegExp(`^${id}$`, 'i') }, { offerTag: id }] }, { $set: payload }, { new: true });
            }
            if (!product) {
                return res.status(404).json({ success: false, message: 'Certified phone not found.' });
            }
            res.status(200).json({ success: true, message: 'Certified phone updated successfully.', data: product });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminDeleteRefurbishedProduct(req, res, next) {
        try {
            const { id } = req.params;
            let product = null;
            if (id && mongoose_1.default.Types.ObjectId.isValid(id)) {
                product = await RefurbishedProduct_js_1.RefurbishedProductModel.findByIdAndDelete(id);
            }
            if (!product && id) {
                product = await RefurbishedProduct_js_1.RefurbishedProductModel.findOneAndDelete({
                    $or: [{ name: new RegExp(`^${id}$`, 'i') }, { offerTag: id }],
                });
            }
            if (!product) {
                return res.status(404).json({ success: false, message: 'Certified phone not found.' });
            }
            res.status(200).json({ success: true, message: 'Certified phone deleted from store inventory.' });
        }
        catch (err) {
            next(err);
        }
    }
    // --- Verified Customer Reviews (For Sell & Buy) ---
    static async getCustomerReviews(req, res, next) {
        try {
            const { type } = req.query; // 'sell' or 'buy'
            const sellReviews = [
                {
                    id: 'rev-s-1',
                    _id: 'rev-s-1',
                    name: 'Karthik Subramanian',
                    customerName: 'Karthik Subramanian',
                    city: 'Chennai',
                    rating: 5,
                    type: 'SELL',
                    device: 'iPhone 13 Pro (128GB)',
                    deviceModel: 'iPhone 13 Pro (128GB)',
                    amount: 47500,
                    quote: 'Sold my iPhone in less than 3 hours from booking. The collection executive tested the screen and transferred ₹47,500 instantly to my Google Pay before stepping out!',
                    comment: 'Sold my iPhone in less than 3 hours from booking. The collection executive tested the screen and transferred ₹47,500 instantly to my Google Pay before stepping out!',
                    date: 'Yesterday',
                    verified: true,
                },
                {
                    id: 'rev-s-2',
                    _id: 'rev-s-2',
                    name: 'Divya Natarajan',
                    customerName: 'Divya Natarajan',
                    city: 'Coimbatore',
                    rating: 5,
                    type: 'SELL',
                    device: 'Samsung Galaxy S22 Ultra',
                    deviceModel: 'Samsung Galaxy S22 Ultra',
                    amount: 42000,
                    quote: 'Local shops offered only ₹34k citing minor edge wear. Genie gave an indicative estimate of ₹44k and paid ₹42k after physical check. Truly transparent pricing!',
                    comment: 'Local shops offered only ₹34k citing minor edge wear. Genie gave an indicative estimate of ₹44k and paid ₹42k after physical check. Truly transparent pricing!',
                    date: '2 days ago',
                    verified: true,
                },
                {
                    id: 'rev-s-3',
                    _id: 'rev-s-3',
                    name: 'Senthil Kumar',
                    customerName: 'Senthil Kumar',
                    city: 'Madurai',
                    rating: 5,
                    type: 'SELL',
                    device: 'OnePlus 10 Pro',
                    deviceModel: 'OnePlus 10 Pro',
                    amount: 26000,
                    quote: 'Free doorstep pickup was on exact time. Data erasure certificate gave me complete peace of mind before handing the device over. 10/10 service!',
                    comment: 'Free doorstep pickup was on exact time. Data erasure certificate gave me complete peace of mind before handing the device over. 10/10 service!',
                    date: '4 days ago',
                    verified: true,
                },
                {
                    id: 'rev-s-4',
                    _id: 'rev-s-4',
                    name: 'Priya Balasubramanian',
                    customerName: 'Priya Balasubramanian',
                    city: 'Trichy',
                    rating: 5,
                    type: 'SELL',
                    device: 'iPhone 14 Plus (128GB)',
                    deviceModel: 'iPhone 14 Plus (128GB)',
                    amount: 39500,
                    quote: 'Booked the pickup slot during lunch and the agent arrived at my home by evening. Received the full ₹39,500 via UPI before handing over the phone.',
                    comment: 'Booked the pickup slot during lunch and the agent arrived at my home by evening. Received the full ₹39,500 via UPI before handing over the phone.',
                    date: '5 days ago',
                    verified: true,
                },
                {
                    id: 'rev-s-5',
                    _id: 'rev-s-5',
                    name: 'Vigneshwaran Ravi',
                    customerName: 'Vigneshwaran Ravi',
                    city: 'Salem',
                    rating: 5,
                    type: 'SELL',
                    device: 'Vivo X100 Pro (256GB)',
                    deviceModel: 'Vivo X100 Pro (256GB)',
                    amount: 45000,
                    quote: 'Didn’t expect doorstep pickup in Salem to be this quick! Zero bargaining at the door—the price shown online was paid in full after a 2-minute check.',
                    comment: 'Didn’t expect doorstep pickup in Salem to be this quick! Zero bargaining at the door—the price shown online was paid in full after a 2-minute check.',
                    date: '1 week ago',
                    verified: true,
                },
                {
                    id: 'rev-s-6',
                    _id: 'rev-s-6',
                    name: 'Anitha Rajendran',
                    customerName: 'Anitha Rajendran',
                    city: 'Tirunelveli',
                    rating: 5,
                    type: 'SELL',
                    device: 'Redmi Note 13 Pro+ 5G',
                    deviceModel: 'Redmi Note 13 Pro+ 5G',
                    amount: 18500,
                    quote: 'First time selling my old phone online and it felt completely safe. Verified executive, full factory reset right in front of me, and instant bank transfer.',
                    comment: 'First time selling my old phone online and it felt completely safe. Verified executive, full factory reset right in front of me, and instant bank transfer.',
                    date: '1 week ago',
                    verified: true,
                },
                {
                    id: 'rev-s-7',
                    _id: 'rev-s-7',
                    name: 'Praveen Murugan',
                    customerName: 'Praveen Murugan',
                    city: 'Erode',
                    rating: 5,
                    type: 'SELL',
                    device: 'Realme GT 6T (256GB)',
                    deviceModel: 'Realme GT 6T (256GB)',
                    amount: 21000,
                    quote: 'Already used Genie twice in our family. Better payout than every local store in Erode and zero hassle waiting days for confirmation.',
                    comment: 'Already used Genie twice in our family. Better payout than every local store in Erode and zero hassle waiting days for confirmation.',
                    date: '2 weeks ago',
                    verified: true,
                },
            ];
            const buyReviews = [
                {
                    id: 'rev-b-1',
                    _id: 'rev-b-1',
                    name: 'Rohan Varma',
                    customerName: 'Rohan Varma',
                    city: 'Chennai',
                    rating: 5,
                    type: 'BUY',
                    device: 'Certified iPhone 14 Pro',
                    deviceModel: 'Certified iPhone 14 Pro',
                    amount: 66999,
                    quote: 'Got this pristine iPhone 14 Pro at almost half price. Battery health is at 98%, not a single mark on the display, and 1-year Genie warranty card was inside the box!',
                    comment: 'Got this pristine iPhone 14 Pro at almost half price. Battery health is at 98%, not a single mark on the display, and 1-year Genie warranty card was inside the box!',
                    date: '2 days ago',
                    verified: true,
                },
                {
                    id: 'rev-b-2',
                    _id: 'rev-b-2',
                    name: 'Meera Iyer',
                    customerName: 'Meera Iyer',
                    city: 'Coimbatore',
                    rating: 5,
                    type: 'BUY',
                    device: 'Galaxy S23 Ultra',
                    deviceModel: 'Galaxy S23 Ultra',
                    amount: 58999,
                    quote: 'Looked completely brand new. 32-point inspection diagnostic report was shared with the delivery. Best experience buying refurbished electronics in India.',
                    comment: 'Looked completely brand new. 32-point inspection diagnostic report was shared with the delivery. Best experience buying refurbished electronics in India.',
                    date: '4 days ago',
                    verified: true,
                },
            ];
            const reviews = type === 'buy' ? buyReviews : type === 'sell' ? sellReviews : [...sellReviews, ...buyReviews];
            res.status(200).json({ success: true, count: reviews.length, data: reviews });
        }
        catch (err) {
            next(err);
        }
    }
    // --- Banner Management (Admin Editable) ---
    static async getBanners(req, res, next) {
        try {
            let banners = await Banner_js_1.BannerModel.find({ isActive: true, isPopupModal: { $ne: true } }).sort({ displayOrder: 1, createdAt: -1 });
            // Starter banners only for a brand-new database: when the admin has switched every banner
            // off, none are shown (earlier this added three more copies on every visit)
            if (banners.length === 0 && (await Banner_js_1.BannerModel.countDocuments({ isPopupModal: { $ne: true } })) === 0) {
                const defaultBanners = [
                    {
                        tag: 'INSTANT VALUATION',
                        title: 'Sell Old Phone at Highest Price',
                        subtitle: 'Zero deductions for normal wear • Free doorstep pickup',
                        badge: 'Verified Payout',
                        color1: '#0F172A',
                        color2: '#1E293B',
                        icon: 'flash_on',
                        linkUrl: '/catalogue/brands',
                        isActive: true,
                        displayOrder: 1,
                    },
                    {
                        tag: 'REVOO GREEN FINANCE',
                        title: 'Instant UPI Cash in 60 Seconds',
                        subtitle: 'Payment credited to UPI / Bank before inspector leaves',
                        badge: '100% Guaranteed',
                        color1: '#0B6623',
                        color2: '#073814',
                        icon: 'account_balance_wallet',
                        linkUrl: '/catalogue/brands',
                        isActive: true,
                        displayOrder: 2,
                    },
                    {
                        tag: 'DATA SECURITY',
                        title: 'Certified ISO Data Erasure',
                        subtitle: 'Government-grade data wipe certificate issued instantly',
                        badge: 'Zero Data Risk',
                        color1: '#1E3A8A',
                        color2: '#0F172A',
                        icon: 'shield_outlined',
                        linkUrl: '/catalogue/brands',
                        isActive: true,
                        displayOrder: 3,
                    },
                ];
                banners = await Banner_js_1.BannerModel.insertMany(defaultBanners);
            }
            const settings = await getBannerCarouselSettings();
            res.status(200).json({ success: true, data: banners, settings });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminListBanners(req, res, next) {
        try {
            const [banners, settings] = await Promise.all([
                Banner_js_1.BannerModel.find().sort({ displayOrder: 1, createdAt: -1 }),
                getBannerCarouselSettings(),
            ]);
            res.status(200).json({ success: true, data: banners, settings });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminUpdateBannerSettings(req, res, next) {
        try {
            const parsed = parseAutoSwipeSeconds(req.body?.autoSwipeSeconds);
            if (parsed === null) {
                return next(new types_js_1.AppError('Please choose between 1 and 60 seconds (or 0 to pause auto-swipe).', 400));
            }
            await AppSetting_js_1.AppSettingModel.findOneAndUpdate({ key: BANNER_SETTINGS_KEY }, { $set: { value: { autoSwipeSeconds: parsed }, updatedByAdminId: req.admin?.id } }, { upsert: true, new: true });
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id || 'system',
                actorEmail: req.admin?.email || 'admin',
                action: 'UPDATE_BANNER_SETTINGS',
                resourceType: 'AppSetting',
                resourceId: BANNER_SETTINGS_KEY,
                diff: { autoSwipeSeconds: parsed },
            });
            res.status(200).json({
                success: true,
                message: parsed === 0 ? 'Auto-swipe paused (manual swipe only).' : `Banners set to swipe every ${parsed}s.`,
                data: { autoSwipeSeconds: parsed },
            });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminCreateBanner(req, res, next) {
        try {
            const { set } = bannerInput(req.body);
            if (!bannerHasContent(set))
                return next(new types_js_1.AppError(BANNER_EMPTY, 400));
            const banner = await Banner_js_1.BannerModel.create(set);
            res.status(201).json({ success: true, message: 'Banner created successfully.', data: banner });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminUpdateBanner(req, res, next) {
        try {
            const { id } = req.params;
            if (!mongoose_1.default.Types.ObjectId.isValid(id))
                return next(new types_js_1.AppError('Banner not found.', 404));
            const banner = await Banner_js_1.BannerModel.findById(id);
            if (!banner)
                return next(new types_js_1.AppError('Banner not found.', 404));
            const { set, unset } = bannerInput(req.body);
            banner.set(set);
            for (const key of unset)
                banner.set(key, undefined);
            if (!bannerHasContent(banner))
                return next(new types_js_1.AppError(BANNER_EMPTY, 400));
            await banner.save();
            res.status(200).json({ success: true, message: 'Banner updated successfully.', data: banner });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminDeleteBanner(req, res, next) {
        try {
            const { id } = req.params;
            await Banner_js_1.BannerModel.findByIdAndDelete(id);
            res.status(200).json({ success: true, message: 'Banner deleted successfully.' });
        }
        catch (err) {
            next(err);
        }
    }
    // --- Dedicated App Launch Popup Endpoints ---
    static async getAppPopup(req, res, next) {
        try {
            const popup = await Banner_js_1.BannerModel.findOne({ isPopupModal: true });
            if (!popup) {
                return res.status(200).json({ success: true, data: { isEnabled: false } });
            }
            res.status(200).json({
                success: true,
                data: {
                    isEnabled: popup.isActive === true,
                    ...popup.toObject(),
                },
            });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminSavePopup(req, res, next) {
        try {
            const { isEnabled = false, tag = 'LIVE SALE', title = 'Special Promotion', subtitle = '', badge = 'Exclusive Deal', popupActionText = 'BUY NOW', popupActionUrl = '/buy', imageUrl = '', color1 = '#059669', color2 = '#022C22', } = req.body;
            let popup = await Banner_js_1.BannerModel.findOne({ isPopupModal: true });
            if (popup) {
                popup.isActive = isEnabled;
                popup.tag = tag;
                popup.title = title;
                popup.subtitle = subtitle;
                popup.badge = badge;
                popup.popupActionText = popupActionText;
                popup.popupActionUrl = popupActionUrl;
                popup.linkUrl = popupActionUrl;
                popup.imageUrl = imageUrl;
                popup.color1 = color1;
                popup.color2 = color2;
                await popup.save();
            }
            else {
                popup = await Banner_js_1.BannerModel.create({
                    tag,
                    title,
                    subtitle,
                    badge,
                    icon: 'local_fire_department',
                    imageUrl,
                    isPopupModal: true,
                    popupActionText,
                    popupActionUrl,
                    linkUrl: popupActionUrl,
                    isActive: isEnabled,
                    color1,
                    color2,
                    displayOrder: 0,
                });
            }
            res.status(200).json({
                success: true,
                message: 'Launch popup updated successfully.',
                data: {
                    isEnabled: popup.isActive,
                    ...popup.toObject(),
                },
            });
        }
        catch (err) {
            next(err);
        }
    }
    // --- Admin Category Endpoints ---
    static async adminListCategories(req, res, next) {
        try {
            const categories = await Category_js_1.CategoryModel.find().sort({ displayOrder: 1, createdAt: 1 });
            res.status(200).json({ success: true, data: categories });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminCreateCategory(req, res, next) {
        try {
            const category = await Category_js_1.CategoryModel.create(req.body);
            res.status(201).json({ success: true, message: 'Category created successfully.', data: category });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminUpdateCategory(req, res, next) {
        try {
            const { id } = req.params;
            const category = await Category_js_1.CategoryModel.findByIdAndUpdate(id, req.body, { new: true });
            if (!category)
                return next(new types_js_1.AppError('Category not found.', 404));
            res.status(200).json({ success: true, message: 'Category updated successfully.', data: category });
        }
        catch (err) {
            next(err);
        }
    }
    // --- Orders & Invoices Management ---
    static async createOrderInvoice(req, res, next) {
        try {
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const { customerName, customerPhone, customerEmail, shippingAddress, addressTag, productId, paymentMethod, } = body;
            if (typeof customerName !== 'string' || !customerName.trim() ||
                typeof customerPhone !== 'string' || !customerPhone.trim() ||
                typeof customerEmail !== 'string' || !customerEmail.trim() ||
                typeof shippingAddress !== 'string' || !shippingAddress.trim()) {
                return next(new types_js_1.AppError('Customer name, phone, email, and shipping address are required.', 400));
            }
            const rawQty = body.quantity === undefined ? 1 : Number(body.quantity);
            if (!Number.isInteger(rawQty) || rawQty < 1 || rawQty > 20) {
                return next(new types_js_1.AppError('Quantity must be a whole number between 1 and 20.', 400));
            }
            let productName;
            let brand;
            let storage = typeof body.storage === 'string' && body.storage.trim() ? body.storage.trim() : '128GB';
            let color = typeof body.color === 'string' && body.color.trim() ? body.color.trim() : 'Standard';
            let grade = typeof body.grade === 'string' && body.grade.trim() ? body.grade.trim() : 'EXCELLENT';
            let unitPrice;
            if (productId !== undefined && productId !== null && productId !== '') {
                if (typeof productId !== 'string' || !mongoose_1.default.Types.ObjectId.isValid(productId)) {
                    return next(new types_js_1.AppError('Invalid product identifier.', 400));
                }
                const product = await RefurbishedProduct_js_1.RefurbishedProductModel.findById(productId).lean();
                if (!product) {
                    return next(new types_js_1.AppError('Selected product was not found.', 404));
                }
                if (!product.inStock) {
                    return next(new types_js_1.AppError('Selected product is currently out of stock.', 409));
                }
                productName = product.name;
                brand = product.brand;
                storage = product.storage || storage;
                color = product.color || color;
                grade = product.grade || grade;
                unitPrice = Number(product.salePrice);
                if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
                    return next(new types_js_1.AppError('Selected product does not have a valid sale price.', 400));
                }
            }
            else {
                if (typeof body.productName !== 'string' || !body.productName.trim() ||
                    typeof body.brand !== 'string' || !body.brand.trim()) {
                    return next(new types_js_1.AppError('Product name and brand are required.', 400));
                }
                unitPrice = Number(body.unitPrice);
                if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
                    return next(new types_js_1.AppError('Unit price must be a positive amount.', 400));
                }
                productName = body.productName.trim();
                brand = body.brand.trim();
            }
            const totalAmount = Math.round(unitPrice * rawQty);
            const year = new Date().getFullYear();
            const orderSeq = await (0, sequence_js_1.allocateNextSequence)(`buy-order-${year}`, () => (0, sequence_js_1.findMaxSequenceSuffix)(Invoice_js_1.InvoiceModel, 'orderNumber', new RegExp(`^GENIE-${year}-(\\d+)$`, 'i'), 1000));
            const orderNumber = `GENIE-${year}-${orderSeq}`;
            const { doc: invoice } = await (0, sequence_js_1.createWithUniqueSequence)({
                model: Invoice_js_1.InvoiceModel,
                field: 'invoiceNumber',
                counterKey: `buy-invoice-${year}`,
                formatNumber: (seq) => `GENIE-INV-${year}-${seq}`,
                extractPattern: new RegExp(`^GENIE-INV-${year}-(\\d+)$`, 'i'),
                defaultFloor: 1000,
                buildDoc: (invoiceNumber) => ({
                    invoiceNumber,
                    orderNumber,
                    customerName: customerName.trim(),
                    customerPhone: customerPhone.trim(),
                    customerEmail: customerEmail.toLowerCase().trim(),
                    shippingAddress: shippingAddress.trim(),
                    addressTag: typeof addressTag === 'string' && addressTag.trim() ? addressTag.trim() : 'Home',
                    productName,
                    brand,
                    storage,
                    color,
                    grade,
                    quantity: rawQty,
                    unitPrice,
                    totalAmount,
                    paymentMethod: typeof paymentMethod === 'string' && paymentMethod.trim() ? paymentMethod.trim() : 'Cash on Delivery (COD)',
                    status: 'CONFIRMED',
                }),
            });
            // Email both the team and the buyer about the new Buy order & invoice (not awaited)
            const invoiceObj = invoice.toObject();
            void NotificationService_js_1.NotificationService.emailAdmins((0, adminAlerts_js_1.newBuyOrderAlert)(invoiceObj));
            void NotificationService_js_1.NotificationService.emailCustomer(invoiceObj.customerEmail, (0, adminAlerts_js_1.customerOrderInvoiceEmail)(invoiceObj));
            res.status(201).json({
                success: true,
                message: 'Order placed & invoice generated successfully.',
                data: invoice,
            });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminListInvoices(req, res, next) {
        try {
            let invoices = await Invoice_js_1.InvoiceModel.find().sort({ createdAt: -1 });
            if (invoices.length === 0) {
                // Seed realistic starter customer tax invoices so admin immediately sees historical data
                const sampleInvoices = [
                    {
                        invoiceNumber: 'GENIE-INV-849201',
                        orderNumber: 'GENIE-982142',
                        customerName: 'Aarav Sharma',
                        customerPhone: '+91 98450 12345',
                        customerEmail: 'aarav.sharma@gmail.com',
                        shippingAddress: '42, Indiranagar 100ft Road, Bengaluru, Karnataka - 560038',
                        addressTag: 'Home',
                        productName: 'iPhone 15 Pro 256GB Natural Titanium',
                        brand: 'Apple',
                        storage: '256GB',
                        color: 'Natural Titanium',
                        grade: 'PRISTINE',
                        quantity: 1,
                        unitPrice: 84999,
                        totalAmount: 84999,
                        paymentMethod: 'Cash on Delivery (COD)',
                        status: 'CONFIRMED',
                        orderDate: new Date(Date.now() - 3600000 * 4),
                    },
                    {
                        invoiceNumber: 'GENIE-INV-732915',
                        orderNumber: 'GENIE-610492',
                        customerName: 'Priya Sundaram',
                        customerPhone: '+91 99620 67890',
                        customerEmail: 'priya.sundaram@outlook.com',
                        shippingAddress: '15, Anna Nagar 2nd Avenue, Chennai, Tamil Nadu - 600040',
                        addressTag: 'Work',
                        productName: 'Galaxy S24 Ultra 256GB Titanium Gray',
                        brand: 'Samsung',
                        storage: '256GB',
                        color: 'Titanium Gray',
                        grade: 'EXCELLENT',
                        quantity: 1,
                        unitPrice: 74999,
                        totalAmount: 74999,
                        paymentMethod: 'Instant UPI Transfer',
                        status: 'CONFIRMED',
                        orderDate: new Date(Date.now() - 3600000 * 24),
                    },
                    {
                        invoiceNumber: 'GENIE-INV-619482',
                        orderNumber: 'GENIE-452109',
                        customerName: 'Vikram Joshi',
                        customerPhone: '+91 97110 54321',
                        customerEmail: 'vikram.joshi@techcorp.in',
                        shippingAddress: 'Flat 702, Lodha Bellissimo, Worli, Mumbai, Maharashtra - 400018',
                        addressTag: 'Home',
                        productName: 'OnePlus 12 512GB Silky Black',
                        brand: 'OnePlus',
                        storage: '512GB',
                        color: 'Silky Black',
                        grade: 'GOOD',
                        quantity: 1,
                        unitPrice: 47999,
                        totalAmount: 47999,
                        paymentMethod: 'Pre-order Direct Verification',
                        status: 'PROCESSING',
                        orderDate: new Date(Date.now() - 3600000 * 48),
                    },
                ];
                invoices = await Invoice_js_1.InvoiceModel.insertMany(sampleInvoices);
            }
            const normalizedInvoices = invoices.map((doc) => {
                const item = doc.toObject ? doc.toObject() : doc;
                if (item.invoiceNumber && /^REV-/i.test(item.invoiceNumber)) {
                    item.invoiceNumber = item.invoiceNumber.replace(/^REV-/i, 'GENIE-');
                }
                if (item.orderNumber && /^REV-/i.test(item.orderNumber)) {
                    item.orderNumber = item.orderNumber.replace(/^REV-/i, 'GENIE-');
                }
                return item;
            });
            res.status(200).json({ success: true, count: normalizedInvoices.length, data: normalizedInvoices });
        }
        catch (err) {
            next(err);
        }
    }
}
exports.CatalogueController = CatalogueController;
//# sourceMappingURL=CatalogueController.js.map