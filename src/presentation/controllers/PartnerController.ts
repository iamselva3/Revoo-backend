import { Response, NextFunction, Request } from 'express';
import mongoose from 'mongoose';
import { EmployeeModel } from '../../infrastructure/database/models/Employee.js';
import { BuybackRequestModel } from '../../infrastructure/database/models/BuybackRequest.js';
import { StorageVariantModel } from '../../infrastructure/database/models/StorageVariant.js';
import { SmartphoneModel } from '../../infrastructure/database/models/SmartphoneModel.js';
import { DoorstepCheckModel, DoorstepOutcome } from '../../infrastructure/database/models/DoorstepCheck.js';
import { DoorstepPricing } from '../../infrastructure/pricing/DoorstepPricing.js';
import { TokenService, PARTNER_SESSION_HOURS } from '../../infrastructure/security/tokenService.js';
import { NotificationService } from '../../infrastructure/notifications/NotificationService.js';
import {
  buildBuybackInvoicePdfAttachment,
  customerDoorstepCheckDetailsEmail,
  doorstepCheckAlert,
  doorstepFinalizedInvoiceAdminAlert,
  partnerCredentialsEmail,
} from '../../infrastructure/notifications/adminAlerts.js';
import { serializeAdminEmployee } from './EmployeeController.js';
import { UserModel } from '../../infrastructure/database/models/User.js';
import { normalizeIndianMobile } from '../../shared/contact.js';
import { escapeRegex } from '../../shared/regex.js';
import { AppError, RequestStatus } from '../../shared/types.js';
import { AuthenticatedAdminRequest, AuthenticatedPartnerRequest } from '../middlewares/auth.middleware.js';
import { logAuditEvent } from '../middlewares/audit.middleware.js';

const MAX_WRONG_PINS = 5;
const LOCK_MINUTES = 15;
const PIN_PATTERN = /^\d{6}$/;
/** A finished or cancelled request can be opened but not checked again. */
const CLOSED_STATUSES: string[] = [RequestStatus.CANCELLED, RequestStatus.RETURNED, RequestStatus.PAYMENT_COMPLETED];
const NOT_BUYABLE_REASONS = [
  'Phone locked (iCloud / Google account / screen lock)',
  'Different model from the booking',
  'IMEI or serial number mismatch',
  'Device looks stolen or has no proof of ownership',
  'Customer not available',
  'Customer cancelled the pickup',
  'Other',
];

const partnerView = (e: any) => ({
  id: String(e._id),
  fullName: e.fullName,
  employeeCode: e.employeeCode,
  phone: e.phone,
  district: e.district,
  role: e.role,
});

const maskAccount = (v?: string) => (v ? `•••• ${String(v).slice(-4)}` : undefined);
const displayNumber = (n?: string) => (n ? String(n).replace(/^REV-/i, 'GENIE-') : n);

const NOT_ASSIGNED_MESSAGE = 'This order is not assigned for you. Please check back your assigned orders.';

/** Safeguard: only the partner allocated by Admin may open, price, or submit a check for a booking. */
const isAssignedToPartner = (request: any, partner: { id: string; fullName?: string }): boolean => {
  const assignedId = request?.assignedCollector?.staffId ? String(request.assignedCollector.staffId) : '';
  if (assignedId && assignedId === String(partner.id)) return true;

  const assignedName = String(request?.assignedCollector?.staffName || '').trim().toLowerCase();
  const partnerName = String(partner.fullName || '').trim().toLowerCase();
  // Match by name only when staffId is absent (or matches) so two staff never collide
  if (!assignedId && assignedName && partnerName && assignedName === partnerName) return true;

  return false;
};

/** "GENIE-2026-1011", "genie 2026 1011", a QR link ".../partner?r=GENIE-2026-1011" or the Mongo id. */
const findRequest = async (ref: string) => {
  let raw: string;
  try {
    raw = decodeURIComponent(String(ref || '')).trim();
  } catch {
    return null;
  }
  if (mongoose.Types.ObjectId.isValid(raw) && /^[a-f0-9]{24}$/i.test(raw)) return BuybackRequestModel.findById(raw);
  const match = /(?:GENIE|REV)[\s-]*(\d{4})[\s-]*(\d{3,6})/i.exec(raw) || /^(\d{4})[\s-]*(\d{3,6})$/.exec(raw);
  if (!match) return null;
  const tail = `${match[1]}-${match[2]}`;
  return BuybackRequestModel.findOne({ requestNumber: { $in: [`GENIE-${tail}`, `REV-${tail}`] } });
};

