"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isPlayReviewerEmail = isPlayReviewerEmail;
exports.verifyPlayReviewerCode = verifyPlayReviewerCode;
exports.ensureReviewerDemoData = ensureReviewerDemoData;
const crypto_1 = __importDefault(require("crypto"));
const mongoose_1 = __importDefault(require("mongoose"));
const index_js_1 = require("../../config/index.js");
const EmailOtpLimit_js_1 = require("../database/models/EmailOtpLimit.js");
const BuybackRequest_js_1 = require("../database/models/BuybackRequest.js");
const tokenService_js_1 = require("./tokenService.js");
const types_js_1 = require("../../shared/types.js");
const REVIEWER_MAX_FAILED_ATTEMPTS = 5;
const REVIEWER_LOCK_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
function isPlayReviewerEmail(email) {
    if (!index_js_1.config.playReviewer.enabled || !email)
        return false;
    return email.toLowerCase().trim() === index_js_1.config.playReviewer.email;
}
function reviewerLimitKey(email) {
    return `reviewer:${email.toLowerCase().trim()}`;
}
/**
 * Verifies the 6-digit reviewer access code using constant-time SHA-256 comparison
 * with strict brute-force rate limiting and temporary 15-minute lockouts.
 */
async function verifyPlayReviewerCode(email, inputCode) {
    if (!isPlayReviewerEmail(email)) {
        return { ok: false, remainingAttempts: 0 };
    }
    const key = reviewerLimitKey(email);
    const now = new Date();
    const limitDoc = await EmailOtpLimit_js_1.EmailOtpLimitModel.findOne({ email: key });
    if (limitDoc?.lockedUntil && limitDoc.lockedUntil > now) {
        const retryAfterSeconds = Math.ceil((limitDoc.lockedUntil.getTime() - now.getTime()) / 1000);
        return { ok: false, locked: true, retryAfterSeconds };
    }
    const inputHash = Buffer.from(tokenService_js_1.TokenService.hashOtp(inputCode.trim()), 'hex');
    const expectedHash = Buffer.from(tokenService_js_1.TokenService.hashOtp(index_js_1.config.playReviewer.code), 'hex');
    const match = inputHash.length === expectedHash.length && crypto_1.default.timingSafeEqual(inputHash, expectedHash);
    if (match) {
        if (limitDoc) {
            await EmailOtpLimit_js_1.EmailOtpLimitModel.deleteOne({ _id: limitDoc._id });
        }
        return { ok: true };
    }
    const withinWindow = limitDoc && now.getTime() - limitDoc.windowStartedAt.getTime() < REVIEWER_LOCK_WINDOW_MS;
    const windowStartedAt = withinWindow ? limitDoc.windowStartedAt : now;
    const nextCount = withinWindow ? limitDoc.requestCount + 1 : 1;
    const shouldLock = nextCount >= REVIEWER_MAX_FAILED_ATTEMPTS;
    const lockedUntil = shouldLock ? new Date(now.getTime() + REVIEWER_LOCK_WINDOW_MS) : null;
    const expiresAt = new Date((shouldLock ? now.getTime() : windowStartedAt.getTime()) + REVIEWER_LOCK_WINDOW_MS);
    await EmailOtpLimit_js_1.EmailOtpLimitModel.findOneAndUpdate({ email: key }, {
        $set: {
            requestCount: nextCount,
            windowStartedAt,
            lockedUntil,
            expiresAt,
        },
    }, { upsert: true });
    if (shouldLock) {
        return {
            ok: false,
            locked: true,
            retryAfterSeconds: Math.ceil(REVIEWER_LOCK_WINDOW_MS / 1000),
        };
    }
    return {
        ok: false,
        remainingAttempts: Math.max(0, REVIEWER_MAX_FAILED_ATTEMPTS - nextCount),
    };
}
/**
 * Ensures the dedicated Google Play reviewer account has clean dummy profile data
 * and isolated sample bookings (re-created automatically if the reviewer tested account deletion).
 */
