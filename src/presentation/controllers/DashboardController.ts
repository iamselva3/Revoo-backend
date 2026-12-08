import { Response, NextFunction } from 'express';
import { BuybackRequestModel } from '../../infrastructure/database/models/BuybackRequest.js';
import { AuditLogModel } from '../../infrastructure/database/models/AuditLog.js';
import { CustomerEnquiryModel } from '../../infrastructure/database/models/CustomerEnquiry.js';
import { UserModel } from '../../infrastructure/database/models/User.js';
import { escapeRegex } from '../../shared/regex.js';
import { RequestStatus, EnquiryStatus } from '../../shared/types.js';
import { AuthenticatedAdminRequest } from '../middlewares/auth.middleware.js';

type AuthMethodKey = 'GOOGLE' | 'EMAIL_OTP' | 'WHATSAPP_OTP' | 'PASSWORD';

function resolveAuthMethod(u: any): AuthMethodKey {
  const explicit = String(u.lastLoginMethod || '').toUpperCase();
  if (explicit === 'GOOGLE' || explicit === 'EMAIL_OTP' || explicit === 'WHATSAPP_OTP' || explicit === 'PASSWORD') {
    return explicit;
  }
  const provider = String(u.authProvider || '').toLowerCase();
  if (provider === 'google' || u.googleId) return 'GOOGLE';
  if (provider === 'email_otp') return 'EMAIL_OTP';
  if (provider === 'whatsapp_otp') return 'WHATSAPP_OTP';
  if (u.passwordHash) return 'PASSWORD';
  if (u.email) return 'EMAIL_OTP';
  return 'WHATSAPP_OTP';
}

function summarizeUserAgent(ua?: string): string {
  const s = (ua || '').toLowerCase();
  if (!s) return 'Unknown device';
  if (s.includes('dart') || s.includes('flutter')) return 'Mobile App';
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

export class DashboardController {
  public static async getOperationalStats(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const [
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
        recentRequests,
      ] = await Promise.all([
        BuybackRequestModel.countDocuments(),
        BuybackRequestModel.countDocuments({ status: RequestStatus.SUBMITTED }),
        BuybackRequestModel.countDocuments({ status: RequestStatus.UNDER_REVIEW }),
        BuybackRequestModel.countDocuments({
          status: { $in: [RequestStatus.COLLECTION_SCHEDULED, RequestStatus.ASSIGNED_FOR_COLLECTION, RequestStatus.RECEIVED_BY_PARTNER] },
        }),
        BuybackRequestModel.countDocuments({
          status: { $in: [RequestStatus.COLLECTED, RequestStatus.RECEIVED_AT_INSPECTION_CENTRE] },
        }),
        BuybackRequestModel.countDocuments({ status: RequestStatus.UNDER_INSPECTION }),
        BuybackRequestModel.countDocuments({ status: RequestStatus.AWAITING_CUSTOMER_DECISION }),
        BuybackRequestModel.countDocuments({ status: RequestStatus.OFFER_ACCEPTED }),
        BuybackRequestModel.countDocuments({ status: RequestStatus.OFFER_REJECTED }),
        BuybackRequestModel.countDocuments({ status: RequestStatus.PAYMENT_PROCESSING }),
        BuybackRequestModel.countDocuments({ status: RequestStatus.PAYMENT_COMPLETED }),
        BuybackRequestModel.countDocuments({ status: RequestStatus.RETURN_INITIATED }),
        CustomerEnquiryModel.countDocuments({ status: EnquiryStatus.OPEN }),
        BuybackRequestModel.find().sort({ createdAt: -1 }).limit(10),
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
    } catch (err) {
      next(err);
    }
  }

  public static async getAuditLogs(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { resourceType, limit = '50' } = req.query;
      const filter: any = {};
      if (resourceType) filter.resourceType = resourceType;

      const logs = await AuditLogModel.find(filter)
        .sort({ createdAt: -1 })
        .limit(parseInt(limit as string, 10));

      res.status(200).json({ success: true, data: logs });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /dashboard/customers: returns customer login analytics & user directory across all auth methods
   * (Google OAuth, Email OTP, WhatsApp OTP, Password) including active sessions without exposing secrets.
   */
  public static async getCustomerLogins(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const methodFilter = typeof req.query.method === 'string' ? req.query.method.trim().toUpperCase() : 'ALL';
      const activeOnly = req.query.activeOnly === 'true';
      const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));

      // Query all customers first to compute accurate totals & method breakdowns, then filter/paginate in memory.
      // (Secrets like passwordHash / session token hashes are stripped below and never serialized.)
      const allUsers = await UserModel.find({})
        .select('fullName email phone authProvider googleId lastLoginAt lastLoginMethod loginCount status isVerified referralCode createdAt updatedAt +sessions +passwordHash')
        .lean();

      const requestCounts = await BuybackRequestModel.aggregate([
        { $match: { userId: { $ne: null } } },
        { $group: { _id: '$userId', count: { $sum: 1 } } },
      ]);
      const bookingsByUser = new Map<string, number>(
        requestCounts.map((r: any) => [String(r._id), Number(r.count) || 0])
      );

      const now = Date.now();
      const dayAgoMs = now - 24 * 60 * 60 * 1000;
      const byMethod: Record<AuthMethodKey, number> = {
        GOOGLE: 0,
        EMAIL_OTP: 0,
        WHATSAPP_OTP: 0,
        PASSWORD: 0,
      };
      let currentlySignedIn = 0;
      let activeSessionsTotal = 0;
      let loggedInLast24h = 0;

      const normalized = allUsers.map((u: any) => {
        const authMethod = resolveAuthMethod(u);
        byMethod[authMethod]++;

        const sessions = Array.isArray(u.sessions) ? u.sessions : [];
        const activeSessionsCount = sessions.length;
        if (activeSessionsCount > 0) {
          currentlySignedIn++;
          activeSessionsTotal += activeSessionsCount;
        }

        const latestSessionMs = sessions.reduce((max: number, s: any) => {
          const ts = new Date(s.lastUsedAt || s.createdAt || 0).getTime();
          return Number.isFinite(ts) && ts > max ? ts : max;
        }, 0);
        const explicitLastMs = u.lastLoginAt ? new Date(u.lastLoginAt).getTime() : 0;
        const fallbackMs = new Date(u.updatedAt || u.createdAt || 0).getTime();
        const lastLoginMs = Math.max(explicitLastMs || 0, latestSessionMs || 0) || fallbackMs;
        if (lastLoginMs >= dayAgoMs) loggedInLast24h++;

        const deviceLabels = [...new Set(sessions.map((s: any) => summarizeUserAgent(s.userAgent)).filter(Boolean))] as string[];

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

      const searchRegex = search ? new RegExp(escapeRegex(search), 'i') : null;
      const filtered = normalized.filter((u) => {
        if (methodFilter !== 'ALL' && u.authMethod !== methodFilter) return false;
        if (activeOnly && u.activeSessionsCount === 0) return false;
        if (searchRegex) {
          const hay = `${u.fullName} ${u.email || ''} ${u.phone || ''} ${u.referralCode || ''}`;
          if (!searchRegex.test(hay)) return false;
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
    } catch (err) {
      next(err);
    }
  }
}