/** What the partner sees about a booking: who to meet, the device, the customer's answers and the quote. */
const requestView = async (r: any) => {
  const modelId = r.deviceDetails?.modelId;
  const [variants, model, checks] = await Promise.all([
    StorageVariantModel.find({ modelId, isPublished: true }).select('capacity priceModifier').sort({ priceModifier: 1 }).lean(),
    SmartphoneModel.findById(modelId).select('imageUrl name').lean() as Promise<any>,
    DoorstepCheckModel.find({ requestId: r._id }).sort({ createdAt: -1 }).limit(10).lean(),
  ]);
  const a = r.pickupAddress || {};
  const p = r.payoutDetails || {};
  const declared = r.declaredCondition?.toObject ? r.declaredCondition.toObject() : r.declaredCondition || {};
  return {
    id: String(r._id),
    requestNumber: displayNumber(r.requestNumber),
    status: r.status,
    closed: CLOSED_STATUSES.includes(r.status),
    bookedOn: r.createdAt,
    device: {
      brandName: r.deviceDetails?.brandName,
      modelName: r.deviceDetails?.modelName,
      storage: r.deviceDetails?.storageCapacity,
      variantId: r.deviceDetails?.variantId ? String(r.deviceDetails.variantId) : undefined,
      imageUrl: model?.imageUrl,
    },
    variants: variants.map((v: any) => ({ id: String(v._id), capacity: v.capacity })),
    customer: {
      fullName: r.customerDetails?.fullName,
      phone: r.customerDetails?.phone,
      alternatePhone: r.customerDetails?.alternatePhone,
    },
    pickupAddress: { street: a.street, area: a.area, landmark: a.landmark, city: a.city, state: a.state, pincode: a.pincode },
    scheduledPickupDate: r.scheduledPickupDate,
    preferredTimeWindow: r.preferredTimeWindow,
    payout: p.method ? { method: p.method, upiId: p.upiId, bankName: p.bankName, accountNumber: maskAccount(p.accountNumber), ifscCode: p.ifscCode } : undefined,
    assignedTo: r.assignedCollector?.staffName,
    customerCondition: {
      basicQuestions: declared.basicQuestions,
      screenDisplayCondition: declared.screenDisplayCondition,
      touchGlassCondition: declared.touchGlassCondition,
      backPanelCondition: declared.backPanelCondition,
      sidePanelCondition: declared.sidePanelCondition,
      hardwareFaults: declared.hardwareFaults,
      hasOriginalCharger: declared.hasOriginalCharger,
      hasOriginalBox: declared.hasOriginalBox,
      hasValidBill: declared.hasValidBill,
      deviceAge: declared.deviceAge,
      summary: declared.summary,
    },
    quotedAmount: Math.round(Number(r.indicativeEstimate?.estimatedAmount) || 0),
    checks: checks.map((c: any) => ({
      id: String(c._id),
      partnerName: c.partnerName,
      finalAmount: c.finalAmount,
      difference: c.difference,
      outcome: c.outcome,
      createdAt: c.createdAt,
    })),
  };
};

const cleanPhotoUrls = (raw: unknown): string[] =>
  (Array.isArray(raw) ? raw : [])
    .map((u) => String(u || '').trim())
    .filter((u) => /^https?:\/\/\S+$/i.test(u) && u.length <= 500)
    .slice(0, 8);

