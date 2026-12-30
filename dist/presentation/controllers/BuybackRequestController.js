"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BuybackRequestController = void 0;
const mongoose_1 = __importDefault(require("mongoose"));
const BuybackRequest_js_1 = require("../../infrastructure/database/models/BuybackRequest.js");
const Inspection_js_1 = require("../../infrastructure/database/models/Inspection.js");
const FinalOffer_js_1 = require("../../infrastructure/database/models/FinalOffer.js");
const CustomerOfferDecision_js_1 = require("../../infrastructure/database/models/CustomerOfferDecision.js");
const Payment_js_1 = require("../../infrastructure/database/models/Payment.js");
const DeviceReturn_js_1 = require("../../infrastructure/database/models/DeviceReturn.js");
const ValuationEngine_js_1 = require("../../domain/services/ValuationEngine.js");
const DevicePriceResolver_js_1 = require("../../infrastructure/pricing/DevicePriceResolver.js");
const contact_js_1 = require("../../shared/contact.js");
const regex_js_1 = require("../../shared/regex.js");
const NotificationService_js_1 = require("../../infrastructure/notifications/NotificationService.js");
const adminAlerts_js_1 = require("../../infrastructure/notifications/adminAlerts.js");
const DoorstepCheck_js_1 = require("../../infrastructure/database/models/DoorstepCheck.js");
const types_js_1 = require("../../shared/types.js");
const audit_middleware_js_1 = require("../middlewares/audit.middleware.js");
const StorageService_js_1 = require("../../infrastructure/storage/StorageService.js");
const playReviewer_js_1 = require("../../infrastructure/security/playReviewer.js");
const DeviceImage_js_1 = require("../../infrastructure/database/models/DeviceImage.js");
const User_js_1 = require("../../infrastructure/database/models/User.js");
const Employee_js_1 = require("../../infrastructure/database/models/Employee.js");
const sequence_js_1 = require("../../infrastructure/database/sequence.js");
const index_js_1 = require("../../config/index.js");
const PAYOUT_METHODS = ['UPI', 'BANK_TRANSFER', 'INSTANT_CASH'];
const TERMINAL_REQUEST_STATUSES = new Set([
    types_js_1.RequestStatus.PAYMENT_COMPLETED,
    types_js_1.RequestStatus.RETURNED,
]);
const COLLECTION_UPDATE_TARGETS = new Set([
    types_js_1.RequestStatus.SUBMITTED,
    types_js_1.RequestStatus.UNDER_REVIEW,
    types_js_1.RequestStatus.COLLECTION_SCHEDULED,
    types_js_1.RequestStatus.ASSIGNED_FOR_COLLECTION,
    types_js_1.RequestStatus.RECEIVED_BY_PARTNER,
    types_js_1.RequestStatus.COLLECTED,
    types_js_1.RequestStatus.RECEIVED_AT_INSPECTION_CENTRE,
    types_js_1.RequestStatus.UNDER_INSPECTION,
    types_js_1.RequestStatus.OFFER_ACCEPTED,
    types_js_1.RequestStatus.OFFER_REJECTED,
    types_js_1.RequestStatus.RETURN_INITIATED,
    types_js_1.RequestStatus.CANCELLED,
]);
const ASSIGN_ALLOWED_FROM = new Set([
    types_js_1.RequestStatus.SUBMITTED,
    types_js_1.RequestStatus.UNDER_REVIEW,
    types_js_1.RequestStatus.COLLECTION_SCHEDULED,
    types_js_1.RequestStatus.ASSIGNED_FOR_COLLECTION,
]);
const INSPECTION_ALLOWED_FROM = new Set([
    types_js_1.RequestStatus.SUBMITTED,
    types_js_1.RequestStatus.UNDER_REVIEW,
    types_js_1.RequestStatus.COLLECTION_SCHEDULED,
    types_js_1.RequestStatus.ASSIGNED_FOR_COLLECTION,
    types_js_1.RequestStatus.RECEIVED_BY_PARTNER,
    types_js_1.RequestStatus.COLLECTED,
    types_js_1.RequestStatus.RECEIVED_AT_INSPECTION_CENTRE,
    types_js_1.RequestStatus.UNDER_INSPECTION,
]);
const cleanText = (value, max = 200) => {
    if (value === undefined || value === null)
        return undefined;
    const text = String(value).trim().slice(0, max);
    return text || undefined;
};
/** Accepts both the website shape (addressLine1/addressLine2) and the app shape (street). */
const normalizePickupAddress = (raw) => {
    if (!raw || typeof raw !== 'object')
        return null;
    return {
        street: cleanText(raw.street ?? raw.addressLine1) || '',
        area: cleanText(raw.area ?? raw.addressLine2, 120),
        city: cleanText(raw.city, 80) || '',
        state: cleanText(raw.state, 80) || '',
        pincode: String(raw.pincode ?? '').replace(/\D/g, '').slice(0, 6),
        landmark: cleanText(raw.landmark, 120),
        preferredSlot: cleanText(raw.preferredSlot, 80),
    };
};
/** Payout preference chosen on the booking form (UPI ID or bank account, or cash). */
const normalizePayout = (raw) => {
    if (!raw || typeof raw !== 'object')
        return undefined;
    const method = String(raw.paymentMethod ?? raw.method ?? '').toUpperCase();
    if (!PAYOUT_METHODS.includes(method))
        return undefined;
    const bank = raw.bankAccount || raw;
    return {
        method: method,
        upiId: method === 'UPI' ? cleanText(raw.upiId, 100) : undefined,
        accountNumber: method === 'BANK_TRANSFER' ? cleanText(String(bank.accountNumber ?? '').replace(/\s/g, ''), 20) : undefined,
        ifscCode: method === 'BANK_TRANSFER' ? cleanText(String(bank.ifscCode ?? '').toUpperCase(), 11) : undefined,
        bankName: method === 'BANK_TRANSFER' ? cleanText(bank.bankName, 80) : undefined,
    };
};
const maskAccountNumber = (value) => (value ? `•••• ${value.slice(-4)}` : undefined);
/** Shape returned to customers: normalized device/contact fields, masked bank details, no internal notes. */
const toCustomerRequestView = (obj) => {
    const modelRef = obj.deviceDetails?.modelId;
    const populatedModel = modelRef && typeof modelRef === 'object' && 'slug' in modelRef ? modelRef : null;
    const view = {
        ...obj,
        requestNumber: obj.requestNumber ? String(obj.requestNumber).replace(/^REV-/i, 'GENIE-') : obj.requestNumber,
        deviceDetails: obj.deviceDetails
            ? { ...obj.deviceDetails, modelId: populatedModel ? populatedModel._id : modelRef }
            : obj.deviceDetails,
        device: {
            brand: obj.deviceDetails?.brandName || obj.device?.brand || '',
            modelName: obj.deviceDetails?.modelName || obj.device?.modelName || 'Smartphone',
            variant: obj.deviceDetails?.storageCapacity || obj.device?.variant || '',
            imageUrl: populatedModel?.imageUrl,
            slug: populatedModel?.slug,
        },
        customer: {
            fullName: obj.customerDetails?.fullName || obj.pickupAddress?.fullName || '',
            phone: obj.customerDetails?.phone || obj.pickupAddress?.phone || '',
            alternatePhone: obj.customerDetails?.alternatePhone,
            email: obj.customerDetails?.email,
        },
        scheduledPickupDate: obj.scheduledPickupDate ||
            obj.pickupAddress?.scheduledDate ||
            obj.pickupAddress?.preferredSlot ||
            obj.assignedCollector?.scheduledDate ||
            (obj.createdAt ? new Date(obj.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Tomorrow'),
        preferredTimeWindow: obj.preferredTimeWindow ||
            obj.pickupAddress?.preferredSlot ||
            obj.assignedCollector?.timeSlot ||
            '10:00 AM - 1:00 PM',
        indicativeValuation: obj.indicativeEstimate?.estimatedAmount || obj.indicativeValuation || 0,
        payoutDetails: obj.payoutDetails?.method
            ? { ...obj.payoutDetails, accountNumber: maskAccountNumber(obj.payoutDetails.accountNumber) }
            : undefined,
    };
    if (obj.activeOfferId && typeof obj.activeOfferId === 'object') {
        const { internalNotes: _internal, ...offer } = obj.activeOfferId;
        view.activeOfferId = offer;
        view.finalOfferAmount = offer.finalOfferedAmount;
    }
    if (obj.inspectionId && typeof obj.inspectionId === 'object') {
        const { internalInspectionNotes: _internal, ...inspection } = obj.inspectionId;
        view.inspectionId = inspection;
    }
    return view;
};
class BuybackRequestController {
    // --- Customer Operations ---
    static async submitRequest(req, res, next) {
        try {
            const userId = req.user?.id;
            const rawBody = req.body || {};
            const modelId = rawBody.modelId || rawBody.device?.modelId;
            const modelName = rawBody.device?.modelName;
            const variantIdInput = rawBody.variantId || rawBody.device?.variantId;
            const variantCapacityInput = rawBody.variantCapacity || rawBody.device?.variant;
            const declaredCondition = rawBody.declaredCondition || rawBody.conditions || {};
            // The website sends addressLine1/addressLine2, the mobile app sends street — accept both
            const pickupAddress = normalizePickupAddress(rawBody.pickupAddress);
            const payoutDetails = normalizePayout(rawBody.paymentDetails || rawBody.payoutDetails);
            if (!pickupAddress?.street || !pickupAddress.city || !pickupAddress.state || !/^\d{6}$/.test(pickupAddress.pincode)) {
                return next(new types_js_1.AppError('Please enter your full pickup address with a valid 6-digit pincode.', 400));
            }
            const photoUrls = await (0, DeviceImage_js_1.bookingPhotos)(rawBody.photoUrls, userId, 'CUSTOMER');
            // Resolve the exact catalogue device and its admin-configured price. Never fall back to an
            // unrelated model: booking the wrong device would quote the customer the wrong price.
            const resolved = await DevicePriceResolver_js_1.DevicePriceResolver.resolve({
                modelId: typeof modelId === 'string' ? modelId : undefined,
                modelName: typeof modelName === 'string' ? modelName : undefined,
                variantId: typeof variantIdInput === 'string' ? variantIdInput : undefined,
                variantCapacity: typeof variantCapacityInput === 'string' ? variantCapacityInput : undefined,
            });
            const model = resolved?.model;
            if (!resolved || !model || model.isArchived) {
                return next(new types_js_1.AppError('Selected device is unavailable. Please choose it again from the catalogue.', 400));
            }
            const variantId = resolved.variant?._id?.toString();
            const storageCapacity = resolved.variant?.capacity || (typeof variantCapacityInput === 'string' && variantCapacityInput) || 'Standard';
            const configRule = resolved.configRule;
            const pricingRule = {
                ...(configRule || {}),
                _id: configRule?._id ?? new mongoose_1.default.Types.ObjectId(),
                modelId: model._id,
                variantId: resolved.variant?._id,
                basePrice: resolved.basePrice,
                storagePriceAdjustment: resolved.variantAdjustment,
                version: configRule?.version || 1,
                isActive: true,
                effectiveFrom: configRule?.effectiveFrom || new Date(),
            };
            // Normalize declared condition for both DOFY and legacy formats
            const normCondition = { ...(declaredCondition || {}) };
            if (!normCondition.basicQuestions && (normCondition.isPhoneWorking !== undefined || normCondition.isTouchscreenWorking !== undefined ||
                normCondition.isDisplayOriginal !== undefined || normCondition.hasValidWarranty !== undefined)) {
                normCondition.basicQuestions = {
                    isPhoneWorking: normCondition.isPhoneWorking !== false && normCondition.isPhoneWorking !== 'false',
                    isTouchscreenWorking: normCondition.isTouchscreenWorking !== false && normCondition.isTouchscreenWorking !== 'false',
                    isDisplayOriginal: normCondition.isDisplayOriginal !== false && normCondition.isDisplayOriginal !== 'false',
                    hasValidWarranty: normCondition.hasValidWarranty === true || normCondition.hasValidWarranty === 'true',
                };
            }
            if (!normCondition.hardwareFaults && (normCondition.volumeButtonNotWorking !== undefined || normCondition.powerButtonNotWorking !== undefined ||
                normCondition.chargingPortNotWorking !== undefined || normCondition.wifiOrBluetoothNotWorking !== undefined ||
                normCondition.proximitySensorNotWorking !== undefined || normCondition.earSpeakerNotWorking !== undefined ||
                normCondition.vibratorNotWorking !== undefined)) {
                normCondition.hardwareFaults = {
                    volumeButtonNotWorking: normCondition.volumeButtonNotWorking === true || normCondition.volumeButtonNotWorking === 'true',
                    wifiOrBluetoothNotWorking: normCondition.wifiOrBluetoothNotWorking === true || normCondition.wifiOrBluetoothNotWorking === 'true',
                    chargingPortNotWorking: normCondition.chargingPortNotWorking === true || normCondition.chargingPortNotWorking === 'true',
                    proximitySensorNotWorking: normCondition.proximitySensorNotWorking === true || normCondition.proximitySensorNotWorking === 'true',
                    powerButtonNotWorking: normCondition.powerButtonNotWorking === true || normCondition.powerButtonNotWorking === 'true',
                    earSpeakerNotWorking: normCondition.earSpeakerNotWorking === true || normCondition.earSpeakerNotWorking === 'true',
                    vibratorNotWorking: normCondition.vibratorNotWorking === true || normCondition.vibratorNotWorking === 'true',
                };
            }
            const valuation = ValuationEngine_js_1.ValuationEngine.calculate({
                id: pricingRule._id.toString(),
                modelId: pricingRule.modelId.toString(),
                variantId: pricingRule.variantId?.toString() || '',
                basePrice: pricingRule.basePrice,
                storagePriceAdjustment: pricingRule.storagePriceAdjustment,
                customDeductions: pricingRule.customDeductions,
                customPercentages: pricingRule.customPercentages,
                minScrapPrice: pricingRule.minScrapPrice,
                customScrapFloor: pricingRule.customScrapFloor,
                deductions: pricingRule.deductions,
                deductionPercentages: pricingRule.deductionPercentages,
                deviceAgeDeductions: model.deviceAgeDeductions,
                ruleBasePrice: configRule?.basePrice,
                version: pricingRule.version,
                isActive: pricingRule.isActive,
                effectiveFrom: pricingRule.effectiveFrom,
            }, normCondition, DevicePriceResolver_js_1.DevicePriceResolver.engineConfig(configRule));
            // Resolve Customer Contact Details (guest bookings require all contact + full address fields)
            const isGuest = !userId;
            const rawNameInput = rawBody.pickupAddress?.fullName ?? rawBody.customer?.fullName;
            const rawPhoneInput = rawBody.pickupAddress?.phone ?? rawBody.customer?.phone ?? rawBody.phone;
            const normalizedPrimaryPhone = (0, contact_js_1.normalizeIndianMobile)(rawPhoneInput);
            if (isGuest) {
                if (typeof rawNameInput !== 'string' || !rawNameInput.trim()) {
                    return next(new types_js_1.AppError('Please enter your full name.', 400));
                }
                if (!normalizedPrimaryPhone) {
                    return next(new types_js_1.AppError('Please enter a valid 10-digit mobile number.', 400));
                }
                if (!pickupAddress.area) {
                    return next(new types_js_1.AppError('Please enter your area / locality and complete pickup address.', 400));
                }
            }
            const customerFullName = (typeof rawNameInput === 'string' && rawNameInput.trim()) ||
                req.user?.fullName ||
                req.user?.email ||
                'Valued Customer';
            const customerPhone = normalizedPrimaryPhone ||
                rawBody.pickupAddress?.phone ||
                rawBody.customer?.phone ||
                rawBody.phone ||
                req.user?.phone ||
                'N/A';
            // For logged-in customers, alternate phone remains optional; for guest bookings, a distinct 10-digit number is mandatory.
            const alternateInput = rawBody.pickupAddress?.alternatePhone ?? rawBody.customer?.alternatePhone ?? rawBody.alternatePhone;
            let alternatePhone;
            if (alternateInput !== undefined && alternateInput !== null && String(alternateInput).trim() !== '') {
                const normalized = (0, contact_js_1.normalizeIndianMobile)(alternateInput);
                if (!normalized) {
                    return next(new types_js_1.AppError('Please enter a valid 10-digit alternative phone number, or leave it empty.', 400));
                }
                if (normalized === customerPhone) {
                    if (isGuest) {
                        return next(new types_js_1.AppError('Alternative phone number must be different from your primary phone number.', 400));
                    }
                }
                else {
                    alternatePhone = normalized;
                }
            }
            else if (isGuest) {
                return next(new types_js_1.AppError('Please enter an alternative 10-digit phone number.', 400));
            }
            const rawEmailInput = rawBody.pickupAddress?.email ?? rawBody.customer?.email ?? rawBody.email;
            const trimmedInputEmail = typeof rawEmailInput === 'string' ? rawEmailInput.trim().toLowerCase() : '';
            const validInputEmail = trimmedInputEmail && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedInputEmail) ? trimmedInputEmail : '';
            if (isGuest && !validInputEmail) {
                return next(new types_js_1.AppError('Please enter a valid email address so we can send your booking code.', 400));
            }
            let customerEmail = validInputEmail || req.user?.email;
            if (!customerEmail && userId) {
                const owner = await User_js_1.UserModel.findById(userId).select('email').lean();
                if (owner?.email)
                    customerEmail = owner.email;
            }
            // If user profile is missing a phone number, update UserModel atomically only if unclaimed
            if (userId && customerPhone && customerPhone !== 'N/A') {
                const canonicalPhone = (0, contact_js_1.normalizeIndianMobile)(customerPhone);
                if (canonicalPhone) {
                    const taken = await User_js_1.UserModel.exists({
                        _id: { $ne: userId },
                        phone: { $in: (0, contact_js_1.phoneLookupCandidates)(canonicalPhone) },
                    });
                    if (!taken) {
                        const profileUpdate = { phone: canonicalPhone };
                        const userDoc = await User_js_1.UserModel.findById(userId).select('phone fullName').lean();
                        if (userDoc && !userDoc.phone) {
                            if (customerFullName && customerFullName !== 'Valued Customer' && !userDoc.fullName) {
                                profileUpdate.fullName = customerFullName;
                            }
                            await User_js_1.UserModel.updateOne({ _id: userId, $or: [{ phone: { $exists: false } }, { phone: null }, { phone: '' }] }, { $set: profileUpdate });
                        }
                    }
                }
            }
            // Generate unique sequential request number: GENIE-YYYY-XXXX (atomic counter, safe across gaps & concurrency)
            const year = new Date().getFullYear();
            const { doc: buybackRequest, sequenceNumber: requestNumber } = await (0, sequence_js_1.createWithUniqueSequence)({
                model: BuybackRequest_js_1.BuybackRequestModel,
                field: 'requestNumber',
                counterKey: `buyback-request-${year}`,
                formatNumber: (seq) => `GENIE-${year}-${seq}`,
                extractPattern: new RegExp(`^(?:GENIE|REV)-${year}-(\\d+)$`, 'i'),
                defaultFloor: 1000,
                buildDoc: (generatedNumber) => ({
                    requestNumber: generatedNumber,
                    userId,
                    customerDetails: {
                        fullName: customerFullName,
                        phone: customerPhone,
                        alternatePhone,
                        email: customerEmail,
                    },
                    deviceDetails: {
                        brandId: model.brandId._id,
                        brandName: model.brandId.name,
                        modelId: model._id,
                        modelName: model.name,
                        variantId: variantId && mongoose_1.default.Types.ObjectId.isValid(variantId) ? variantId : undefined,
                        storageCapacity,
                    },
                    declaredCondition,
                    indicativeEstimate: {
                        basePrice: valuation.basePrice,
                        storageAdjustment: valuation.storageAdjustment,
                        totalDeductions: valuation.totalDeductions,
                        totalBonuses: valuation.totalBonuses,
                        estimatedAmount: valuation.finalCalculatedAmount,
                        pricingRuleVersion: valuation.pricingRuleVersion,
                        breakdown: valuation.breakdown,
                    },
                    photoUrls: photoUrls || [],
                    pickupAddress,
                    payoutDetails,
                    scheduledPickupDate: rawBody.scheduledPickupDate || rawBody.pickupAddress?.scheduledDate || rawBody.pickupAddress?.preferredSlot,
                    preferredTimeWindow: rawBody.preferredTimeWindow || rawBody.pickupAddress?.preferredSlot,
                    isReviewerDemo: (0, playReviewer_js_1.isPlayReviewerEmail)(req.user?.email),
                    status: types_js_1.RequestStatus.SUBMITTED,
                    timeline: [
                        {
                            status: types_js_1.RequestStatus.SUBMITTED,
                            timestamp: new Date(),
                            note: 'Buyback request submitted by customer with indicative valuation.',
                            updatedBy: 'Customer',
                        },
                    ],
                }),
            });
            const isReviewerBooking = Boolean(buybackRequest.isReviewerDemo);
            let confirmationEmailSent = false;
            const savedObj = buybackRequest.toObject();
            if (!isReviewerBooking) {
                // Dispatch notification to operations
                await NotificationService_js_1.NotificationService.notify({
                    recipientType: 'ADMIN',
                    destination: 'admin@revoo.com',
                    channel: 'IN_APP',
                    title: `New Buyback Request: ${requestNumber}`,
                    body: `New request for ${model.name} (${storageCapacity}) with estimate ₹${valuation.finalCalculatedAmount}.`,
                    metadata: { requestId: buybackRequest._id, requestNumber },
                });
                // Email the team and customer (customer confirmation uses Resend HTTPS API cleanly without throwing)
                void NotificationService_js_1.NotificationService.emailAdmins((0, adminAlerts_js_1.newPickupRequestAlert)(savedObj));
                confirmationEmailSent = savedObj.customerDetails?.email
                    ? await NotificationService_js_1.NotificationService.emailCustomer(savedObj.customerDetails.email, (0, adminAlerts_js_1.customerPickupConfirmationEmail)(savedObj))
                    : false;
            }
            res.status(201).json({
                success: true,
                message: 'Buyback request submitted successfully.',
                data: buybackRequest,
                confirmationEmailSent,
                confirmationEmail: savedObj.customerDetails?.email,
            });
        }
        catch (err) {
            next(err);
        }
    }
    static async getMyRequests(req, res, next) {
        try {
            const requests = await BuybackRequest_js_1.BuybackRequestModel.find({ userId: req.user?.id })
                .sort({ createdAt: -1 })
                .populate('deviceDetails.modelId', 'imageUrl slug');
            // If user profile is missing a phone number, sync from historical requests only if unclaimed
            if (req.user?.id && requests.length > 0) {
                const userDoc = await User_js_1.UserModel.findById(req.user.id);
                if (userDoc && !userDoc.phone) {
                    const foundPhone = requests.find((r) => r.customerDetails?.phone && r.customerDetails.phone !== 'N/A')?.customerDetails?.phone ||
                        requests[0].pickupAddress?.phone;
                    const canonicalPhone = (0, contact_js_1.normalizeIndianMobile)(foundPhone);
                    if (canonicalPhone) {
                        const taken = await User_js_1.UserModel.exists({
                            _id: { $ne: req.user.id },
                            phone: { $in: (0, contact_js_1.phoneLookupCandidates)(canonicalPhone) },
                        });
                        if (!taken) {
                            await User_js_1.UserModel.updateOne({ _id: req.user.id, $or: [{ phone: { $exists: false } }, { phone: null }, { phone: '' }] }, { $set: { phone: canonicalPhone } });
                        }
                    }
                }
            }
            const mapped = requests.map((r) => toCustomerRequestView(r.toObject ? r.toObject() : r));
            res.status(200).json({ success: true, data: mapped });
        }
        catch (err) {
            next(err);
        }
    }
    static async getMyRequestDetails(req, res, next) {
        try {
            const { id } = req.params;
            // Accept either the Mongo id or the human request number (e.g. GENIE-2026-1011)
            const lookup = mongoose_1.default.Types.ObjectId.isValid(id) ? { _id: id } : { requestNumber: String(id).toUpperCase() };
            const request = await BuybackRequest_js_1.BuybackRequestModel.findOne({ ...lookup, userId: req.user?.id })
                .populate('activeOfferId')
                .populate('inspectionId')
                .populate('paymentId')
                .populate('returnId')
                .populate('deviceDetails.modelId', 'imageUrl slug');
            if (!request) {
                return next(new types_js_1.AppError('Buyback request not found.', 404));
            }
            res.status(200).json({ success: true, data: toCustomerRequestView(request.toObject()) });
        }
        catch (err) {
            next(err);
        }
    }
    /**
     * Booking lookup by human request number (e.g. GENIE-2026-1042).
     * - Logged-in customers may only track bookings belonging to their own account (or matching their verified email/phone).
     * - Registered-user bookings cannot be tracked anonymously without logging in.
     * - Guest bookings (no userId) remain trackable with non-PII status/timeline summary only.
     */
    static async trackByRequestNumber(req, res, next) {
        try {
            const normalized = String(req.params.requestNumber || '').trim().toUpperCase();
            if (!/^(?:GENIE|REV)-\d{4}-\d+$/.test(normalized)) {
                return next(new types_js_1.AppError('Please enter a valid booking number (e.g. GENIE-2026-1042).', 400));
            }
            const candidates = [normalized, normalized.replace(/^GENIE-/i, 'REV-')];
            const request = await BuybackRequest_js_1.BuybackRequestModel.findOne({ requestNumber: { $in: candidates } })
                .select('userId customerDetails.email customerDetails.phone requestNumber status createdAt scheduledPickupDate preferredTimeWindow deviceDetails.modelName deviceDetails.storageCapacity timeline.status timeline.timestamp')
                .lean();
            if (!request)
                return next(new types_js_1.AppError('Booking not found. Please check your booking number.', 404));
            if (req.user?.id) {
                const ownsByUserId = Boolean(request.userId && String(request.userId) === req.user.id);
                const ownsGuestByEmail = Boolean(!request.userId &&
                    req.user.email &&
                    request.customerDetails?.email &&
                    request.customerDetails.email.toLowerCase().trim() === req.user.email.toLowerCase().trim());
                const reqPhoneDigits = (req.user.phone || '').replace(/\D/g, '').slice(-10);
                const bookingPhoneDigits = (request.customerDetails?.phone || '').replace(/\D/g, '').slice(-10);
                const ownsGuestByPhone = Boolean(!request.userId && reqPhoneDigits.length === 10 && reqPhoneDigits === bookingPhoneDigits);
                if (!ownsByUserId && !ownsGuestByEmail && !ownsGuestByPhone) {
                    return next(new types_js_1.AppError('Booking not found for your account.', 404));
                }
            }
            else if (request.userId) {
                return next(new types_js_1.AppError('Please log in to the account that owns this booking to track it.', 401));
            }
            res.set('Cache-Control', 'no-store').json({
                success: true,
                data: {
                    publicTracking: true,
                    requestNumber: normalized.replace(/^REV-/i, 'GENIE-'),
                    status: request.status,
                    createdAt: request.createdAt,
                    scheduledPickupDate: request.scheduledPickupDate,
                    preferredTimeWindow: request.preferredTimeWindow,
                    device: { modelName: request.deviceDetails?.modelName, variant: request.deviceDetails?.storageCapacity },
                    timeline: request.timeline?.map(({ status, timestamp }) => ({ status, timestamp })),
                },
            });
        }
        catch (err) {
            next(err);
        }
    }
    static async handleCustomerOfferDecision(req, res, next) {
        try {
            const { id } = req.params;
            const { decision, rejectionReason } = req.body || {};
            if (decision !== 'ACCEPTED' && decision !== 'REJECTED') {
                return next(new types_js_1.AppError('Decision must be ACCEPTED or REJECTED.', 400));
            }
            if (rejectionReason !== undefined && typeof rejectionReason !== 'string') {
                return next(new types_js_1.AppError('Rejection reason must be text.', 400));
            }
            const request = await BuybackRequest_js_1.BuybackRequestModel.findOne({ _id: id, userId: req.user?.id });
            if (!request)
                return next(new types_js_1.AppError('Request not found.', 404));
            if (request.status !== types_js_1.RequestStatus.AWAITING_CUSTOMER_DECISION && request.status !== types_js_1.RequestStatus.FINAL_OFFER_GENERATED) {
                return next(new types_js_1.AppError(`Cannot make decision on request in status: ${request.status}`, 400));
            }
            const now = new Date();
            const activeOffer = await FinalOffer_js_1.FinalOfferModel.findOne({ requestId: request._id, status: types_js_1.FinalOfferStatus.ISSUED });
            if (!activeOffer) {
                return next(new types_js_1.AppError('No active final offer found for this request.', 404));
            }
            if (activeOffer.validUntil && new Date(activeOffer.validUntil).getTime() <= now.getTime()) {
                await FinalOffer_js_1.FinalOfferModel.updateOne({ _id: activeOffer._id, status: types_js_1.FinalOfferStatus.ISSUED }, { $set: { status: types_js_1.FinalOfferStatus.EXPIRED } });
                return next(new types_js_1.AppError('This final offer has expired. Please contact support for a refreshed offer.', 400));
            }
            const nextOfferStatus = decision === 'ACCEPTED' ? types_js_1.FinalOfferStatus.ACCEPTED : types_js_1.FinalOfferStatus.REJECTED;
            const cleanReason = decision === 'REJECTED' ? cleanText(rejectionReason, 500) : undefined;
            // Atomically claim the ISSUED offer before writing decision/request transition
            const claimedOffer = await FinalOffer_js_1.FinalOfferModel.findOneAndUpdate({
                _id: activeOffer._id,
                requestId: request._id,
                status: types_js_1.FinalOfferStatus.ISSUED,
                $or: [{ validUntil: { $gt: now } }, { validUntil: null }, { validUntil: { $exists: false } }],
            }, {
                $set: {
                    status: nextOfferStatus,
                    customerDecision: decision,
                    decidedAt: now,
                    ...(cleanReason !== undefined ? { rejectionReason: cleanReason } : {}),
                },
            }, { new: true });
            if (!claimedOffer) {
                return next(new types_js_1.AppError('This final offer has already been decided or has expired.', 409));
            }
            const ipAddress = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '';
            const userAgent = req.headers['user-agent'] || '';
            // Record immutable customer decision
            await CustomerOfferDecision_js_1.CustomerOfferDecisionModel.create({
                requestId: request._id,
                offerId: claimedOffer._id,
                decision,
                rejectionReason: cleanReason,
                ipAddress: Array.isArray(ipAddress) ? ipAddress[0] : ipAddress,
                userAgent,
            });
            const nextStatus = decision === 'ACCEPTED' ? types_js_1.RequestStatus.OFFER_ACCEPTED : types_js_1.RequestStatus.OFFER_REJECTED;
            const updatedRequest = await BuybackRequest_js_1.BuybackRequestModel.findOneAndUpdate({
                _id: request._id,
                status: { $in: [types_js_1.RequestStatus.AWAITING_CUSTOMER_DECISION, types_js_1.RequestStatus.FINAL_OFFER_GENERATED] },
            }, {
                $set: { status: nextStatus },
                $push: {
                    timeline: {
                        status: nextStatus,
                        timestamp: now,
                        note: decision === 'ACCEPTED'
                            ? `Customer accepted final offer of ₹${claimedOffer.finalOfferedAmount}. Proceeding to payment.`
                            : `Customer rejected final offer of ₹${claimedOffer.finalOfferedAmount}. Reason: ${cleanReason || 'None stated'}. Proceeding to return coordination.`,
                        updatedBy: 'Customer',
                    },
                },
            }, { new: true });
            // Notify Admin
            await NotificationService_js_1.NotificationService.notify({
                recipientType: 'ADMIN',
                destination: 'admin@revoo.com',
                channel: 'IN_APP',
                title: `Offer ${decision} for ${request.requestNumber}`,
                body: `Customer ${decision.toLowerCase()} offer for ${request.deviceDetails.modelName}. Amount: ₹${claimedOffer.finalOfferedAmount}.`,
                metadata: { requestId: request._id, decision },
            });
            res.status(200).json({
                success: true,
                message: `Offer ${decision.toLowerCase()} successfully.`,
                data: { request: updatedRequest ?? request, offer: claimedOffer },
            });
        }
        catch (err) {
            next(err);
        }
    }
    static async uploadDeviceImage(req, res, next) {
        try {
            if (!req.file) {
                return next(new types_js_1.AppError('No file uploaded or file rejected by validator.', 400));
            }
            const { url: fileUrl } = await StorageService_js_1.StorageService.saveImage(req.file.buffer, req.file.mimetype, 'requests');
            const deviceImage = await DeviceImage_js_1.DeviceImageModel.create({
                imageUrl: fileUrl,
                imageType: req.body.imageType || 'CUSTOMER_FRONT',
                uploadedByRole: req.partner ? 'INSPECTOR' : 'CUSTOMER',
                uploadedById: req.partner?.id || req.user?.id,
                fileSizeBytes: req.file.size,
                mimeType: req.file.mimetype,
            });
            res.status(201).json({
                success: true,
                message: 'Image uploaded successfully.',
                data: {
                    id: deviceImage._id,
                    imageUrl: fileUrl,
                },
            });
        }
        catch (err) {
            next(err);
        }
    }
    // --- Admin Operations ---
    static async adminListRequests(req, res, next) {
        try {
            const { status, brandId, search, page = '1', limit = '20' } = req.query;
            const filter = { isReviewerDemo: { $ne: true } };
            if (status)
                filter.status = status;
            if (brandId)
                filter['deviceDetails.brandId'] = brandId;
            if (typeof search === 'string' && search.trim()) {
                const trimmedSearch = search.trim();
                const safeSearch = (0, regex_js_1.escapeRegex)(trimmedSearch);
                const cleanSearch = trimmedSearch.replace(/^(GENIE|REV)-/i, '');
                const safeCleanSearch = (0, regex_js_1.escapeRegex)(cleanSearch);
                filter.$or = [
                    { requestNumber: { $regex: safeSearch, $options: 'i' } },
                    { requestNumber: { $regex: safeCleanSearch, $options: 'i' } },
                    { 'customerDetails.fullName': { $regex: safeSearch, $options: 'i' } },
                    { 'customerDetails.phone': { $regex: safeSearch, $options: 'i' } },
                    { 'customerDetails.alternatePhone': { $regex: safeSearch, $options: 'i' } },
                    { 'deviceDetails.modelName': { $regex: safeSearch, $options: 'i' } },
                ];
            }
            const rawPage = Number.parseInt(String(page || '1'), 10);
            const rawLimit = Number.parseInt(String(limit || '20'), 10);
            const pageNum = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
            const limitNum = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(100, rawLimit) : 20;
            const skip = (pageNum - 1) * limitNum;
            const [requests, total] = await Promise.all([
                BuybackRequest_js_1.BuybackRequestModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limitNum),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments(filter),
            ]);
            const normalizedRequests = requests.map((doc) => {
                const item = doc.toObject ? doc.toObject() : doc;
                if (item.requestNumber && /^REV-/i.test(item.requestNumber)) {
                    item.requestNumber = item.requestNumber.replace(/^REV-/i, 'GENIE-');
                }
                return item;
            });
            res.status(200).json({
                success: true,
                data: normalizedRequests,
                meta: {
                    total,
                    page: pageNum,
                    limit: limitNum,
                    totalPages: Math.ceil(total / limitNum),
                },
            });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminGetRequestDetails(req, res, next) {
        try {
            const { id } = req.params;
            const request = await BuybackRequest_js_1.BuybackRequestModel.findById(id)
                .populate('userId', 'fullName phone email address')
                .populate('activeOfferId')
                .populate('inspectionId')
                .populate('paymentId')
                .populate('returnId');
            if (!request)
                return next(new types_js_1.AppError('Request not found', 404));
            const item = request.toObject ? request.toObject() : request;
            if (item.requestNumber && /^REV-/i.test(item.requestNumber)) {
                item.requestNumber = item.requestNumber.replace(/^REV-/i, 'GENIE-');
            }
            res.status(200).json({ success: true, data: item });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminAssignCollection(req, res, next) {
        try {
            const { id } = req.params;
            const { collectorStaffId, collectorStaffName, scheduledDate, timeSlot, notes } = req.body;
            const request = await BuybackRequest_js_1.BuybackRequestModel.findById(id);
            if (!request)
                return next(new types_js_1.AppError('Request not found', 404));
            if (request.isReviewerDemo) {
                return next(new types_js_1.AppError('Cannot assign real pickup partners to a Google Play reviewer demo booking.', 400));
            }
            if (!ASSIGN_ALLOWED_FROM.has(request.status)) {
                return next(new types_js_1.AppError(`Cannot assign collection for request in status: ${request.status}`, 400));
            }
            const rawName = typeof collectorStaffName === 'string' ? collectorStaffName.trim() : '';
            const hasRealStaffId = typeof collectorStaffId === 'string' &&
                mongoose_1.default.Types.ObjectId.isValid(collectorStaffId) &&
                collectorStaffId !== '65e94b281b37f40192a54321';
            let resolvedEmployee = hasRealStaffId
                ? await Employee_js_1.EmployeeModel.findById(collectorStaffId).select('_id fullName employeeCode email partnerAccessEnabled').lean()
                : null;
            if (!resolvedEmployee && rawName) {
                resolvedEmployee = await Employee_js_1.EmployeeModel.findOne({
                    fullName: { $regex: `^\\s*${(0, regex_js_1.escapeRegex)(rawName)}\\s*$`, $options: 'i' },
                })
                    .select('_id fullName employeeCode email partnerAccessEnabled')
                    .lean();
            }
            const staffName = resolvedEmployee?.fullName || rawName;
            if (!staffName) {
                return next(new types_js_1.AppError('Please choose or enter collection staff.', 400));
            }
            const parsedDate = scheduledDate ? new Date(scheduledDate) : new Date();
            const safeDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
            request.assignedCollector = {
                ...(resolvedEmployee?._id ? { staffId: resolvedEmployee._id } : {}),
                staffName,
                scheduledDate: safeDate,
                timeSlot: timeSlot || 'Morning (10 AM - 1 PM)',
            };
            request.status = types_js_1.RequestStatus.ASSIGNED_FOR_COLLECTION;
            request.timeline.push({
                status: types_js_1.RequestStatus.ASSIGNED_FOR_COLLECTION,
                timestamp: new Date(),
                note: `Collection assigned to ${staffName} for ${safeDate.toLocaleDateString()}. Notes: ${notes || 'None'}`,
                updatedBy: req.admin?.fullName || 'Admin',
            });
            await request.save();
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id,
                actorEmail: req.admin?.email,
                action: 'ASSIGN_COLLECTION',
                resourceType: 'BuybackRequest',
                resourceId: request._id.toString(),
                diff: { collectorStaffName, scheduledDate },
            });
            if (resolvedEmployee?.email) {
                void NotificationService_js_1.NotificationService.emailPartner(resolvedEmployee.email, (0, adminAlerts_js_1.partnerAssignmentEmail)(resolvedEmployee, request.toObject ? request.toObject() : request, {
                    scheduledDate: safeDate,
                    timeSlot: request.assignedCollector?.timeSlot,
                    notes: typeof notes === 'string' ? notes : undefined,
                    assignedBy: req.admin?.fullName,
                }));
            }
            res.status(200).json({ success: true, message: 'Collection staff assigned successfully.', data: request });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminUpdateCollectionStatus(req, res, next) {
        try {
            const { id } = req.params;
            const { status, notes } = req.body;
            if (!Object.values(types_js_1.RequestStatus).includes(status)) {
                return next(new types_js_1.AppError('Choose a valid status.', 400));
            }
            if (!COLLECTION_UPDATE_TARGETS.has(status)) {
                return next(new types_js_1.AppError(`Status ${status} must be recorded through its dedicated workflow step.`, 400));
            }
            const request = await BuybackRequest_js_1.BuybackRequestModel.findById(id);
            if (!request)
                return next(new types_js_1.AppError('Request not found', 404));
            if (TERMINAL_REQUEST_STATUSES.has(request.status)) {
                return next(new types_js_1.AppError(`Cannot update collection status of a closed request (${request.status}).`, 400));
            }
            const previousStatus = request.status;
            request.status = status;
            request.timeline.push({
                status,
                timestamp: new Date(),
                note: notes || `Collection status updated to ${status}.`,
                updatedBy: req.admin?.fullName || 'Admin',
            });
            await request.save();
            // When Admin verifies & marks the request as Collected, email the finalized invoice to the customer
            let invoiceNumber;
            let invoiceSentTo = null;
            if (status === types_js_1.RequestStatus.COLLECTED && previousStatus !== types_js_1.RequestStatus.COLLECTED) {
                const reqObj = request.toObject ? request.toObject() : request;
                if (reqObj.requestNumber && /^REV-/i.test(reqObj.requestNumber)) {
                    reqObj.requestNumber = reqObj.requestNumber.replace(/^REV-/i, 'GENIE-');
                }
                let customerEmail = reqObj.customerDetails?.email;
                if (!customerEmail && reqObj.userId) {
                    const owner = await User_js_1.UserModel.findById(reqObj.userId).select('email').lean();
                    customerEmail = owner?.email;
                }
                const enrichedReq = customerEmail && !reqObj.customerDetails?.email
                    ? { ...reqObj, customerDetails: { ...(reqObj.customerDetails || {}), email: customerEmail } }
                    : reqObj;
                const latestAgreedCheck = await DoorstepCheck_js_1.DoorstepCheckModel.findOne({
                    requestId: request._id,
                    outcome: 'AGREED',
                })
                    .sort({ createdAt: -1 })
                    .lean();
                invoiceNumber = (0, adminAlerts_js_1.saleInvoiceNumber)(reqObj.requestNumber);
                const baseInvoiceMail = latestAgreedCheck
                    ? (0, adminAlerts_js_1.customerDoorstepInvoiceEmail)(latestAgreedCheck, enrichedReq)
                    : (0, adminAlerts_js_1.customerCollectedInvoiceEmail)(enrichedReq);
                const pdfAttachment = await (0, adminAlerts_js_1.buildBuybackInvoicePdfAttachment)(enrichedReq, latestAgreedCheck).catch((err) => {
                    console.error('[BuybackRequestController] Failed generating collection invoice PDF:', err);
                    return null;
                });
                const invoiceMail = pdfAttachment ? { ...baseInvoiceMail, attachments: [pdfAttachment] } : baseInvoiceMail;
                if (customerEmail) {
                    invoiceSentTo = customerEmail;
                    void NotificationService_js_1.NotificationService.emailCustomer(customerEmail, invoiceMail);
                }
                void NotificationService_js_1.NotificationService.emailAdmins({
                    ...invoiceMail,
                    greeting: 'Hello Genie Team,',
                    intro: `Admin (${req.admin?.fullName || 'Admin'}) verified & marked ${reqObj.requestNumber} as Collected.${customerEmail ? ` Customer invoice PDF sent to ${customerEmail}.` : ''}`,
                    link: reqObj._id ? { label: 'Open request in admin', url: `${index_js_1.config.adminAlerts.adminUrl}/requests/${reqObj._id}` } : undefined,
                });
            }
            res.status(200).json({
                success: true,
                message: 'Collection status updated.',
                data: request,
                ...(invoiceNumber ? { invoiceNumber, invoiceSentTo } : {}),
            });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminSubmitInspection(req, res, next) {
        try {
            const { id } = req.params;
            const { actualCondition, discrepancies, evidencePhotoUrls, suggestedOfferAmount, internalInspectionNotes, customerVisibleNotes } = req.body;
            const request = await BuybackRequest_js_1.BuybackRequestModel.findById(id);
            if (!request)
                return next(new types_js_1.AppError('Request not found', 404));
            if (!INSPECTION_ALLOWED_FROM.has(request.status)) {
                return next(new types_js_1.AppError(`Cannot submit inspection for request in status: ${request.status}`, 400));
            }
            const inspection = await Inspection_js_1.InspectionModel.create({
                requestId: request._id,
                inspectorId: req.admin?.id,
                inspectorName: req.admin?.fullName || 'Inspection Specialist',
                actualCondition,
                discrepancies: discrepancies || [],
                evidencePhotoUrls: evidencePhotoUrls || [],
                suggestedOfferAmount,
                internalInspectionNotes,
                customerVisibleNotes,
                completedAt: new Date(),
            });
            request.inspectionId = inspection._id;
            request.status = types_js_1.RequestStatus.UNDER_INSPECTION;
            request.timeline.push({
                status: types_js_1.RequestStatus.UNDER_INSPECTION,
                timestamp: new Date(),
                note: `Physical inspection completed by ${req.admin?.fullName}. Condition verified. Discrepancies noted: ${discrepancies?.length || 0}.`,
                updatedBy: req.admin?.fullName || 'Inspector',
            });
            await request.save();
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id,
                actorEmail: req.admin?.email,
                action: 'SUBMIT_INSPECTION',
                resourceType: 'Inspection',
                resourceId: inspection._id.toString(),
                diff: { suggestedOfferAmount, discrepanciesCount: discrepancies?.length },
            });
            res.status(201).json({ success: true, message: 'Inspection report recorded.', data: { inspection, request } });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminGenerateFinalOffer(req, res, next) {
        try {
            const { id } = req.params;
            const { finalOfferedAmount, valuationExplanation, internalNotes, validityDays = 7 } = req.body;
            const request = await BuybackRequest_js_1.BuybackRequestModel.findById(id);
            if (!request)
                return next(new types_js_1.AppError('Request not found', 404));
            // Check input & workflow rules before creating or superseding any offer
            const offerAmount = Number(finalOfferedAmount);
            if (!Number.isFinite(offerAmount) || offerAmount <= 0) {
                return next(new types_js_1.AppError('Enter the final offer amount.', 400));
            }
            if (!request.inspectionId)
                return next(new types_js_1.AppError('Submit the inspection before the final offer.', 400));
            if (TERMINAL_REQUEST_STATUSES.has(request.status) ||
                request.status === types_js_1.RequestStatus.OFFER_ACCEPTED ||
                request.status === types_js_1.RequestStatus.PAYMENT_PROCESSING ||
                request.status === types_js_1.RequestStatus.RETURN_INITIATED) {
                return next(new types_js_1.AppError(`Cannot generate a final offer for request in status: ${request.status}`, 400));
            }
            const offerCount = await FinalOffer_js_1.FinalOfferModel.countDocuments({ requestId: request._id });
            const offerVersion = offerCount + 1;
            const days = Math.min(90, Math.max(1, Number(validityDays) || 7));
            const validUntil = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
            // Create the replacement offer BEFORE superseding prior ISSUED offers so validation errors preserve the active offer
            const finalOffer = await FinalOffer_js_1.FinalOfferModel.create({
                requestId: request._id,
                inspectionId: request.inspectionId,
                offerVersion,
                originalEstimatedAmount: request.indicativeEstimate.estimatedAmount,
                finalOfferedAmount: offerAmount,
                valuationExplanation,
                internalNotes,
                issuedByAdminId: req.admin?.id,
                issuedByAdminName: req.admin?.fullName,
                status: types_js_1.FinalOfferStatus.ISSUED,
                validUntil,
            });
            await FinalOffer_js_1.FinalOfferModel.updateMany({ requestId: request._id, _id: { $ne: finalOffer._id }, status: types_js_1.FinalOfferStatus.ISSUED }, { status: types_js_1.FinalOfferStatus.SUPERSEDED });
            request.activeOfferId = finalOffer._id;
            request.status = types_js_1.RequestStatus.AWAITING_CUSTOMER_DECISION;
            request.timeline.push({
                status: types_js_1.RequestStatus.AWAITING_CUSTOMER_DECISION,
                timestamp: new Date(),
                note: `Final offer (v${offerVersion}) of ₹${finalOfferedAmount} generated and sent to customer. Valid until ${validUntil.toLocaleDateString()}.`,
                updatedBy: req.admin?.fullName || 'Admin',
            });
            await request.save();
            // Notify customer (in-app when logged-in user exists)
            if (request.userId) {
                await NotificationService_js_1.NotificationService.notify({
                    recipientType: 'USER',
                    recipientId: request.userId.toString(),
                    destination: request.customerDetails.phone,
                    channel: 'IN_APP',
                    title: `Final Offer Ready: ${request.deviceDetails.modelName}`,
                    body: `Your device inspection is complete! Final offer: ₹${finalOfferedAmount}. Review and make your decision in the app.`,
                    metadata: { requestId: request._id, offerId: finalOffer._id, amount: finalOfferedAmount },
                });
            }
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id,
                actorEmail: req.admin?.email,
                action: 'GENERATE_FINAL_OFFER',
                resourceType: 'FinalOffer',
                resourceId: finalOffer._id.toString(),
                diff: { offerVersion, finalOfferedAmount, originalEstimatedAmount: request.indicativeEstimate.estimatedAmount },
            });
            res.status(201).json({ success: true, message: 'Final offer generated and customer notified.', data: finalOffer });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminRecordPayment(req, res, next) {
        try {
            const { id } = req.params;
            const { amount, paymentMethod, paymentReference, paymentProofUrl, notes } = req.body || {};
            if (paymentProofUrl && (typeof paymentProofUrl !== 'string' || !/^\/api\/v1\/evidence\/payments\/[a-f0-9-]{36}\.(jpg|png|avif|gif|webp)$/.test(paymentProofUrl))) {
                return next(new types_js_1.AppError('Upload a private payment proof before recording payment.', 400));
            }
            const request = await BuybackRequest_js_1.BuybackRequestModel.findById(id);
            if (!request)
                return next(new types_js_1.AppError('Request not found', 404));
            if (request.isReviewerDemo) {
                return next(new types_js_1.AppError('Cannot record real payouts on a Google Play reviewer demo booking.', 400));
            }
            const doorstepAgreed = request.status === types_js_1.RequestStatus.COLLECTED && request.doorstepCheck?.outcome === 'AGREED';
            if (request.status !== types_js_1.RequestStatus.OFFER_ACCEPTED &&
                request.status !== types_js_1.RequestStatus.PAYMENT_PROCESSING &&
                !doorstepAgreed) {
                return next(new types_js_1.AppError(`Cannot record payment for request in status: ${request.status}`, 400));
            }
            const payAmount = Number(amount);
            if (!Number.isFinite(payAmount) || payAmount <= 0) {
                return next(new types_js_1.AppError('Payment amount must be a positive number.', 400));
            }
            if (!Object.values(types_js_1.PaymentMethod).includes(paymentMethod)) {
                return next(new types_js_1.AppError('Please choose a valid payment method.', 400));
            }
            if (typeof paymentReference !== 'string' || !paymentReference.trim()) {
                return next(new types_js_1.AppError('Payment reference is required.', 400));
            }
            if (request.activeOfferId) {
                const offer = await FinalOffer_js_1.FinalOfferModel.findById(request.activeOfferId).select('finalOfferedAmount').lean();
                if (offer && Math.round(payAmount) !== Math.round(Number(offer.finalOfferedAmount))) {
                    return next(new types_js_1.AppError(`Payment amount (₹${payAmount}) does not match the accepted final offer (₹${offer.finalOfferedAmount}).`, 400));
                }
            }
            // Atomically claim the request before creating PaymentModel to block duplicate concurrent payouts
            const claimedRequest = await BuybackRequest_js_1.BuybackRequestModel.findOneAndUpdate({
                _id: request._id,
                $or: [
                    { status: { $in: [types_js_1.RequestStatus.OFFER_ACCEPTED, types_js_1.RequestStatus.PAYMENT_PROCESSING] } },
                    { status: types_js_1.RequestStatus.COLLECTED, 'doorstepCheck.outcome': 'AGREED' },
                ],
                $and: [{ $or: [{ paymentId: { $exists: false } }, { paymentId: null }] }],
            }, { $set: { status: types_js_1.RequestStatus.PAYMENT_PROCESSING } }, { new: true });
            if (!claimedRequest) {
                return next(new types_js_1.AppError('Payment has already been recorded or is currently in progress.', 409));
            }
            let payment;
            try {
                payment = await Payment_js_1.PaymentModel.create({
                    requestId: claimedRequest._id,
                    ...(claimedRequest.activeOfferId ? { offerId: claimedRequest.activeOfferId } : {}),
                    amount: payAmount,
                    paymentMethod,
                    paymentReference: paymentReference.trim(),
                    paymentProofUrl,
                    status: types_js_1.PaymentStatus.COMPLETED,
                    recordedByAdminId: req.admin?.id,
                    recordedByAdminName: req.admin?.fullName,
                    notes,
                    paidAt: new Date(),
                });
            }
            catch (createErr) {
                await BuybackRequest_js_1.BuybackRequestModel.updateOne({ _id: claimedRequest._id, status: types_js_1.RequestStatus.PAYMENT_PROCESSING }, { $set: { status: request.status } }).catch(() => { });
                throw createErr;
            }
            claimedRequest.paymentId = payment._id;
            claimedRequest.status = types_js_1.RequestStatus.PAYMENT_COMPLETED;
            claimedRequest.timeline.push({
                status: types_js_1.RequestStatus.PAYMENT_COMPLETED,
                timestamp: new Date(),
                note: `Payment of ₹${payAmount} recorded via ${paymentMethod} (Ref: ${paymentReference.trim()}). Transaction completed.`,
                updatedBy: req.admin?.fullName || 'Finance',
            });
            await claimedRequest.save();
            // Notify customer (in-app when logged-in user exists + payout invoice email) and archive invoice to team
            if (claimedRequest.userId) {
                await NotificationService_js_1.NotificationService.notify({
                    recipientType: 'USER',
                    recipientId: claimedRequest.userId.toString(),
                    destination: claimedRequest.customerDetails.phone,
                    channel: 'IN_APP',
                    title: `Payment Received: ₹${payAmount}`,
                    body: `Payment of ₹${payAmount} has been successfully dispatched for ${claimedRequest.deviceDetails.modelName}. Ref: ${paymentReference.trim()}.`,
                    metadata: { requestId: claimedRequest._id, paymentReference: paymentReference.trim(), amount: payAmount },
                });
            }
            const paidObj = payment.toObject();
            const paidReqObj = claimedRequest.toObject();
            if (paidReqObj.requestNumber && /^REV-/i.test(paidReqObj.requestNumber)) {
                paidReqObj.requestNumber = paidReqObj.requestNumber.replace(/^REV-/i, 'GENIE-');
            }
            let paidCustomerEmail = paidReqObj.customerDetails?.email;
            if (!paidCustomerEmail && paidReqObj.userId) {
                const owner = await User_js_1.UserModel.findById(paidReqObj.userId).select('email').lean();
                paidCustomerEmail = owner?.email;
            }
            const enrichedPaidReq = paidCustomerEmail && !paidReqObj.customerDetails?.email
                ? { ...paidReqObj, customerDetails: { ...(paidReqObj.customerDetails || {}), email: paidCustomerEmail } }
                : paidReqObj;
            const latestPaidCheck = await DoorstepCheck_js_1.DoorstepCheckModel.findOne({
                requestId: claimedRequest._id,
                outcome: 'AGREED',
            })
                .sort({ createdAt: -1 })
                .lean();
            const payoutPdf = await (0, adminAlerts_js_1.buildBuybackInvoicePdfAttachment)(enrichedPaidReq, latestPaidCheck, paidObj).catch((err) => {
                console.error('[BuybackRequestController] Failed generating payout invoice PDF:', err);
                return null;
            });
            void NotificationService_js_1.NotificationService.emailAdmins((0, adminAlerts_js_1.payoutCompletedAdminAlert)(paidObj, enrichedPaidReq));
            if (paidCustomerEmail) {
                const payoutMail = (0, adminAlerts_js_1.customerPayoutInvoiceEmail)(paidObj, enrichedPaidReq);
                void NotificationService_js_1.NotificationService.emailCustomer(paidCustomerEmail, payoutPdf ? { ...payoutMail, attachments: [payoutPdf] } : payoutMail);
            }
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id,
                actorEmail: req.admin?.email,
                action: 'RECORD_PAYMENT',
                resourceType: 'Payment',
                resourceId: payment._id.toString(),
                diff: { amount: payAmount, paymentMethod, paymentReference: paymentReference.trim() },
            });
            res.status(201).json({ success: true, message: 'Payment recorded and order completed.', data: payment });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminInitiateReturn(req, res, next) {
        try {
            const { id } = req.params;
            const { assignedStaffId, assignedStaffName, scheduledReturnDate, trackingReference, reason, notes } = req.body;
            const request = await BuybackRequest_js_1.BuybackRequestModel.findById(id);
            if (!request)
                return next(new types_js_1.AppError('Request not found', 404));
            if (TERMINAL_REQUEST_STATUSES.has(request.status) || request.status === types_js_1.RequestStatus.PAYMENT_PROCESSING || request.status === types_js_1.RequestStatus.OFFER_ACCEPTED) {
                return next(new types_js_1.AppError(`Cannot initiate return for request in status: ${request.status}`, 400));
            }
            const deviceReturn = await DeviceReturn_js_1.DeviceReturnModel.create({
                requestId: request._id,
                assignedStaffId,
                assignedStaffName,
                scheduledReturnDate: scheduledReturnDate ? new Date(scheduledReturnDate) : undefined,
                trackingReference,
                status: types_js_1.ReturnStatus.INITIATED,
                reason: reason || 'Customer rejected final offer',
                notes,
            });
            request.returnId = deviceReturn._id;
            request.status = types_js_1.RequestStatus.RETURN_INITIATED;
            request.timeline.push({
                status: types_js_1.RequestStatus.RETURN_INITIATED,
                timestamp: new Date(),
                note: `Return initiated for rejected device. Return staff: ${assignedStaffName || 'Internal logistics'}.`,
                updatedBy: req.admin?.fullName || 'Admin',
            });
            await request.save();
            await (0, audit_middleware_js_1.logAuditEvent)({
                req,
                actorType: 'ADMIN',
                actorId: req.admin?.id,
                actorEmail: req.admin?.email,
                action: 'INITIATE_RETURN',
                resourceType: 'DeviceReturn',
                resourceId: deviceReturn._id.toString(),
                diff: { assignedStaffName, trackingReference },
            });
            res.status(201).json({ success: true, message: 'Return initiated successfully.', data: deviceReturn });
        }
        catch (err) {
            next(err);
        }
    }
    static async adminCompleteReturn(req, res, next) {
        try {
            const { id } = req.params;
            const request = await BuybackRequest_js_1.BuybackRequestModel.findById(id);
            if (!request || !request.returnId)
                return next(new types_js_1.AppError('Return record not found', 404));
            if (request.status !== types_js_1.RequestStatus.RETURN_INITIATED) {
                return next(new types_js_1.AppError(`Cannot complete return for request in status: ${request.status}`, 400));
            }
            await DeviceReturn_js_1.DeviceReturnModel.findByIdAndUpdate(request.returnId, {
                status: types_js_1.ReturnStatus.RETURNED,
                returnedAt: new Date(),
            });
            request.status = types_js_1.RequestStatus.RETURNED;
            request.timeline.push({
                status: types_js_1.RequestStatus.RETURNED,
                timestamp: new Date(),
                note: 'Device safely returned and handed back to customer.',
                updatedBy: req.admin?.fullName || 'Logistics',
            });
            await request.save();
            res.status(200).json({ success: true, message: 'Device marked as returned.', data: request });
        }
        catch (err) {
            next(err);
        }
    }
}
exports.BuybackRequestController = BuybackRequestController;
//# sourceMappingURL=BuybackRequestController.js.map