"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DashboardController = void 0;
const mongoose_1 = __importDefault(require("mongoose"));
const BuybackRequest_js_1 = require("../../infrastructure/database/models/BuybackRequest.js");
const AuditLog_js_1 = require("../../infrastructure/database/models/AuditLog.js");
const CustomerEnquiry_js_1 = require("../../infrastructure/database/models/CustomerEnquiry.js");
const User_js_1 = require("../../infrastructure/database/models/User.js");
const Payment_js_1 = require("../../infrastructure/database/models/Payment.js");
const Invoice_js_1 = require("../../infrastructure/database/models/Invoice.js");
const dashboardAnalytics_js_1 = require("../../application/dashboardAnalytics.js");
const regex_js_1 = require("../../shared/regex.js");
const types_js_1 = require("../../shared/types.js");
function resolveAuthMethod(u) {
    const explicit = String(u.lastLoginMethod || '').toUpperCase();
    if (explicit === 'GOOGLE' || explicit === 'EMAIL_OTP' || explicit === 'WHATSAPP_OTP' || explicit === 'PASSWORD') {
        return explicit;
    }
    const provider = String(u.authProvider || '').toLowerCase();
    if (provider === 'google' || u.googleId)
        return 'GOOGLE';
    if (provider === 'email_otp')
        return 'EMAIL_OTP';
    if (provider === 'whatsapp_otp')
        return 'WHATSAPP_OTP';
    if (u.passwordHash)
        return 'PASSWORD';
    if (u.email)
        return 'EMAIL_OTP';
    return 'WHATSAPP_OTP';
}
function summarizeUserAgent(ua) {
    const s = (ua || '').toLowerCase();
    if (!s)
        return 'Unknown device';
    if (s.includes('dart') || s.includes('flutter'))
        return 'Mobile App';
    const os = s.includes('android')
        ? 'Android'
        : s.includes('iphone') || s.includes('ipad') || s.includes('ios')
            ? 'iOS'
            : s.includes('windows')
                ? 'Windows'
                : s.includes('mac')
                    ? 'Mac'
                    : 'Web';
    const browser = s.includes('edg/')
        ? 'Edge'
        : s.includes('chrome/')
            ? 'Chrome'
            : s.includes('safari/')
                ? 'Safari'
                : s.includes('firefox/')
                    ? 'Firefox'
                    : '';
    return browser ? `${browser} · ${os}` : os;
}
const GUEST_BOOKING_FILTER = { $or: [{ userId: { $exists: false } }, { userId: null }] };
function serializeCustomerUser(u, bookingsCount) {
    const authMethod = resolveAuthMethod(u);
    const sessions = Array.isArray(u.sessions) ? u.sessions : [];
    const activeSessionsCount = sessions.length;
    const latestSessionMs = sessions.reduce((max, s) => {
        const ts = new Date(s.lastUsedAt || s.createdAt || 0).getTime();
        return Number.isFinite(ts) && ts > max ? ts : max;
    }, 0);
    const explicitLastMs = u.lastLoginAt ? new Date(u.lastLoginAt).getTime() : 0;
    const fallbackMs = new Date(u.updatedAt || u.createdAt || 0).getTime();
    const lastLoginMs = Math.max(explicitLastMs || 0, latestSessionMs || 0) || fallbackMs;
    const deviceLabels = [...new Set(sessions.map((s) => summarizeUserAgent(s.userAgent)).filter(Boolean))];
    return {
        _id: String(u._id),
        fullName: u.fullName || u.email?.split('@')[0] || 'Customer',
        email: u.email || null,
        phone: u.phone || null,
        authMethod,
        authProvider: u.authProvider || 'local',
        hasGoogleLinked: Boolean(u.googleId),
        lastLoginAt: lastLoginMs ? new Date(lastLoginMs).toISOString() : null,
        lastLoginMs,
        loginCount: Number(u.loginCount) || (activeSessionsCount > 0 ? activeSessionsCount : 1),
        activeSessionsCount,
        devices: deviceLabels,
        bookingsCount,
        status: u.status,
        isVerified: Boolean(u.isVerified),
        referralCode: u.referralCode || null,
        createdAt: u.createdAt,
    };
}
function serializeBookingSummary(b) {
    return {
        _id: String(b._id),
        requestNumber: b.requestNumber,
        status: b.status,
        isGuest: !b.userId,
        customerDetails: {
            fullName: b.customerDetails?.fullName || null,
            phone: b.customerDetails?.phone || null,
            alternatePhone: b.customerDetails?.alternatePhone || null,
            email: b.customerDetails?.email || null,
        },
        deviceDetails: {
            brandName: b.deviceDetails?.brandName || null,
            modelName: b.deviceDetails?.modelName || null,
            storageCapacity: b.deviceDetails?.storageCapacity || null,
            imeiOrSerial: b.deviceDetails?.imeiOrSerial || null,
        },
        estimatedAmount: Number(b.indicativeEstimate?.estimatedAmount) || 0,
        pickupAddress: b.pickupAddress
            ? {
                street: b.pickupAddress.street || '',
                area: b.pickupAddress.area || '',
                city: b.pickupAddress.city || '',
                state: b.pickupAddress.state || '',
                pincode: b.pickupAddress.pincode || '',
                landmark: b.pickupAddress.landmark || '',
                preferredSlot: b.pickupAddress.preferredSlot || '',
            }
            : null,
        scheduledPickupDate: b.scheduledPickupDate || null,
        preferredTimeWindow: b.preferredTimeWindow || null,
        payoutMethod: b.payoutDetails?.method || null,
        assignedCollector: b.assignedCollector?.staffName
            ? {
                staffId: b.assignedCollector.staffId ? String(b.assignedCollector.staffId) : null,
                staffName: b.assignedCollector.staffName,
                scheduledDate: b.assignedCollector.scheduledDate || null,
                timeSlot: b.assignedCollector.timeSlot || null,
            }
            : null,
        doorstepCheck: b.doorstepCheck
            ? {
                checkId: String(b.doorstepCheck.checkId),
                partnerName: b.doorstepCheck.partnerName,
                quotedAmount: b.doorstepCheck.quotedAmount,
                finalAmount: b.doorstepCheck.finalAmount,
                difference: b.doorstepCheck.difference,
                outcome: b.doorstepCheck.outcome,
                checkedAt: b.doorstepCheck.checkedAt,
            }
            : null,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
    };
}
class DashboardController {
    /** Bounded, read-only summaries. Returns both views so switching charts needs no request. */
    static async getAnalytics(req, res, next) {
        try {
            const now = new Date();
            const { from } = (0, dashboardAnalytics_js_1.analyticsPeriods)(now);
            const dateRange = { $gte: from, $lte: now };
            const groupDay = (field) => ({ $dateToString: { format: '%Y-%m-%d', date: `$${field}`, timezone: dashboardAnalytics_js_1.ANALYTICS_TIMEZONE } });
            const [requests, invoices, payments] = await Promise.all([
                BuybackRequest_js_1.BuybackRequestModel.aggregate([
                    { $match: { createdAt: dateRange } },
                    { $group: { _id: groupDay('createdAt'), count: { $sum: 1 } } },
                ]),
                Invoice_js_1.InvoiceModel.aggregate([
                    { $match: { orderDate: dateRange } },
                    { $group: {
                            _id: groupDay('orderDate'), count: { $sum: 1 },
                            // Invoices track ordered value, not confirmed receipts. Never infer cash received.
                            amount: { $sum: { $cond: [
                                        { $in: [{ $toUpper: '$status' }, ['CANCELLED', 'CANCELED', 'REFUNDED', 'FAILED']] },
                                        0, '$totalAmount',
                                    ] } },
                        } },
                ]),
                Payment_js_1.PaymentModel.aggregate([
                    { $match: { status: types_js_1.PaymentStatus.COMPLETED, paidAt: dateRange } },
                    { $group: { _id: groupDay('paidAt'), count: { $sum: 1 }, amount: { $sum: '$amount' } } },
                ]),
            ]);
            res.status(200).json({ success: true, data: (0, dashboardAnalytics_js_1.buildDashboardAnalytics)(now, requests, invoices, payments) });
        }
        catch (err) {
            next(err);
        }
    }
    static async getOperationalStats(req, res, next) {
        try {
            const [totalRequests, newRequests, underReview, collectionPending, devicesCollected, inspectionsPending, awaitingCustomerDecision, acceptedOffers, rejectedOffers, paymentsPending, completedTransactions, returnsPending, openEnquiries, recentRequests,] = await Promise.all([
                BuybackRequest_js_1.BuybackRequestModel.countDocuments(),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments({ status: types_js_1.RequestStatus.SUBMITTED }),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments({ status: types_js_1.RequestStatus.UNDER_REVIEW }),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments({
                    status: { $in: [types_js_1.RequestStatus.COLLECTION_SCHEDULED, types_js_1.RequestStatus.ASSIGNED_FOR_COLLECTION, types_js_1.RequestStatus.RECEIVED_BY_PARTNER] },
                }),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments({
                    status: { $in: [types_js_1.RequestStatus.COLLECTED, types_js_1.RequestStatus.RECEIVED_AT_INSPECTION_CENTRE] },
                }),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments({ status: types_js_1.RequestStatus.UNDER_INSPECTION }),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments({ status: types_js_1.RequestStatus.AWAITING_CUSTOMER_DECISION }),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments({ status: types_js_1.RequestStatus.OFFER_ACCEPTED }),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments({ status: types_js_1.RequestStatus.OFFER_REJECTED }),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments({ status: types_js_1.RequestStatus.PAYMENT_PROCESSING }),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments({ status: types_js_1.RequestStatus.PAYMENT_COMPLETED }),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments({ status: types_js_1.RequestStatus.RETURN_INITIATED }),
                CustomerEnquiry_js_1.CustomerEnquiryModel.countDocuments({ status: types_js_1.EnquiryStatus.OPEN }),
                BuybackRequest_js_1.BuybackRequestModel.find().sort({ createdAt: -1 }).limit(10),
            ]);
            res.status(200).json({
                success: true,
                data: {
                    metrics: {
                        totalRequests,
                        newRequests,
                        underReview,
                        collectionPending,
                        devicesCollected,
                        inspectionsPending,
                        awaitingCustomerDecision,
                        acceptedOffers,
                        rejectedOffers,
                        paymentsPending,
                        completedTransactions,
                        returnsPending,
                        openEnquiries,
                    },
                    recentRequests,
                },
            });
        }
        catch (err) {
            next(err);
        }
    }
    static async getAuditLogs(req, res, next) {
        try {
            const { resourceType, limit = '50' } = req.query;
            const filter = {};
            if (resourceType)
                filter.resourceType = resourceType;
            const logs = await AuditLog_js_1.AuditLogModel.find(filter)
                .sort({ createdAt: -1 })
                .limit(parseInt(limit, 10));
            res.status(200).json({ success: true, data: logs });
        }
        catch (err) {
            next(err);
        }
    }
    /**
     * GET /dashboard/customers: returns customer login analytics & user directory across all auth methods
     * (Google OAuth, Email OTP, WhatsApp OTP, Password) including active sessions without exposing secrets.
     */
    static async getCustomerLogins(req, res, next) {
        try {
            const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
            const methodFilter = typeof req.query.method === 'string' ? req.query.method.trim().toUpperCase() : 'ALL';
            const activeOnly = req.query.activeOnly === 'true';
            const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
            const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
            const [allUsers, requestCounts, guestBookingsCount] = await Promise.all([
                User_js_1.UserModel.find({})
                    .select('fullName email phone authProvider googleId lastLoginAt lastLoginMethod loginCount status isVerified referralCode createdAt updatedAt +sessions +passwordHash')
                    .lean(),
                BuybackRequest_js_1.BuybackRequestModel.aggregate([
                    { $match: { userId: { $ne: null } } },
                    { $group: { _id: '$userId', count: { $sum: 1 } } },
                ]),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments(GUEST_BOOKING_FILTER),
            ]);
            const bookingsByUser = new Map(requestCounts.map((r) => [String(r._id), Number(r.count) || 0]));
            const now = Date.now();
            const dayAgoMs = now - 24 * 60 * 60 * 1000;
            const byMethod = {
                GOOGLE: 0,
                EMAIL_OTP: 0,
                WHATSAPP_OTP: 0,
                PASSWORD: 0,
            };
            let currentlySignedIn = 0;
            let activeSessionsTotal = 0;
            let loggedInLast24h = 0;
            const normalized = allUsers.map((u) => {
                const serialized = serializeCustomerUser(u, bookingsByUser.get(String(u._id)) || 0);
                byMethod[serialized.authMethod]++;
                if (serialized.activeSessionsCount > 0) {
                    currentlySignedIn++;
                    activeSessionsTotal += serialized.activeSessionsCount;
                }
                if (serialized.lastLoginMs >= dayAgoMs)
                    loggedInLast24h++;
                const { lastLoginMs: _omit, ...rest } = serialized;
                return rest;
            });
            normalized.sort((a, b) => {
                const ta = a.lastLoginAt ? new Date(a.lastLoginAt).getTime() : 0;
                const tb = b.lastLoginAt ? new Date(b.lastLoginAt).getTime() : 0;
                return tb - ta;
            });
            const searchRegex = search ? new RegExp((0, regex_js_1.escapeRegex)(search), 'i') : null;
            const filtered = normalized.filter((u) => {
                if (methodFilter !== 'ALL' && u.authMethod !== methodFilter)
                    return false;
                if (activeOnly && u.activeSessionsCount === 0)
                    return false;
                if (searchRegex) {
                    const hay = `${u.fullName} ${u.email || ''} ${u.phone || ''} ${u.referralCode || ''}`;
                    if (!searchRegex.test(hay))
                        return false;
                }
                return true;
            });
            const totalFiltered = filtered.length;
            const items = filtered.slice((page - 1) * limit, page * limit);
            res.status(200).json({
                success: true,
                data: items,
                summary: {
                    totalUsers: normalized.length,
                    currentlySignedIn,
                    activeSessionsTotal,
                    loggedInLast24h,
                    guestBookingsCount,
                    byMethod,
                },
                meta: {
                    page,
                    limit,
                    total: totalFiltered,
                    totalPages: Math.max(1, Math.ceil(totalFiltered / limit)),
                },
            });
        }
        catch (err) {
            next(err);
        }
    }
    /**
     * GET /dashboard/customers/:id: returns complete customer profile, active device sessions (no token hashes),
     * and all bookings placed by this customer.
     */
    static async getCustomerDetail(req, res, next) {
        try {
            const customerId = String(req.params.id || '');
            if (!mongoose_1.default.Types.ObjectId.isValid(customerId)) {
                return next(new types_js_1.AppError('Customer not found', 404));
            }
            const [userDoc, bookings] = await Promise.all([
                User_js_1.UserModel.findById(customerId)
                    .select('fullName email phone authProvider googleId lastLoginAt lastLoginMethod loginCount status isVerified referralCode createdAt updatedAt +sessions +passwordHash')
                    .lean(),
                BuybackRequest_js_1.BuybackRequestModel.find({ userId: customerId }).sort({ createdAt: -1 }).lean(),
            ]);
            if (!userDoc) {
                return next(new types_js_1.AppError('Customer not found', 404));
            }
            const { lastLoginMs: _omit, ...customerSummary } = serializeCustomerUser(userDoc, bookings.length);
            const rawSessions = Array.isArray(userDoc.sessions) ? userDoc.sessions : [];
            const sessions = rawSessions
                .map((s) => ({
                device: summarizeUserAgent(s.userAgent),
                userAgent: s.userAgent || null,
                createdAt: s.createdAt || null,
                lastUsedAt: s.lastUsedAt || null,
            }))
                .sort((a, b) => {
                const ta = a.lastUsedAt ? new Date(a.lastUsedAt).getTime() : 0;
                const tb = b.lastUsedAt ? new Date(b.lastUsedAt).getTime() : 0;
                return tb - ta;
            });
            res.status(200).json({
                success: true,
                data: {
                    customer: {
                        ...customerSummary,
                        sessions,
                    },
                    bookings: bookings.map(serializeBookingSummary),
                },
            });
        }
        catch (err) {
            next(err);
        }
    }
    /**
     * GET /dashboard/guest-bookings: returns doorstep bookings created without login (no userId linked),
     * separately from registered/logged-in customer accounts.
     */
    static async getGuestBookings(req, res, next) {
        try {
            const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
            const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
            const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
            const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
            const andConditions = [GUEST_BOOKING_FILTER];
            if (status) {
                andConditions.push({ status });
            }
            if (search) {
                const regex = new RegExp((0, regex_js_1.escapeRegex)(search), 'i');
                andConditions.push({
                    $or: [
                        { requestNumber: regex },
                        { 'customerDetails.fullName': regex },
                        { 'customerDetails.phone': regex },
                        { 'customerDetails.alternatePhone': regex },
                        { 'customerDetails.email': regex },
                        { 'deviceDetails.brandName': regex },
                        { 'deviceDetails.modelName': regex },
                        { 'pickupAddress.city': regex },
                        { 'pickupAddress.area': regex },
                        { 'pickupAddress.pincode': regex },
                    ],
                });
            }
            const queryFilter = andConditions.length === 1 ? andConditions[0] : { $and: andConditions };
            const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
            const [items, totalFiltered, allGuestMeta, last24hGuestBookings] = await Promise.all([
                BuybackRequest_js_1.BuybackRequestModel.find(queryFilter)
                    .sort({ createdAt: -1 })
                    .skip((page - 1) * limit)
                    .limit(limit)
                    .lean(),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments(queryFilter),
                BuybackRequest_js_1.BuybackRequestModel.find(GUEST_BOOKING_FILTER).select('customerDetails.email customerDetails.phone').lean(),
                BuybackRequest_js_1.BuybackRequestModel.countDocuments({
                    $and: [GUEST_BOOKING_FILTER, { createdAt: { $gte: dayAgo } }],
                }),
            ]);
            const uniqueContacts = new Set();
            for (const g of allGuestMeta) {
                const key = (g.customerDetails?.email || g.customerDetails?.phone || '').trim().toLowerCase();
                if (key)
                    uniqueContacts.add(key);
            }
            res.status(200).json({
                success: true,
                data: items.map(serializeBookingSummary),
                summary: {
                    totalGuestBookings: allGuestMeta.length,
                    uniqueGuestContacts: uniqueContacts.size,
                    last24hGuestBookings,
                },
                meta: {
                    page,
                    limit,
                    total: totalFiltered,
                    totalPages: Math.max(1, Math.ceil(totalFiltered / limit)),
                },
            });
        }
        catch (err) {
            next(err);
        }
    }
}
exports.DashboardController = DashboardController;
//# sourceMappingURL=DashboardController.js.map