export class PartnerController {
  /** POST /partner/login: phone number (or employee code) and the 6-digit PIN the admin set. */
  public static async login(req: Request, res: Response, next: NextFunction) {
    try {
      const identifier = String(req.body?.phone ?? req.body?.identifier ?? '').trim();
      const pin = String(req.body?.pin ?? '').trim();
      if (!identifier || !PIN_PATTERN.test(pin)) {
        return next(new AppError('Enter your phone number and your 6-digit PIN.', 400));
      }
      const mobile = normalizeIndianMobile(identifier);
      const candidates = await EmployeeModel.find({ partnerAccessEnabled: true, status: { $ne: 'INACTIVE' } }).select(
        '+partnerPinHash +partnerFailedAttempts +partnerLockedUntil +partnerTokenVersion'
      );
      const upperId = identifier.toUpperCase();
      const altGenieId = upperId.replace(/^REV-/i, 'GENIE-');
      const employee = candidates.find((e) =>
        mobile ? normalizeIndianMobile(e.phone) === mobile : e.employeeCode === upperId || e.employeeCode === altGenieId
      );
      if (!employee || !employee.partnerPinHash) {
        return next(new AppError('Wrong phone number or PIN.', 401));
      }
      if (employee.partnerLockedUntil && employee.partnerLockedUntil > new Date()) {
        const minutes = Math.ceil((employee.partnerLockedUntil.getTime() - Date.now()) / 60000);
        return next(new AppError(`Too many wrong PINs. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or ask the Genie team to reset your PIN.`, 429));
      }
      const ok = await TokenService.comparePassword(pin, employee.partnerPinHash);
      if (!ok) {
        // Atomic increment so concurrent wrong-PIN bursts cannot lose attempt counts
        const bumped = await EmployeeModel.findOneAndUpdate(
          { _id: employee._id },
          { $inc: { partnerFailedAttempts: 1 } },
          { new: true }
        ).select('+partnerFailedAttempts');
        const attempts = bumped?.partnerFailedAttempts ?? 1;
        const lock = attempts >= MAX_WRONG_PINS;
        if (lock) {
          await EmployeeModel.updateOne(
            { _id: employee._id, partnerFailedAttempts: { $gte: MAX_WRONG_PINS } },
            { $set: { partnerFailedAttempts: 0, partnerLockedUntil: new Date(Date.now() + LOCK_MINUTES * 60000) } }
          );
        }
        return next(
          new AppError(
            lock
              ? `Too many wrong PINs. Try again in ${LOCK_MINUTES} minutes, or ask the Genie team to reset your PIN.`
              : `Wrong phone number or PIN. ${MAX_WRONG_PINS - attempts} tr${MAX_WRONG_PINS - attempts === 1 ? 'y' : 'ies'} left.`,
            lock ? 429 : 401
          )
        );
      }
      await EmployeeModel.updateOne(
        { _id: employee._id },
        { $set: { partnerFailedAttempts: 0, partnerLastLoginAt: new Date() }, $unset: { partnerLockedUntil: 1 } }
      );
      const token = TokenService.generatePartnerToken({
        employeeId: String(employee._id),
        fullName: employee.fullName,
        employeeCode: employee.employeeCode,
        type: 'PARTNER',
        tv: employee.partnerTokenVersion ?? 0,
      });
      res.status(200).json({
        success: true,
        message: 'Signed in.',
        data: { token, expiresInHours: PARTNER_SESSION_HOURS, partner: partnerView(employee) },
      });
    } catch (err) {
      next(err);
    }
  }

  /** GET /partner/me */
  public static async me(req: AuthenticatedPartnerRequest, res: Response, next: NextFunction) {
    try {
      const employee = await EmployeeModel.findById(req.partner!.id);
      if (!employee) return next(new AppError('Please sign in again.', 401));
      res.status(200).json({ success: true, data: partnerView(employee) });
    } catch (err) {
      next(err);
    }
  }

  /** GET /partner/requests/:ref: the booking, the customer's answers, the quote and the price range. */
  public static async getRequest(req: AuthenticatedPartnerRequest, res: Response, next: NextFunction) {
    try {
      const request = await findRequest(req.params.ref);
      if (!request) return next(new AppError('No booking found with this number. Check the number and try again.', 404));
      if (!isAssignedToPartner(request, req.partner!)) {
        return next(new AppError(NOT_ASSIGNED_MESSAGE, 403));
      }
      const view = await requestView(request);
      const declaredRaw = request.declaredCondition as any;
      const declaredCondition = declaredRaw?.toObject ? declaredRaw.toObject() : declaredRaw || {};
      const pricing = await DoorstepPricing.quote(request, { condition: declaredCondition });
      res.status(200).json({ success: true, data: { ...view, pricing, notBuyableReasons: NOT_BUYABLE_REASONS } });
    } catch (err) {
      next(err);
    }
  }

