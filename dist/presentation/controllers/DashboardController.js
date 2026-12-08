"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DashboardController = void 0;
const BuybackRequest_js_1 = require("../../infrastructure/database/models/BuybackRequest.js");
const AuditLog_js_1 = require("../../infrastructure/database/models/AuditLog.js");
const CustomerEnquiry_js_1 = require("../../infrastructure/database/models/CustomerEnquiry.js");
const User_js_1 = require("../../infrastructure/database/models/User.js");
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
class DashboardController {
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
            // Query all customers first to compute accurate totals & method breakdowns, then filter/paginate in memory.
            // (Secrets like passwordHash / session token hashes are stripped below and never serialized.)
            const allUsers = await User_js_1.UserModel.find({})
                .select('fullName email phone authProvider googleId lastLoginAt lastLoginMethod loginCount status isVerified referralCode createdAt updatedAt +sessions +passwordHash')
                .lean();
            const requestCounts = await BuybackRequest_js_1.BuybackRequestModel.aggregate([
                { $match: { userId: { $ne: null } } },
                { $group: { _id: '$userId', count: { $sum: 1 } } },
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
                const authMethod = resolveAuthMethod(u);
                byMethod[authMethod]++;
                const sessions = Array.isArray(u.sessions) ? u.sessions : [];
                const activeSessionsCount = sessions.length;
                if (activeSessionsCount > 0) {
                    currentlySignedIn++;
                    activeSessionsTotal += activeSessionsCount;
                }
                const latestSessionMs = sessions.reduce((max, s) => {
                    const ts = new Date(s.lastUsedAt || s.createdAt || 0).getTime();
                    return Number.isFinite(ts) && ts > max ? ts : max;
                }, 0);
                const explicitLastMs = u.lastLoginAt ? new Date(u.lastLoginAt).getTime() : 0;
                const fallbackMs = new Date(u.updatedAt || u.createdAt || 0).getTime();
                const lastLoginMs = Math.max(explicitLastMs || 0, latestSessionMs || 0) || fallbackMs;
                if (lastLoginMs >= dayAgoMs)
                    loggedInLast24h++;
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
                    loginCount: Number(u.loginCount) || (activeSessionsCount > 0 ? activeSessionsCount : 1),
                    activeSessionsCount,
                    devices: deviceLabels,
                    bookingsCount: bookingsByUser.get(String(u._id)) || 0,
                    status: u.status,
                    isVerified: Boolean(u.isVerified),
                    referralCode: u.referralCode || null,
                    createdAt: u.createdAt,
                };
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
}
exports.DashboardController = DashboardController;
//# sourceMappingURL=DashboardController.js.map