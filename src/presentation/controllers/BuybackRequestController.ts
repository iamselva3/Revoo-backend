import { Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { BuybackRequestModel } from '../../infrastructure/database/models/BuybackRequest.js';
import { SmartphoneModel } from '../../infrastructure/database/models/SmartphoneModel.js';
import { StorageVariantModel } from '../../infrastructure/database/models/StorageVariant.js';
import { PricingRuleModel } from '../../infrastructure/database/models/PricingRule.js';
import { InspectionModel } from '../../infrastructure/database/models/Inspection.js';
import { FinalOfferModel } from '../../infrastructure/database/models/FinalOffer.js';
import { CustomerOfferDecisionModel } from '../../infrastructure/database/models/CustomerOfferDecision.js';
import { PaymentModel } from '../../infrastructure/database/models/Payment.js';
import { DeviceReturnModel } from '../../infrastructure/database/models/DeviceReturn.js';
import { ValuationEngine } from '../../domain/services/ValuationEngine.js';
import { DevicePriceResolver } from '../../infrastructure/pricing/DevicePriceResolver.js';
import { normalizeIndianMobile, phoneLookupCandidates } from '../../shared/contact.js';
import { escapeRegex } from '../../shared/regex.js';
import { NotificationService } from '../../infrastructure/notifications/NotificationService.js';
import {
  buildBuybackInvoicePdfAttachment,
  customerCollectedInvoiceEmail,
  customerDoorstepInvoiceEmail,
  customerPickupConfirmationEmail,
  customerPayoutInvoiceEmail,
  newPickupRequestAlert,
  partnerAssignmentEmail,
  payoutCompletedAdminAlert,
  saleInvoiceNumber,
} from '../../infrastructure/notifications/adminAlerts.js';
import { DoorstepCheckModel } from '../../infrastructure/database/models/DoorstepCheck.js';
import { AppError, RequestStatus, FinalOfferStatus, PaymentMethod, PaymentStatus, ReturnStatus } from '../../shared/types.js';
import { logAuditEvent } from '../middlewares/audit.middleware.js';
import { AuthenticatedCustomerRequest, AuthenticatedAdminRequest, AuthenticatedPartnerRequest } from '../middlewares/auth.middleware.js';
import { StorageService } from '../../infrastructure/storage/StorageService.js';
import { isPlayReviewerEmail } from '../../infrastructure/security/playReviewer.js';
import { DeviceImageModel, bookingPhotos } from '../../infrastructure/database/models/DeviceImage.js';
import { UserModel } from '../../infrastructure/database/models/User.js';
import { EmployeeModel } from '../../infrastructure/database/models/Employee.js';
import { createWithUniqueSequence } from '../../infrastructure/database/sequence.js';
import { config } from '../../config/index.js';

const PAYOUT_METHODS = ['UPI', 'BANK_TRANSFER', 'INSTANT_CASH'] as const;

const TERMINAL_REQUEST_STATUSES = new Set<RequestStatus>([
  RequestStatus.PAYMENT_COMPLETED,
  RequestStatus.RETURNED,
]);

const COLLECTION_UPDATE_TARGETS = new Set<RequestStatus>([
  RequestStatus.SUBMITTED,
  RequestStatus.UNDER_REVIEW,
  RequestStatus.COLLECTION_SCHEDULED,
  RequestStatus.ASSIGNED_FOR_COLLECTION,
  RequestStatus.RECEIVED_BY_PARTNER,
  RequestStatus.COLLECTED,
  RequestStatus.RECEIVED_AT_INSPECTION_CENTRE,
  RequestStatus.UNDER_INSPECTION,
  RequestStatus.OFFER_ACCEPTED,
  RequestStatus.OFFER_REJECTED,
  RequestStatus.RETURN_INITIATED,
  RequestStatus.CANCELLED,
]);

const ASSIGN_ALLOWED_FROM = new Set<RequestStatus>([
  RequestStatus.SUBMITTED,
  RequestStatus.UNDER_REVIEW,
  RequestStatus.COLLECTION_SCHEDULED,
  RequestStatus.ASSIGNED_FOR_COLLECTION,
]);

const INSPECTION_ALLOWED_FROM = new Set<RequestStatus>([
  RequestStatus.SUBMITTED,
  RequestStatus.UNDER_REVIEW,
  RequestStatus.COLLECTION_SCHEDULED,
  RequestStatus.ASSIGNED_FOR_COLLECTION,
  RequestStatus.RECEIVED_BY_PARTNER,
  RequestStatus.COLLECTED,
  RequestStatus.RECEIVED_AT_INSPECTION_CENTRE,
  RequestStatus.UNDER_INSPECTION,
]);

const cleanText = (value: unknown, max = 200): string | undefined => {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim().slice(0, max);
  return text || undefined;
};

/** Accepts both the website shape (addressLine1/addressLine2) and the app shape (street). */
const normalizePickupAddress = (raw: any) => {
  if (!raw || typeof raw !== 'object') return null;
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
const normalizePayout = (raw: any) => {
  if (!raw || typeof raw !== 'object') return undefined;
  const method = String(raw.paymentMethod ?? raw.method ?? '').toUpperCase();
  if (!(PAYOUT_METHODS as readonly string[]).includes(method)) return undefined;
  const bank = raw.bankAccount || raw;
  return {
    method: method as (typeof PAYOUT_METHODS)[number],
    upiId: method === 'UPI' ? cleanText(raw.upiId, 100) : undefined,
    accountNumber: method === 'BANK_TRANSFER' ? cleanText(String(bank.accountNumber ?? '').replace(/\s/g, ''), 20) : undefined,
    ifscCode: method === 'BANK_TRANSFER' ? cleanText(String(bank.ifscCode ?? '').toUpperCase(), 11) : undefined,
    bankName: method === 'BANK_TRANSFER' ? cleanText(bank.bankName, 80) : undefined,
  };
};

const maskAccountNumber = (value?: string) => (value ? `•••• ${value.slice(-4)}` : undefined);

/** Shape returned to customers: normalized device/contact fields, masked bank details, no internal notes. */
const toCustomerRequestView = (obj: any) => {
  const modelRef = obj.deviceDetails?.modelId;
  const populatedModel = modelRef && typeof modelRef === 'object' && 'slug' in modelRef ? modelRef : null;

  const view: any = {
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
    scheduledPickupDate:
      obj.scheduledPickupDate ||
      obj.pickupAddress?.scheduledDate ||
      obj.pickupAddress?.preferredSlot ||
      obj.assignedCollector?.scheduledDate ||
      (obj.createdAt ? new Date(obj.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Tomorrow'),
    preferredTimeWindow:
      obj.preferredTimeWindow ||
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

export class BuybackRequestController {
  // --- Customer Operations ---
  public static async submitRequest(req: AuthenticatedCustomerRequest, res: Response, next: NextFunction) {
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
        return next(new AppError('Please enter your full pickup address with a valid 6-digit pincode.', 400));
      }
      const photoUrls = await bookingPhotos(rawBody.photoUrls, userId, 'CUSTOMER');

      // Resolve the exact catalogue device and its admin-configured price. Never fall back to an
      // unrelated model: booking the wrong device would quote the customer the wrong price.
      const resolved = await DevicePriceResolver.resolve({
        modelId: typeof modelId === 'string' ? modelId : undefined,
        modelName: typeof modelName === 'string' ? modelName : undefined,
        variantId: typeof variantIdInput === 'string' ? variantIdInput : undefined,
        variantCapacity: typeof variantCapacityInput === 'string' ? variantCapacityInput : undefined,
      });

      const model: any = resolved?.model;
      if (!resolved || !model || model.isArchived) {
        return next(new AppError('Selected device is unavailable. Please choose it again from the catalogue.', 400));
      }

      const variantId = resolved.variant?._id?.toString();
      const storageCapacity = resolved.variant?.capacity || (typeof variantCapacityInput === 'string' && variantCapacityInput) || 'Standard';
      const configRule: any = resolved.configRule;
      const pricingRule: any = {
        ...(configRule || {}),
        _id: configRule?._id ?? new mongoose.Types.ObjectId(),
        modelId: model._id,
        variantId: resolved.variant?._id,
        basePrice: resolved.basePrice,
        storagePriceAdjustment: resolved.variantAdjustment,
        version: configRule?.version || 1,
        isActive: true,
        effectiveFrom: configRule?.effectiveFrom || new Date(),
      };

      // Normalize declared condition for both DOFY and legacy formats
      const normCondition: any = { ...(declaredCondition || {}) };
      if (!normCondition.basicQuestions && (
        normCondition.isPhoneWorking !== undefined || normCondition.isTouchscreenWorking !== undefined ||
        normCondition.isDisplayOriginal !== undefined || normCondition.hasValidWarranty !== undefined
      )) {
        normCondition.basicQuestions = {
          isPhoneWorking: normCondition.isPhoneWorking !== false && normCondition.isPhoneWorking !== 'false',
          isTouchscreenWorking: normCondition.isTouchscreenWorking !== false && normCondition.isTouchscreenWorking !== 'false',
          isDisplayOriginal: normCondition.isDisplayOriginal !== false && normCondition.isDisplayOriginal !== 'false',
          hasValidWarranty: normCondition.hasValidWarranty === true || normCondition.hasValidWarranty === 'true',
        };
      }
      if (!normCondition.hardwareFaults && (
        normCondition.volumeButtonNotWorking !== undefined || normCondition.powerButtonNotWorking !== undefined ||
        normCondition.chargingPortNotWorking !== undefined || normCondition.wifiOrBluetoothNotWorking !== undefined ||
        normCondition.proximitySensorNotWorking !== undefined || normCondition.earSpeakerNotWorking !== undefined ||
        normCondition.vibratorNotWorking !== undefined
      )) {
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

      const valuation = ValuationEngine.calculate(
        {
          id: pricingRule._id.toString(),
          modelId: pricingRule.modelId.toString(),
          variantId: pricingRule.variantId?.toString() || '',
          basePrice: pricingRule.basePrice,
          storagePriceAdjustment: pricingRule.storagePriceAdjustment,
          customDeductions: (pricingRule as any).customDeductions,
          customPercentages: (pricingRule as any).customPercentages,
          minScrapPrice: (pricingRule as any).minScrapPrice,
          customScrapFloor: (pricingRule as any).customScrapFloor,
          deductions: pricingRule.deductions as any,
          deductionPercentages: (pricingRule as any).deductionPercentages,
          deviceAgeDeductions: model.deviceAgeDeductions,
          ruleBasePrice: configRule?.basePrice,
          version: pricingRule.version,
          isActive: pricingRule.isActive,
          effectiveFrom: pricingRule.effectiveFrom,
        },
        normCondition,
        DevicePriceResolver.engineConfig(configRule)
      );

      // Resolve Customer Contact Details (guest bookings require all contact + full address fields)
      const isGuest = !userId;
      const rawNameInput = rawBody.pickupAddress?.fullName ?? rawBody.customer?.fullName;
      const rawPhoneInput = rawBody.pickupAddress?.phone ?? rawBody.customer?.phone ?? rawBody.phone;
      const normalizedPrimaryPhone = normalizeIndianMobile(rawPhoneInput);

      if (isGuest) {
        if (typeof rawNameInput !== 'string' || !rawNameInput.trim()) {
          return next(new AppError('Please enter your full name.', 400));
        }
        if (!normalizedPrimaryPhone) {
          return next(new AppError('Please enter a valid 10-digit mobile number.', 400));
        }
        if (!pickupAddress.area) {
          return next(new AppError('Please enter your area / locality and complete pickup address.', 400));
        }
      }

      const customerFullName =
        (typeof rawNameInput === 'string' && rawNameInput.trim()) ||
        (req.user as any)?.fullName ||
        req.user?.email ||
        'Valued Customer';
      const customerPhone =
        normalizedPrimaryPhone ||
        rawBody.pickupAddress?.phone ||
        rawBody.customer?.phone ||
        rawBody.phone ||
        req.user?.phone ||
        'N/A';

      // For logged-in customers, alternate phone remains optional; for guest bookings, a distinct 10-digit number is mandatory.
      const alternateInput = rawBody.pickupAddress?.alternatePhone ?? rawBody.customer?.alternatePhone ?? rawBody.alternatePhone;
      let alternatePhone: string | undefined;
      if (alternateInput !== undefined && alternateInput !== null && String(alternateInput).trim() !== '') {
        const normalized = normalizeIndianMobile(alternateInput);
        if (!normalized) {
          return next(new AppError('Please enter a valid 10-digit alternative phone number, or leave it empty.', 400));
        }
        if (normalized === customerPhone) {
          if (isGuest) {
            return next(new AppError('Alternative phone number must be different from your primary phone number.', 400));
          }
        } else {
          alternatePhone = normalized;
        }
      } else if (isGuest) {
        return next(new AppError('Please enter an alternative 10-digit phone number.', 400));
      }

      const rawEmailInput = rawBody.pickupAddress?.email ?? rawBody.customer?.email ?? rawBody.email;
      const trimmedInputEmail = typeof rawEmailInput === 'string' ? rawEmailInput.trim().toLowerCase() : '';
      const validInputEmail = trimmedInputEmail && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedInputEmail) ? trimmedInputEmail : '';
      if (isGuest && !validInputEmail) {
        return next(new AppError('Please enter a valid email address so we can send your booking code.', 400));
      }
      let customerEmail: string | undefined = validInputEmail || req.user?.email;
      if (!customerEmail && userId) {
        const owner = await UserModel.findById(userId).select('email').lean();
        if (owner?.email) customerEmail = owner.email;
      }

      // If user profile is missing a phone number, update UserModel atomically only if unclaimed
      if (userId && customerPhone && customerPhone !== 'N/A') {
        const canonicalPhone = normalizeIndianMobile(customerPhone);
        if (canonicalPhone) {
          const taken = await UserModel.exists({
            _id: { $ne: userId },
            phone: { $in: phoneLookupCandidates(canonicalPhone) },
          });
          if (!taken) {
            const profileUpdate: Record<string, string> = { phone: canonicalPhone };
            const userDoc = await UserModel.findById(userId).select('phone fullName').lean();
            if (userDoc && !userDoc.phone) {
              if (customerFullName && customerFullName !== 'Valued Customer' && !userDoc.fullName) {
                profileUpdate.fullName = customerFullName;
              }
              await UserModel.updateOne(
                { _id: userId, $or: [{ phone: { $exists: false } }, { phone: null }, { phone: '' }] },
                { $set: profileUpdate }
              );
            }
          }
        }
      }

      // Generate unique sequential request number: GENIE-YYYY-XXXX (atomic counter, safe across gaps & concurrency)
      const year = new Date().getFullYear();
      const { doc: buybackRequest, sequenceNumber: requestNumber } = await createWithUniqueSequence<any>({
        model: BuybackRequestModel,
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
            brandId: (model.brandId as any)._id,
            brandName: (model.brandId as any).name,
            modelId: model._id,
            modelName: model.name,
            variantId: variantId && mongoose.Types.ObjectId.isValid(variantId) ? variantId : undefined,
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
          isReviewerDemo: isPlayReviewerEmail(req.user?.email),
          status: RequestStatus.SUBMITTED,
          timeline: [
            {
              status: RequestStatus.SUBMITTED,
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
        await NotificationService.notify({
          recipientType: 'ADMIN',
          destination: 'admin@revoo.com',
          channel: 'IN_APP',
          title: `New Buyback Request: ${requestNumber}`,
          body: `New request for ${model.name} (${storageCapacity}) with estimate ₹${valuation.finalCalculatedAmount}.`,
          metadata: { requestId: buybackRequest._id, requestNumber },
        });
        // Email the team and customer (customer confirmation uses Resend HTTPS API cleanly without throwing)
        void NotificationService.emailAdmins(newPickupRequestAlert(savedObj));
        confirmationEmailSent = savedObj.customerDetails?.email
          ? await NotificationService.emailCustomer(savedObj.customerDetails.email, customerPickupConfirmationEmail(savedObj))
          : false;
      }

      res.status(201).json({
        success: true,
        message: 'Buyback request submitted successfully.',
        data: buybackRequest,
        confirmationEmailSent,
        confirmationEmail: savedObj.customerDetails?.email,
      });
    } catch (err) {
      next(err);
    }
  }

  public static async getMyRequests(req: AuthenticatedCustomerRequest, res: Response, next: NextFunction) {
    try {
      const requests = await BuybackRequestModel.find({ userId: req.user?.id })
        .sort({ createdAt: -1 })
        .populate('deviceDetails.modelId', 'imageUrl slug');

      // If user profile is missing a phone number, sync from historical requests only if unclaimed
      if (req.user?.id && requests.length > 0) {
        const userDoc = await UserModel.findById(req.user.id);
        if (userDoc && !userDoc.phone) {
          const foundPhone =
            requests.find((r) => r.customerDetails?.phone && r.customerDetails.phone !== 'N/A')?.customerDetails?.phone ||
            (requests[0].pickupAddress as any)?.phone;
          const canonicalPhone = normalizeIndianMobile(foundPhone);
          if (canonicalPhone) {
            const taken = await UserModel.exists({
              _id: { $ne: req.user.id },
              phone: { $in: phoneLookupCandidates(canonicalPhone) },
            });
            if (!taken) {
              await UserModel.updateOne(
                { _id: req.user.id, $or: [{ phone: { $exists: false } }, { phone: null }, { phone: '' }] },
                { $set: { phone: canonicalPhone } }
              );
            }
          }
        }
      }

      const mapped = requests.map((r: any) => toCustomerRequestView(r.toObject ? r.toObject() : r));

      res.status(200).json({ success: true, data: mapped });
    } catch (err) {
      next(err);
    }
  }

  public static async getMyRequestDetails(req: AuthenticatedCustomerRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      // Accept either the Mongo id or the human request number (e.g. GENIE-2026-1011)
      const lookup = mongoose.Types.ObjectId.isValid(id) ? { _id: id } : { requestNumber: String(id).toUpperCase() };
      const request = await BuybackRequestModel.findOne({ ...lookup, userId: req.user?.id })
        .populate('activeOfferId')
        .populate('inspectionId')
        .populate('paymentId')
        .populate('returnId')
        .populate('deviceDetails.modelId', 'imageUrl slug');

      if (!request) {
        return next(new AppError('Buyback request not found.', 404));
      }

      res.status(200).json({ success: true, data: toCustomerRequestView(request.toObject()) });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Booking lookup by human request number (e.g. GENIE-2026-1042).
   * - Logged-in customers may only track bookings belonging to their own account (or matching their verified email/phone).
   * - Registered-user bookings cannot be tracked anonymously without logging in.
   * - Guest bookings (no userId) remain trackable with non-PII status/timeline summary only.
   */
  public static async trackByRequestNumber(req: AuthenticatedCustomerRequest, res: Response, next: NextFunction) {
    try {
      const normalized = String(req.params.requestNumber || '').trim().toUpperCase();
      if (!/^(?:GENIE|REV)-\d{4}-\d+$/.test(normalized)) {
        return next(new AppError('Please enter a valid booking number (e.g. GENIE-2026-1042).', 400));
      }
      const candidates = [normalized, normalized.replace(/^GENIE-/i, 'REV-')];
      const request = await BuybackRequestModel.findOne({ requestNumber: { $in: candidates } })
        .select('userId customerDetails.email customerDetails.phone requestNumber status createdAt scheduledPickupDate preferredTimeWindow deviceDetails.modelName deviceDetails.storageCapacity timeline.status timeline.timestamp')
        .lean();
      if (!request) return next(new AppError('Booking not found. Please check your booking number.', 404));

      if (req.user?.id) {
        const ownsByUserId = Boolean(request.userId && String(request.userId) === req.user.id);
        const ownsGuestByEmail = Boolean(
          !request.userId &&
          req.user.email &&
          request.customerDetails?.email &&
          request.customerDetails.email.toLowerCase().trim() === req.user.email.toLowerCase().trim()
        );
        const reqPhoneDigits = (req.user.phone || '').replace(/\D/g, '').slice(-10);
        const bookingPhoneDigits = (request.customerDetails?.phone || '').replace(/\D/g, '').slice(-10);
        const ownsGuestByPhone = Boolean(
          !request.userId && reqPhoneDigits.length === 10 && reqPhoneDigits === bookingPhoneDigits
        );

        if (!ownsByUserId && !ownsGuestByEmail && !ownsGuestByPhone) {
          return next(new AppError('Booking not found for your account.', 404));
        }
      } else if (request.userId) {
        return next(new AppError('Please log in to the account that owns this booking to track it.', 401));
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
    } catch (err) {
      next(err);
    }
  }

  public static async handleCustomerOfferDecision(req: AuthenticatedCustomerRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { decision, rejectionReason } = req.body || {};

      if (decision !== 'ACCEPTED' && decision !== 'REJECTED') {
        return next(new AppError('Decision must be ACCEPTED or REJECTED.', 400));
      }
      if (rejectionReason !== undefined && typeof rejectionReason !== 'string') {
        return next(new AppError('Rejection reason must be text.', 400));
      }

      const request = await BuybackRequestModel.findOne({ _id: id, userId: req.user?.id });
      if (!request) return next(new AppError('Request not found.', 404));

      if (request.status !== RequestStatus.AWAITING_CUSTOMER_DECISION && request.status !== RequestStatus.FINAL_OFFER_GENERATED) {
        return next(new AppError(`Cannot make decision on request in status: ${request.status}`, 400));
      }

      const now = new Date();
      const activeOffer = await FinalOfferModel.findOne({ requestId: request._id, status: FinalOfferStatus.ISSUED });
      if (!activeOffer) {
        return next(new AppError('No active final offer found for this request.', 404));
      }

      if (activeOffer.validUntil && new Date(activeOffer.validUntil).getTime() <= now.getTime()) {
        await FinalOfferModel.updateOne(
          { _id: activeOffer._id, status: FinalOfferStatus.ISSUED },
          { $set: { status: FinalOfferStatus.EXPIRED } }
        );
        return next(new AppError('This final offer has expired. Please contact support for a refreshed offer.', 400));
      }

      const nextOfferStatus = decision === 'ACCEPTED' ? FinalOfferStatus.ACCEPTED : FinalOfferStatus.REJECTED;
      const cleanReason = decision === 'REJECTED' ? cleanText(rejectionReason, 500) : undefined;

      // Atomically claim the ISSUED offer before writing decision/request transition
      const claimedOffer = await FinalOfferModel.findOneAndUpdate(
        {
          _id: activeOffer._id,
          requestId: request._id,
          status: FinalOfferStatus.ISSUED,
          $or: [{ validUntil: { $gt: now } }, { validUntil: null }, { validUntil: { $exists: false } }],
        },
        {
          $set: {
            status: nextOfferStatus,
            customerDecision: decision,
            decidedAt: now,
            ...(cleanReason !== undefined ? { rejectionReason: cleanReason } : {}),
          },
        },
        { new: true }
      );
      if (!claimedOffer) {
        return next(new AppError('This final offer has already been decided or has expired.', 409));
      }

      const ipAddress = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || '';
      const userAgent = req.headers['user-agent'] || '';

      // Record immutable customer decision
      await CustomerOfferDecisionModel.create({
        requestId: request._id,
        offerId: claimedOffer._id,
        decision,
        rejectionReason: cleanReason,
        ipAddress: Array.isArray(ipAddress) ? ipAddress[0] : ipAddress,
        userAgent,
      });

      const nextStatus = decision === 'ACCEPTED' ? RequestStatus.OFFER_ACCEPTED : RequestStatus.OFFER_REJECTED;
      const updatedRequest = await BuybackRequestModel.findOneAndUpdate(
        {
          _id: request._id,
          status: { $in: [RequestStatus.AWAITING_CUSTOMER_DECISION, RequestStatus.FINAL_OFFER_GENERATED] },
        },
        {
          $set: { status: nextStatus },
          $push: {
            timeline: {
              status: nextStatus,
              timestamp: now,
              note:
                decision === 'ACCEPTED'
                  ? `Customer accepted final offer of ₹${claimedOffer.finalOfferedAmount}. Proceeding to payment.`
                  : `Customer rejected final offer of ₹${claimedOffer.finalOfferedAmount}. Reason: ${cleanReason || 'None stated'}. Proceeding to return coordination.`,
              updatedBy: 'Customer',
            },
          },
        },
        { new: true }
      );

      // Notify Admin
      await NotificationService.notify({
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
    } catch (err) {
      next(err);
    }
  }

  public static async uploadDeviceImage(req: AuthenticatedCustomerRequest & AuthenticatedPartnerRequest, res: Response, next: NextFunction) {
    try {
      if (!req.file) {
        return next(new AppError('No file uploaded or file rejected by validator.', 400));
      }

      const { url: fileUrl } = await StorageService.saveImage(
        req.file.buffer,
        req.file.mimetype,
        'requests'
      );

      const deviceImage = await DeviceImageModel.create({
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
    } catch (err) {
      next(err);
    }
  }

  // --- Admin Operations ---
  public static async adminListRequests(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { status, brandId, search, page = '1', limit = '20' } = req.query;
      const filter: any = { isReviewerDemo: { $ne: true } };

      if (status) filter.status = status;
      if (brandId) filter['deviceDetails.brandId'] = brandId;
      if (typeof search === 'string' && search.trim()) {
        const trimmedSearch = search.trim();
        const safeSearch = escapeRegex(trimmedSearch);
        const cleanSearch = trimmedSearch.replace(/^(GENIE|REV)-/i, '');
        const safeCleanSearch = escapeRegex(cleanSearch);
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
        BuybackRequestModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limitNum),
        BuybackRequestModel.countDocuments(filter),
      ]);

      const normalizedRequests = requests.map((doc: any) => {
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
    } catch (err) {
      next(err);
    }
  }

  public static async adminGetRequestDetails(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const request = await BuybackRequestModel.findById(id)
        .populate('userId', 'fullName phone email address')
        .populate('activeOfferId')
        .populate('inspectionId')
        .populate('paymentId')
        .populate('returnId');

      if (!request) return next(new AppError('Request not found', 404));

      const item: any = request.toObject ? request.toObject() : request;
      if (item.requestNumber && /^REV-/i.test(item.requestNumber)) {
        item.requestNumber = item.requestNumber.replace(/^REV-/i, 'GENIE-');
      }

      res.status(200).json({ success: true, data: item });
    } catch (err) {
      next(err);
    }
  }

  public static async adminAssignCollection(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { collectorStaffId, collectorStaffName, scheduledDate, timeSlot, notes } = req.body;

      const request = await BuybackRequestModel.findById(id);
      if (!request) return next(new AppError('Request not found', 404));
      if (request.isReviewerDemo) {
        return next(new AppError('Cannot assign real pickup partners to a Google Play reviewer demo booking.', 400));
      }
      if (!ASSIGN_ALLOWED_FROM.has(request.status)) {
        return next(new AppError(`Cannot assign collection for request in status: ${request.status}`, 400));
      }

      const rawName = typeof collectorStaffName === 'string' ? collectorStaffName.trim() : '';
      const hasRealStaffId =
        typeof collectorStaffId === 'string' &&
        mongoose.Types.ObjectId.isValid(collectorStaffId) &&
        collectorStaffId !== '65e94b281b37f40192a54321';

      let resolvedEmployee: any = hasRealStaffId
        ? await EmployeeModel.findById(collectorStaffId).select('_id fullName employeeCode email partnerAccessEnabled').lean()
        : null;
      if (!resolvedEmployee && rawName) {
        resolvedEmployee = await EmployeeModel.findOne({
          fullName: { $regex: `^\\s*${escapeRegex(rawName)}\\s*$`, $options: 'i' },
        })
          .select('_id fullName employeeCode email partnerAccessEnabled')
          .lean();
      }
      const staffName = resolvedEmployee?.fullName || rawName;
      if (!staffName) {
        return next(new AppError('Please choose or enter collection staff.', 400));
      }
      const parsedDate = scheduledDate ? new Date(scheduledDate) : new Date();
      const safeDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

      request.assignedCollector = {
        ...(resolvedEmployee?._id ? { staffId: resolvedEmployee._id } : {}),
        staffName,
        scheduledDate: safeDate,
        timeSlot: timeSlot || 'Morning (10 AM - 1 PM)',
      };
      request.status = RequestStatus.ASSIGNED_FOR_COLLECTION;
      request.timeline.push({
        status: RequestStatus.ASSIGNED_FOR_COLLECTION,
        timestamp: new Date(),
        note: `Collection assigned to ${staffName} for ${safeDate.toLocaleDateString()}. Notes: ${notes || 'None'}`,
        updatedBy: req.admin?.fullName || 'Admin',
      });
      await request.save();

      await logAuditEvent({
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
        void NotificationService.emailPartner(
          resolvedEmployee.email,
          partnerAssignmentEmail(resolvedEmployee, request.toObject ? request.toObject() : request, {
            scheduledDate: safeDate,
            timeSlot: request.assignedCollector?.timeSlot,
            notes: typeof notes === 'string' ? notes : undefined,
            assignedBy: req.admin?.fullName,
          })
        );
      }

      res.status(200).json({ success: true, message: 'Collection staff assigned successfully.', data: request });
    } catch (err) {
      next(err);
    }
  }

  public static async adminUpdateCollectionStatus(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { status, notes } = req.body;
      if (!Object.values(RequestStatus).includes(status)) {
        return next(new AppError('Choose a valid status.', 400));
      }
      if (!COLLECTION_UPDATE_TARGETS.has(status)) {
        return next(new AppError(`Status ${status} must be recorded through its dedicated workflow step.`, 400));
      }

      const request = await BuybackRequestModel.findById(id);
      if (!request) return next(new AppError('Request not found', 404));
      if (TERMINAL_REQUEST_STATUSES.has(request.status)) {
        return next(new AppError(`Cannot update collection status of a closed request (${request.status}).`, 400));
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
      let invoiceNumber: string | undefined;
      let invoiceSentTo: string | null = null;
      if (status === RequestStatus.COLLECTED && previousStatus !== RequestStatus.COLLECTED) {
        const reqObj = request.toObject ? request.toObject() : request;
        if (reqObj.requestNumber && /^REV-/i.test(reqObj.requestNumber)) {
          reqObj.requestNumber = reqObj.requestNumber.replace(/^REV-/i, 'GENIE-');
        }
        let customerEmail = reqObj.customerDetails?.email;
        if (!customerEmail && reqObj.userId) {
          const owner = await UserModel.findById(reqObj.userId).select('email').lean();
          customerEmail = owner?.email;
        }
        const enrichedReq = customerEmail && !reqObj.customerDetails?.email
          ? { ...reqObj, customerDetails: { ...(reqObj.customerDetails || {}), email: customerEmail } }
          : reqObj;

        const latestAgreedCheck = await DoorstepCheckModel.findOne({
          requestId: request._id,
          outcome: 'AGREED',
        })
          .sort({ createdAt: -1 })
          .lean();

        invoiceNumber = saleInvoiceNumber(reqObj.requestNumber);
        const baseInvoiceMail = latestAgreedCheck
          ? customerDoorstepInvoiceEmail(latestAgreedCheck, enrichedReq)
          : customerCollectedInvoiceEmail(enrichedReq);
        const pdfAttachment = await buildBuybackInvoicePdfAttachment(enrichedReq, latestAgreedCheck).catch((err) => {
          console.error('[BuybackRequestController] Failed generating collection invoice PDF:', err);
          return null;
        });
        const invoiceMail = pdfAttachment ? { ...baseInvoiceMail, attachments: [pdfAttachment] } : baseInvoiceMail;

        if (customerEmail) {
          invoiceSentTo = customerEmail;
          void NotificationService.emailCustomer(customerEmail, invoiceMail);
        }
        void NotificationService.emailAdmins({
          ...invoiceMail,
          greeting: 'Hello Genie Team,',
          intro: `Admin (${req.admin?.fullName || 'Admin'}) verified & marked ${reqObj.requestNumber} as Collected.${customerEmail ? ` Customer invoice PDF sent to ${customerEmail}.` : ''}`,
          link: reqObj._id ? { label: 'Open request in admin', url: `${config.adminAlerts.adminUrl}/requests/${reqObj._id}` } : undefined,
        });
      }

      res.status(200).json({
        success: true,
        message: 'Collection status updated.',
        data: request,
        ...(invoiceNumber ? { invoiceNumber, invoiceSentTo } : {}),
      });
    } catch (err) {
      next(err);
    }
  }

  public static async adminSubmitInspection(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { actualCondition, discrepancies, evidencePhotoUrls, suggestedOfferAmount, internalInspectionNotes, customerVisibleNotes } = req.body;

      const request = await BuybackRequestModel.findById(id);
      if (!request) return next(new AppError('Request not found', 404));
      if (!INSPECTION_ALLOWED_FROM.has(request.status)) {
        return next(new AppError(`Cannot submit inspection for request in status: ${request.status}`, 400));
      }

      const inspection = await InspectionModel.create({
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

      request.inspectionId = inspection._id as any;
      request.status = RequestStatus.UNDER_INSPECTION;
      request.timeline.push({
        status: RequestStatus.UNDER_INSPECTION,
        timestamp: new Date(),
        note: `Physical inspection completed by ${req.admin?.fullName}. Condition verified. Discrepancies noted: ${discrepancies?.length || 0}.`,
        updatedBy: req.admin?.fullName || 'Inspector',
      });
      await request.save();

      await logAuditEvent({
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
    } catch (err) {
      next(err);
    }
  }

  public static async adminGenerateFinalOffer(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { finalOfferedAmount, valuationExplanation, internalNotes, validityDays = 7 } = req.body;

      const request = await BuybackRequestModel.findById(id);
      if (!request) return next(new AppError('Request not found', 404));
      // Check input & workflow rules before creating or superseding any offer
      const offerAmount = Number(finalOfferedAmount);
      if (!Number.isFinite(offerAmount) || offerAmount <= 0) {
        return next(new AppError('Enter the final offer amount.', 400));
      }
      if (!request.inspectionId) return next(new AppError('Submit the inspection before the final offer.', 400));
      if (
        TERMINAL_REQUEST_STATUSES.has(request.status) ||
        request.status === RequestStatus.OFFER_ACCEPTED ||
        request.status === RequestStatus.PAYMENT_PROCESSING ||
        request.status === RequestStatus.RETURN_INITIATED
      ) {
        return next(new AppError(`Cannot generate a final offer for request in status: ${request.status}`, 400));
      }

      const offerCount = await FinalOfferModel.countDocuments({ requestId: request._id });
      const offerVersion = offerCount + 1;
      const days = Math.min(90, Math.max(1, Number(validityDays) || 7));
      const validUntil = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

      // Create the replacement offer BEFORE superseding prior ISSUED offers so validation errors preserve the active offer
      const finalOffer = await FinalOfferModel.create({
        requestId: request._id,
        inspectionId: request.inspectionId,
        offerVersion,
        originalEstimatedAmount: request.indicativeEstimate.estimatedAmount,
        finalOfferedAmount: offerAmount,
        valuationExplanation,
        internalNotes,
        issuedByAdminId: req.admin?.id,
        issuedByAdminName: req.admin?.fullName,
        status: FinalOfferStatus.ISSUED,
        validUntil,
      });

      await FinalOfferModel.updateMany(
        { requestId: request._id, _id: { $ne: finalOffer._id }, status: FinalOfferStatus.ISSUED },
        { status: FinalOfferStatus.SUPERSEDED }
      );

      request.activeOfferId = finalOffer._id as any;
      request.status = RequestStatus.AWAITING_CUSTOMER_DECISION;
      request.timeline.push({
        status: RequestStatus.AWAITING_CUSTOMER_DECISION,
        timestamp: new Date(),
        note: `Final offer (v${offerVersion}) of ₹${finalOfferedAmount} generated and sent to customer. Valid until ${validUntil.toLocaleDateString()}.`,
        updatedBy: req.admin?.fullName || 'Admin',
      });
      await request.save();

      // Notify customer (in-app when logged-in user exists)
      if (request.userId) {
        await NotificationService.notify({
          recipientType: 'USER',
          recipientId: request.userId.toString(),
          destination: request.customerDetails.phone,
          channel: 'IN_APP',
          title: `Final Offer Ready: ${request.deviceDetails.modelName}`,
          body: `Your device inspection is complete! Final offer: ₹${finalOfferedAmount}. Review and make your decision in the app.`,
          metadata: { requestId: request._id, offerId: finalOffer._id, amount: finalOfferedAmount },
        });
      }

      await logAuditEvent({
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
    } catch (err) {
      next(err);
    }
  }

  public static async adminRecordPayment(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { amount, paymentMethod, paymentReference, paymentProofUrl, notes } = req.body || {};
      if (paymentProofUrl && (typeof paymentProofUrl !== 'string' || !/^\/api\/v1\/evidence\/payments\/[a-f0-9-]{36}\.(jpg|png|avif|gif|webp)$/.test(paymentProofUrl))) {
        return next(new AppError('Upload a private payment proof before recording payment.', 400));
      }

      const request = await BuybackRequestModel.findById(id);
      if (!request) return next(new AppError('Request not found', 404));
      if (request.isReviewerDemo) {
        return next(new AppError('Cannot record real payouts on a Google Play reviewer demo booking.', 400));
      }

      const doorstepAgreed = request.status === RequestStatus.COLLECTED && request.doorstepCheck?.outcome === 'AGREED';
      if (
        request.status !== RequestStatus.OFFER_ACCEPTED &&
        request.status !== RequestStatus.PAYMENT_PROCESSING &&
        !doorstepAgreed
      ) {
        return next(new AppError(`Cannot record payment for request in status: ${request.status}`, 400));
      }

      const payAmount = Number(amount);
      if (!Number.isFinite(payAmount) || payAmount <= 0) {
        return next(new AppError('Payment amount must be a positive number.', 400));
      }
      if (!Object.values(PaymentMethod).includes(paymentMethod)) {
        return next(new AppError('Please choose a valid payment method.', 400));
      }
      if (typeof paymentReference !== 'string' || !paymentReference.trim()) {
        return next(new AppError('Payment reference is required.', 400));
      }

      if (request.activeOfferId) {
        const offer = await FinalOfferModel.findById(request.activeOfferId).select('finalOfferedAmount').lean();
        if (offer && Math.round(payAmount) !== Math.round(Number(offer.finalOfferedAmount))) {
          return next(
            new AppError(
              `Payment amount (₹${payAmount}) does not match the accepted final offer (₹${offer.finalOfferedAmount}).`,
              400
            )
          );
        }
      }

      // Atomically claim the request before creating PaymentModel to block duplicate concurrent payouts
      const claimedRequest = await BuybackRequestModel.findOneAndUpdate(
        {
          _id: request._id,
          $or: [
            { status: { $in: [RequestStatus.OFFER_ACCEPTED, RequestStatus.PAYMENT_PROCESSING] } },
            { status: RequestStatus.COLLECTED, 'doorstepCheck.outcome': 'AGREED' },
          ],
          $and: [{ $or: [{ paymentId: { $exists: false } }, { paymentId: null }] }],
        },
        { $set: { status: RequestStatus.PAYMENT_PROCESSING } },
        { new: true }
      );
      if (!claimedRequest) {
        return next(new AppError('Payment has already been recorded or is currently in progress.', 409));
      }

      let payment: any;
      try {
        payment = await PaymentModel.create({
          requestId: claimedRequest._id,
          ...(claimedRequest.activeOfferId ? { offerId: claimedRequest.activeOfferId } : {}),
          amount: payAmount,
          paymentMethod,
          paymentReference: paymentReference.trim(),
          paymentProofUrl,
          status: PaymentStatus.COMPLETED,
          recordedByAdminId: req.admin?.id,
          recordedByAdminName: req.admin?.fullName,
          notes,
          paidAt: new Date(),
        });
      } catch (createErr) {
        await BuybackRequestModel.updateOne(
          { _id: claimedRequest._id, status: RequestStatus.PAYMENT_PROCESSING },
          { $set: { status: request.status } }
        ).catch(() => {});
        throw createErr;
      }

      claimedRequest.paymentId = payment._id as any;
      claimedRequest.status = RequestStatus.PAYMENT_COMPLETED;
      claimedRequest.timeline.push({
        status: RequestStatus.PAYMENT_COMPLETED,
        timestamp: new Date(),
        note: `Payment of ₹${payAmount} recorded via ${paymentMethod} (Ref: ${paymentReference.trim()}). Transaction completed.`,
        updatedBy: req.admin?.fullName || 'Finance',
      });
      await claimedRequest.save();

      // Notify customer (in-app when logged-in user exists + payout invoice email) and archive invoice to team
      if (claimedRequest.userId) {
        await NotificationService.notify({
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
        const owner = await UserModel.findById(paidReqObj.userId).select('email').lean();
        paidCustomerEmail = owner?.email;
      }
      const enrichedPaidReq = paidCustomerEmail && !paidReqObj.customerDetails?.email
        ? { ...paidReqObj, customerDetails: { ...(paidReqObj.customerDetails || {}), email: paidCustomerEmail } }
        : paidReqObj;
      const latestPaidCheck = await DoorstepCheckModel.findOne({
        requestId: claimedRequest._id,
        outcome: 'AGREED',
      })
        .sort({ createdAt: -1 })
        .lean();
      const payoutPdf = await buildBuybackInvoicePdfAttachment(enrichedPaidReq, latestPaidCheck, paidObj).catch((err) => {
        console.error('[BuybackRequestController] Failed generating payout invoice PDF:', err);
        return null;
      });
      void NotificationService.emailAdmins(payoutCompletedAdminAlert(paidObj, enrichedPaidReq));
      if (paidCustomerEmail) {
        const payoutMail = customerPayoutInvoiceEmail(paidObj, enrichedPaidReq);
        void NotificationService.emailCustomer(
          paidCustomerEmail,
          payoutPdf ? { ...payoutMail, attachments: [payoutPdf] } : payoutMail
        );
      }

      await logAuditEvent({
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
    } catch (err) {
      next(err);
    }
  }

  public static async adminInitiateReturn(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { assignedStaffId, assignedStaffName, scheduledReturnDate, trackingReference, reason, notes } = req.body;

      const request = await BuybackRequestModel.findById(id);
      if (!request) return next(new AppError('Request not found', 404));
      if (TERMINAL_REQUEST_STATUSES.has(request.status) || request.status === RequestStatus.PAYMENT_PROCESSING || request.status === RequestStatus.OFFER_ACCEPTED) {
        return next(new AppError(`Cannot initiate return for request in status: ${request.status}`, 400));
      }

      const deviceReturn = await DeviceReturnModel.create({
        requestId: request._id,
        assignedStaffId,
        assignedStaffName,
        scheduledReturnDate: scheduledReturnDate ? new Date(scheduledReturnDate) : undefined,
        trackingReference,
        status: ReturnStatus.INITIATED,
        reason: reason || 'Customer rejected final offer',
        notes,
      });

      request.returnId = deviceReturn._id as any;
      request.status = RequestStatus.RETURN_INITIATED;
      request.timeline.push({
        status: RequestStatus.RETURN_INITIATED,
        timestamp: new Date(),
        note: `Return initiated for rejected device. Return staff: ${assignedStaffName || 'Internal logistics'}.`,
        updatedBy: req.admin?.fullName || 'Admin',
      });
      await request.save();

      await logAuditEvent({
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
    } catch (err) {
      next(err);
    }
  }

  public static async adminCompleteReturn(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const request = await BuybackRequestModel.findById(id);
      if (!request || !request.returnId) return next(new AppError('Return record not found', 404));
      if (request.status !== RequestStatus.RETURN_INITIATED) {
        return next(new AppError(`Cannot complete return for request in status: ${request.status}`, 400));
      }

      await DeviceReturnModel.findByIdAndUpdate(request.returnId, {
        status: ReturnStatus.RETURNED,
        returnedAt: new Date(),
      });

      request.status = RequestStatus.RETURNED;
      request.timeline.push({
        status: RequestStatus.RETURNED,
        timestamp: new Date(),
        note: 'Device safely returned and handed back to customer.',
        updatedBy: req.admin?.fullName || 'Logistics',
      });
      await request.save();

      res.status(200).json({ success: true, message: 'Device marked as returned.', data: request });
    } catch (err) {
      next(err);
    }
  }
}