  /** POST /partner/requests/:ref/price: the price for the partner's answers (nothing is saved). */
  public static async price(req: AuthenticatedPartnerRequest, res: Response, next: NextFunction) {
    try {
      const request = await findRequest(req.params.ref);
      if (!request) return next(new AppError('No booking found with this number.', 404));
      if (!isAssignedToPartner(request, req.partner!)) {
        return next(new AppError(NOT_ASSIGNED_MESSAGE, 403));
      }
      const pricing = await DoorstepPricing.quote(request, {
        variantId: typeof req.body?.variantId === 'string' ? req.body.variantId : undefined,
        condition: req.body?.condition,
      });
      if (!pricing) return next(new AppError('This device is no longer in the catalogue. Please call the Genie team.', 409));
      res.status(200).json({ success: true, data: pricing });
    } catch (err) {
      next(err);
    }
  }

  /** POST /partner/requests/:ref/checks: saves the check with the customer's decision. */
  public static async submitCheck(req: AuthenticatedPartnerRequest, res: Response, next: NextFunction) {
    try {
      const request = await findRequest(req.params.ref);
      if (!request) return next(new AppError('No booking found with this number.', 404));
      if (!isAssignedToPartner(request, req.partner!)) {
        return next(new AppError(NOT_ASSIGNED_MESSAGE, 403));
      }
      if (CLOSED_STATUSES.includes(request.status)) {
        return next(new AppError('This booking is already closed. Please call the Genie team.', 409));
      }

      const body = req.body || {};
      const outcome = String(body.outcome || '').toUpperCase() as DoorstepOutcome;
      if (!['AGREED', 'DECLINED', 'NOT_BUYABLE'].includes(outcome)) {
        return next(new AppError('Choose what the customer decided.', 400));
      }
      const notBuyableReason = String(body.notBuyableReason || '').trim().slice(0, 200);
      if (outcome === 'NOT_BUYABLE' && !notBuyableReason) {
        return next(new AppError('Choose why the device can’t be bought.', 400));
      }
      const imei = String(body.imei || '').replace(/[\s-]/g, '').toUpperCase();
      if (imei && !/^(\d{15}|[A-Z0-9]{8,20})$/.test(imei)) {
        return next(new AppError('Enter the 15-digit IMEI (or the serial number), or leave it empty.', 400));
      }
      const notes = String(body.notes || '').trim().slice(0, 500) || undefined;

      const pricing = await DoorstepPricing.quote(request, {
        variantId: typeof body.variantId === 'string' ? body.variantId : undefined,
        condition: body.condition,
      });
      if (!pricing) return next(new AppError('This device is no longer in the catalogue. Please call the Genie team.', 409));

      const declared = request.declaredCondition as any;
      const check = await DoorstepCheckModel.create({
        requestId: request._id,
        requestNumber: displayNumber(request.requestNumber),
        partnerId: req.partner!.id,
        partnerName: req.partner!.fullName,
        partnerCode: req.partner!.employeeCode,
        device: {
          modelId: request.deviceDetails.modelId,
          modelName: request.deviceDetails.modelName,
          brandName: request.deviceDetails.brandName,
          bookedVariantId: request.deviceDetails.variantId,
          bookedStorage: request.deviceDetails.storageCapacity,
          checkedVariantId: pricing.checkedVariantId,
          checkedStorage: pricing.checkedStorage,
        },
        customerCondition: declared?.toObject ? declared.toObject() : declared,
        checkedCondition: pricing.checkedCondition,
        quotedAmount: pricing.quotedAmount,
        requotedAmount: pricing.requotedAmount,
        checkedAmount: pricing.checkedAmount,
        finalAmount: pricing.finalAmount,
        difference: pricing.difference,
        bestAmount: pricing.bestAmount,
        worstAmount: pricing.worstAmount,
        changes: pricing.changes,
        checkedBreakdown: pricing.checkedBreakdown,
        outcome,
        notBuyableReason: outcome === 'NOT_BUYABLE' ? notBuyableReason : undefined,
        imei: imei || undefined,
        photoUrls: cleanPhotoUrls(body.photoUrls),
        notes,
      });

      // Keep indicative quote intact, move status to RECEIVED_BY_PARTNER when customer agrees to sell,
      // and attach the latest doorstepCheck summary for admin verification & Mark as Collected.
      const nextStatus =
        outcome === 'AGREED'
          ? RequestStatus.RECEIVED_BY_PARTNER
          : outcome === 'DECLINED'
            ? RequestStatus.OFFER_REJECTED
            : RequestStatus.CANCELLED;
      const shouldAdvanceStatus =
        outcome === 'AGREED'
          ? ![
              ...CLOSED_STATUSES,
              RequestStatus.RECEIVED_BY_PARTNER,
              RequestStatus.COLLECTED,
              RequestStatus.RECEIVED_AT_INSPECTION_CENTRE,
              RequestStatus.UNDER_INSPECTION,
              RequestStatus.FINAL_OFFER_GENERATED,
              RequestStatus.AWAITING_CUSTOMER_DECISION,
              RequestStatus.OFFER_ACCEPTED,
              RequestStatus.PAYMENT_PROCESSING,
            ].includes(request.status)
          : !CLOSED_STATUSES.includes(request.status);

      const timelineNote =
        outcome === 'AGREED'
          ? `Received by partner ${check.partnerName} (${check.partnerCode}) & deal closed at doorstep for ₹${check.finalAmount.toLocaleString('en-IN')}. Awaiting admin verification & Mark as Collected.`
          : outcome === 'DECLINED'
            ? `Customer declined doorstep offer (₹${check.finalAmount.toLocaleString('en-IN')}) checked by ${check.partnerName} (${check.partnerCode}).`
            : `Pickup rejected / not buyable at doorstep: ${notBuyableReason} (${check.partnerName}).`;

      const updateOps: any = {
        $set: {
          ...(shouldAdvanceStatus ? { status: nextStatus } : {}),
          ...(imei ? { 'deviceDetails.imeiOrSerial': imei } : {}),
          doorstepCheck: {
            checkId: check._id,
            partnerName: check.partnerName,
            quotedAmount: check.quotedAmount,
            finalAmount: check.finalAmount,
            difference: check.difference,
            outcome: check.outcome,
            checkedAt: check.createdAt,
          },
        },
        $push: {
          timeline: {
            status: shouldAdvanceStatus ? nextStatus : request.status,
            timestamp: new Date(),
            note: timelineNote,
            updatedBy: `${check.partnerName} (Partner)`,
          },
        },
      };
      await BuybackRequestModel.updateOne({ _id: request._id }, updateOps);

      // Alert the Genie team and email all doorstep verification details directly to the customer
      const checkObj = check.toObject();
      const reqObj = request.toObject();
      let customerEmail = reqObj.customerDetails?.email;
      if (!customerEmail && reqObj.userId) {
        const owner = await UserModel.findById(reqObj.userId).select('email').lean();
        customerEmail = owner?.email;
      }
      const enrichedReq = customerEmail && !reqObj.customerDetails?.email
        ? { ...reqObj, customerDetails: { ...(reqObj.customerDetails || {}), email: customerEmail } }
        : reqObj;

      if (outcome === 'AGREED') {
        void NotificationService.emailAdmins(doorstepFinalizedInvoiceAdminAlert(checkObj, enrichedReq));
        if (customerEmail) {
          const baseMail = customerDoorstepCheckDetailsEmail(checkObj, enrichedReq);
          const pdf = await buildBuybackInvoicePdfAttachment(enrichedReq, checkObj).catch((err) => {
            console.error('[PartnerController] Failed generating doorstep invoice PDF:', err);
            return null;
          });
          void NotificationService.emailCustomer(customerEmail, pdf ? { ...baseMail, attachments: [pdf] } : baseMail);
        }
      } else {
        void NotificationService.emailAdmins(doorstepCheckAlert(checkObj, enrichedReq));
        if (customerEmail) {
          void NotificationService.emailCustomer(customerEmail, customerDoorstepCheckDetailsEmail(checkObj, enrichedReq));
        }
      }

      res.status(201).json({ success: true, message: 'Check saved.', data: check });
    } catch (err) {
      next(err);
    }
  }