async function ensureReviewerDemoData(user) {
    let changed = false;
    if (!user.fullName || user.fullName === user.email?.split('@')[0]) {
        user.fullName = 'Google Play Reviewer';
        changed = true;
    }
    if (!user.address?.city) {
        user.address = {
            street: '12 Sample Street, Anna Nagar',
            city: 'Chennai',
            state: 'Tamil Nadu',
            pincode: '600040',
            landmark: 'Near Tower Park (Demo)',
        };
        changed = true;
    }
    if (changed) {
        await user.save();
    }
    const existingCount = await BuybackRequest_js_1.BuybackRequestModel.countDocuments({
        userId: user._id,
        isReviewerDemo: true,
        status: { $ne: types_js_1.RequestStatus.CANCELLED },
    });
    if (existingCount > 0)
        return;
    const year = new Date().getFullYear();
    const suffix = crypto_1.default.randomInt(1000, 9999);
    const dummyBrandId = new mongoose_1.default.Types.ObjectId();
    const dummyModel1Id = new mongoose_1.default.Types.ObjectId();
    const dummyModel2Id = new mongoose_1.default.Types.ObjectId();
    await BuybackRequest_js_1.BuybackRequestModel.create([
        {
            requestNumber: `GENIE-DEMO-${year}-${suffix}`,
            userId: user._id,
            isReviewerDemo: true,
            customerDetails: {
                fullName: 'Google Play Reviewer',
                phone: '9000000000',
                email: user.email || index_js_1.config.playReviewer.email,
            },
            deviceDetails: {
                brandId: dummyBrandId,
                brandName: 'Apple',
                modelId: dummyModel1Id,
                modelName: 'iPhone 14',
                storageCapacity: '128 GB',
            },
            declaredCondition: {
                displayCondition: 'Flawless',
                bodyCondition: 'Good',
                batteryHealth: 'Good (85%+)',
                functionalFaults: {
                    frontCameraFaulty: false,
                    backCameraFaulty: false,
                    faceIdOrFingerprintFaulty: false,
                    speakerOrMicFaulty: false,
                    chargingPortFaulty: false,
                    wirelessOrBluetoothFaulty: false,
                },
                hasOriginalBox: true,
                hasOriginalCharger: true,
            },
            indicativeEstimate: {
                basePrice: 36500,
                storageAdjustment: 0,
                totalDeductions: 1500,
                totalBonuses: 1000,
                estimatedAmount: 36000,
                pricingRuleVersion: 1,
                breakdown: [
                    { component: 'Base Price', description: 'Sample demo valuation', adjustment: 36500 },
                    { component: 'Condition', description: 'Light normal wear', adjustment: -1500 },
                    { component: 'Accessories', description: 'Original box & charger', adjustment: 1000 },
                ],
            },
            photoUrls: [],
            pickupAddress: {
                street: '12 Sample Street, Anna Nagar',
                city: 'Chennai',
                state: 'Tamil Nadu',
                pincode: '600040',
                landmark: 'Demo Address',
                preferredSlot: '10:00 AM - 01:00 PM',
            },
            scheduledPickupDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
            preferredTimeWindow: '10:00 AM - 01:00 PM',
            status: types_js_1.RequestStatus.COLLECTION_SCHEDULED,
            timeline: [
                {
                    status: types_js_1.RequestStatus.SUBMITTED,
                    timestamp: new Date(Date.now() - 3600000),
                    note: 'Sample demo booking created for Play Store review.',
                    updatedBy: 'System',
                },
                {
                    status: types_js_1.RequestStatus.COLLECTION_SCHEDULED,
                    timestamp: new Date(),
                    note: 'Sample pickup slot scheduled (demo only — no physical dispatch).',
                    updatedBy: 'System',
                },
            ],
        },
        {
            requestNumber: `GENIE-DEMO-${year}-${suffix + 1}`,
            userId: user._id,
            isReviewerDemo: true,
            customerDetails: {
                fullName: 'Google Play Reviewer',
                phone: '9000000000',
                email: user.email || index_js_1.config.playReviewer.email,
            },
            deviceDetails: {
                brandId: dummyBrandId,
                brandName: 'Samsung',
                modelId: dummyModel2Id,
                modelName: 'Galaxy S23',
                storageCapacity: '256 GB',
            },
            declaredCondition: {
                displayCondition: 'Flawless',
                bodyCondition: 'Flawless',
                batteryHealth: 'Excellent',
                functionalFaults: {
                    frontCameraFaulty: false,
                    backCameraFaulty: false,
                    faceIdOrFingerprintFaulty: false,
                    speakerOrMicFaulty: false,
                    chargingPortFaulty: false,
                    wirelessOrBluetoothFaulty: false,
                },
                hasOriginalBox: true,
                hasOriginalCharger: false,
            },
            indicativeEstimate: {
                basePrice: 34000,
                storageAdjustment: 2000,
                totalDeductions: 500,
                totalBonuses: 500,
                estimatedAmount: 36000,
                pricingRuleVersion: 1,
                breakdown: [
                    { component: 'Base Price', description: 'Sample demo valuation', adjustment: 34000 },
                    { component: 'Storage', description: '256 GB variant', adjustment: 2000 },
                    { component: 'Box', description: 'Original box included', adjustment: 500 },
                    { component: 'Charger', description: 'Charger not included', adjustment: -500 },
                ],
            },
            photoUrls: [],
            pickupAddress: {
                street: '12 Sample Street, Anna Nagar',
                city: 'Chennai',
                state: 'Tamil Nadu',
                pincode: '600040',
                landmark: 'Demo Address',
                preferredSlot: '02:00 PM - 05:00 PM',
            },
            scheduledPickupDate: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
            preferredTimeWindow: '02:00 PM - 05:00 PM',
            status: types_js_1.RequestStatus.SUBMITTED,
            timeline: [
                {
                    status: types_js_1.RequestStatus.SUBMITTED,
                    timestamp: new Date(),
                    note: 'Sample demo booking created for Play Store review.',
                    updatedBy: 'System',
                },
            ],
        },
    ]);
}
//# sourceMappingURL=playReviewer.js.map