  /** GET /partner/assignments: pickups assigned to the signed-in partner by admin. */
  public static async myAssignments(req: AuthenticatedPartnerRequest, res: Response, next: NextFunction) {
    try {
      const partnerId = req.partner!.id;
      const partnerName = String(req.partner!.fullName || '').trim();
      const orFilters: any[] = [];
      if (mongoose.Types.ObjectId.isValid(partnerId)) {
        orFilters.push({ 'assignedCollector.staffId': new mongoose.Types.ObjectId(partnerId) });
      }
      if (partnerName) {
        orFilters.push({
          'assignedCollector.staffName': { $regex: `^\\s*${escapeRegex(partnerName)}\\s*$`, $options: 'i' },
        });
      }
      if (orFilters.length === 0) {
        return res.status(200).json({ success: true, data: [] });
      }

      const requests = await BuybackRequestModel.find({
        status: { $nin: CLOSED_STATUSES },
        $or: orFilters,
      })
        .populate('deviceDetails.modelId', 'imageUrl name')
        .sort({ updatedAt: -1, createdAt: -1 })
        .limit(50)
        .lean();

      const data = requests
        .map((r: any) => {
          const model = typeof r.deviceDetails?.modelId === 'object' ? r.deviceDetails.modelId : null;
          const a = r.pickupAddress || {};
          return {
            id: String(r._id),
            requestNumber: displayNumber(r.requestNumber),
            status: r.status,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
            device: {
              brandName: r.deviceDetails?.brandName,
              modelName: r.deviceDetails?.modelName || model?.name,
              storage: r.deviceDetails?.storageCapacity,
              imageUrl: model?.imageUrl,
            },
            customer: {
              fullName: r.customerDetails?.fullName,
              phone: r.customerDetails?.phone,
            },
            pickupAddress: {
              street: a.street,
              area: a.area,
              city: a.city,
              pincode: a.pincode,
            },
            scheduledDate: r.assignedCollector?.scheduledDate || r.scheduledPickupDate,
            timeSlot: r.assignedCollector?.timeSlot || r.preferredTimeWindow,
            quotedAmount: r.indicativeEstimate?.estimatedAmount || 0,
            doorstepCheck: r.doorstepCheck
              ? {
                  outcome: r.doorstepCheck.outcome,
                  finalAmount: r.doorstepCheck.finalAmount,
                  checkedAt: r.doorstepCheck.checkedAt,
                }
              : undefined,
          };
        })
        // Pending doorstep check first, newest first within each group
        .sort((a, b) => {
          const doneDiff = Number(Boolean(a.doorstepCheck)) - Number(Boolean(b.doorstepCheck));
          if (doneDiff !== 0) return doneDiff;
          return new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime();
        });

      res.status(200).json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  /** GET /partner/checks: the partner's own recent checks. */
  public static async myChecks(req: AuthenticatedPartnerRequest, res: Response, next: NextFunction) {
    try {
      const checks = await DoorstepCheckModel.find({ partnerId: req.partner!.id })
        .sort({ createdAt: -1 })
        .limit(30)
        .select('requestNumber device.modelName device.brandName device.checkedStorage quotedAmount finalAmount difference outcome createdAt')
        .lean();
      res.status(200).json({ success: true, data: checks });
    } catch (err) {
      next(err);
    }
  }

  // --- Admin ---

  /** GET /partner/admin/checks: every doorstep check, newest first (filter: reduced, increased, outcome, partner). */
  public static async adminListChecks(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { change, outcome, partnerId, search } = req.query as Record<string, string | undefined>;
      const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20));
      const filter: any = {};
      if (change === 'reduced') filter.difference = { $lt: 0 };
      else if (change === 'increased') filter.difference = { $gt: 0 };
      else if (change === 'same') filter.difference = 0;
      if (outcome && ['AGREED', 'DECLINED', 'NOT_BUYABLE'].includes(outcome)) filter.outcome = outcome;
      if (partnerId && mongoose.Types.ObjectId.isValid(partnerId)) filter.partnerId = new mongoose.Types.ObjectId(partnerId);
      if (search) {
        const s = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filter.$or = [
          { requestNumber: { $regex: s, $options: 'i' } },
          { partnerName: { $regex: s, $options: 'i' } },
          { 'device.modelName': { $regex: s, $options: 'i' } },
        ];
      }
      const [checks, total, reducedStats] = await Promise.all([
        DoorstepCheckModel.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .select('-customerCondition -checkedCondition -checkedBreakdown')
          .lean(),
        DoorstepCheckModel.countDocuments(filter),
        DoorstepCheckModel.aggregate([
          { $match: { ...filter, difference: { $lt: 0 } } },
          { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$difference' } } },
        ]),
      ]);
      res.status(200).json({
        success: true,
        data: checks,
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
          reducedCount: reducedStats[0]?.count ?? 0,
          reducedAmount: Math.abs(reducedStats[0]?.amount ?? 0),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /** GET /partner/admin/requests/:id/checks: every check of one request, newest first. */
  public static async adminRequestChecks(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) return next(new AppError('Request not found', 404));
      const checks = await DoorstepCheckModel.find({ requestId: id }).sort({ createdAt: -1 }).lean();
      res.status(200).json({ success: true, data: checks });
    } catch (err) {
      next(err);
    }
  }

  /** PUT /partner/admin/employees/:id/access: switch partner app access on/off and set a new PIN. */
  public static async adminSetAccess(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) return next(new AppError('Employee not found.', 404));
      const enabled = req.body?.enabled !== false;
      const pin = req.body?.pin === undefined || req.body?.pin === null ? '' : String(req.body.pin).trim();
      if (pin && !PIN_PATTERN.test(pin)) return next(new AppError('The PIN must be 6 digits.', 400));

      const employee = await EmployeeModel.findById(id).select('+partnerPinHash +partnerPinEncrypted');
      if (!employee) return next(new AppError('Employee not found.', 404));
      if (enabled && !pin && !employee.partnerPinHash) {
        return next(new AppError('Set a 6-digit PIN to give this employee access to the partner app.', 400));
      }
      if (enabled && !normalizeIndianMobile(employee.phone)) {
        return next(new AppError('Add a valid 10-digit mobile number for this employee first: partners sign in with it.', 400));
      }

      const wasAlreadySet = Boolean(employee.partnerPinHash);
      const set: any = { partnerAccessEnabled: enabled, partnerFailedAttempts: 0 };
      if (pin) {
        set.partnerPinHash = await TokenService.hashPassword(pin);
        set.partnerPinEncrypted = TokenService.encryptPartnerPin(pin);
      }
      const updateOp: any = { $set: set, $unset: { partnerLockedUntil: 1 } };
      // Revoke active partner tokens whenever Admin changes/resets the PIN or disables access.
      if (pin || !enabled) {
        updateOp.$inc = { partnerTokenVersion: 1 };
      }
      await EmployeeModel.updateOne({ _id: employee._id }, updateOp);

      await logAuditEvent({
        req,
        actorType: 'ADMIN',
        actorId: req.admin?.id,
        actorEmail: req.admin?.email,
        action: enabled ? (pin ? 'PARTNER_ACCESS_PIN_SET' : 'PARTNER_ACCESS_ON') : 'PARTNER_ACCESS_OFF',
        resourceType: 'Employee',
        resourceId: String(employee._id),
      });

      if (enabled && pin && employee.email) {
        void NotificationService.emailPartner(
          employee.email,
          partnerCredentialsEmail(employee, pin, { isReset: wasAlreadySet })
        );
      }

      const updated = await EmployeeModel.findById(employee._id).select('+partnerPinEncrypted');
      res.status(200).json({
        success: true,
        message: enabled ? (pin ? 'PIN saved. The partner can sign in now.' : 'Partner access is on.') : 'Partner access is off.',
        data: serializeAdminEmployee(updated, pin || undefined),
      });
    } catch (err) {
      next(err);
    }
  }
}
