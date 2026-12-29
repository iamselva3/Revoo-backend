import type { Types } from 'mongoose';
import { BuybackRequestModel } from '../database/models/BuybackRequest.js';
import { AccountRetentionTaskModel } from '../database/models/AccountRetentionTask.js';
import { AuditLogModel } from '../database/models/AuditLog.js';
import { CustomerEnquiryModel } from '../database/models/CustomerEnquiry.js';
import { CustomerOfferDecisionModel } from '../database/models/CustomerOfferDecision.js';
import { DeviceImageModel } from '../database/models/DeviceImage.js';
import { DeviceReturnModel } from '../database/models/DeviceReturn.js';
import { DoorstepCheckModel } from '../database/models/DoorstepCheck.js';
import { FinalOfferModel } from '../database/models/FinalOffer.js';
import { InspectionModel } from '../database/models/Inspection.js';
import { InvoiceModel } from '../database/models/Invoice.js';
import { NotificationModel } from '../database/models/Notification.js';
import { OtpRecordModel } from '../database/models/OtpRecord.js';
import { PaymentModel } from '../database/models/Payment.js';
import { UserModel, IUserDocument } from '../database/models/User.js';
import { phoneLookupCandidates } from '../../shared/contact.js';
import { RequestStatus } from '../../shared/types.js';
import { StorageService } from '../storage/StorageService.js';

const uncollected = [
  RequestStatus.SUBMITTED, RequestStatus.UNDER_REVIEW,
  RequestStatus.COLLECTION_SCHEDULED, RequestStatus.ASSIGNED_FOR_COLLECTION,
];
const closed = [RequestStatus.CANCELLED, RequestStatus.RETURNED, RequestStatus.PAYMENT_COMPLETED];

function fileReference(value: string): string | undefined {
  try {
    const url = new URL(value, 'https://local.invalid');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
    if (value.startsWith('/') && !value.startsWith('//')) return url.pathname;
    return url.origin + url.pathname;
  } catch { return; }
}

async function scrubClosedBookings(filter: { userId: IUserDocument["_id"] } | { _id: Types.ObjectId; userId: { $exists: boolean } }) {
  const scope = { ...filter, status: { $in: closed } };
  for await (const booking of BuybackRequestModel.find(scope).lean().cursor()) {
    const requestId = booking._id;
    const [checks, inspections, photos, payments] = await Promise.all([
      DoorstepCheckModel.find({ requestId }).select('photoUrls').lean(),
      InspectionModel.find({ requestId }).select('evidencePhotoUrls').lean(),
      DeviceImageModel.find({ requestId }).select('imageUrl thumbnailUrl').lean(),
      PaymentModel.find({ requestId }).select('paymentProofUrl').lean(),
    ]);
    const evidence = [...booking.photoUrls ?? [], ...checks.flatMap(record => record.photoUrls ?? []),
      ...inspections.flatMap(record => record.evidencePhotoUrls ?? []),
      ...photos.flatMap(record => [record.imageUrl, record.thumbnailUrl])]
      .flatMap(value => typeof value === 'string' ? fileReference(value) ?? [] : []);
    if (evidence.length) {
      await AccountRetentionTaskModel.updateOne({ _id: 'media:' + requestId },
        { $setOnInsert: { booking: requestId, reason: 'EVIDENCE', evidence: [...new Set(evidence)] } }, { upsert: true });
    }
    if (payments.some(record => record.paymentProofUrl)) {
      await AccountRetentionTaskModel.updateOne({ _id: 'payment:' + requestId },
        { $setOnInsert: { booking: requestId, reason: 'TRANSACTION_REVIEW' } }, { upsert: true });
    }
    await Promise.all([
      DoorstepCheckModel.updateMany({ requestId }, { $set: { photoUrls: [] }, $unset: { imei: 1, notes: 1, customerCondition: 1 } }),
      InspectionModel.updateMany({ requestId }, { $set: { evidencePhotoUrls: [], discrepancies: [] },
        $unset: { customerVisibleNotes: 1, internalInspectionNotes: 1 } }),
      CustomerOfferDecisionModel.updateMany({ requestId }, { $unset: { rejectionReason: 1, ipAddress: 1, userAgent: 1 } }),
      DeviceReturnModel.updateMany({ requestId }, { $unset: { notes: 1, reason: 1, trackingReference: 1 } }),
      FinalOfferModel.updateMany({ requestId }, { $unset: { internalNotes: 1, rejectionReason: 1 } }),
      PaymentModel.updateMany({ requestId }, { $unset: { notes: 1 } }),
      DeviceImageModel.deleteMany({ requestId }),
    ]);
    await BuybackRequestModel.updateOne({ ...scope, _id: requestId }, {
      $set: { 'customerDetails.fullName': 'Deleted User', 'customerDetails.phone': 'DELETED',
        pickupAddress: { street: 'Deleted', city: 'Deleted', state: 'Deleted', pincode: '000000' },
        photoUrls: [],
        timeline: booking.timeline.map(({ status, timestamp }) => ({ status, timestamp })) },
      $unset: { 'customerDetails.email': 1, 'customerDetails.alternatePhone': 1, payoutDetails: 1,
        'deviceDetails.imeiOrSerial': 1, 'declaredCondition.additionalNotes': 1 },
    });
  }
}

export async function eraseCustomerAccount(user: IUserDocument) {
  const userId = user._id;
  const email = user.email?.trim().toLowerCase();
  const destinations = [...(email ? [email] : []), ...(user.phone ? phoneLookupCandidates(user.phone) : [])];

  await BuybackRequestModel.updateMany({ userId, status: { $in: uncollected } }, {
    $set: { status: RequestStatus.CANCELLED },
    $push: { timeline: { status: RequestStatus.CANCELLED, timestamp: new Date() } },
  });
  await scrubClosedBookings({ userId });

  // Devices already in custody still need a payout or return. Flag them for minimization
  // when fulfillment closes, keeping the account itself independent of fulfillment.
  for await (const { _id } of BuybackRequestModel.find({ userId, status: { $nin: closed } }).select('_id').lean().cursor()) {
    await AccountRetentionTaskModel.updateOne({ _id: 'booking:' + _id },
      { $setOnInsert: { booking: _id, reason: 'FULFILLMENT' } }, { upsert: true });
  }
  if (email) {
    for await (const { _id } of InvoiceModel.find({ customerEmail: email }).select('_id').lean().cursor()) {
      // Retail orders are guest-capable and shipment and invoice requirements vary.
      await AccountRetentionTaskModel.updateOne({ _id: 'invoice:' + _id },
        { $setOnInsert: { reason: 'TRANSACTION_REVIEW' } }, { upsert: true });
    }
  }
  for await (const image of DeviceImageModel.find({ uploadedByRole: 'CUSTOMER', uploadedById: userId }).lean().cursor()) {
    const key = /^\/api\/v1\/evidence\/requests\/([a-f0-9-]{36}\.(?:jpg|png|avif|gif|webp))$/.exec(image.imageUrl)?.[1];
    const references = key && await Promise.all([
      BuybackRequestModel.exists({ photoUrls: image.imageUrl }),
      DoorstepCheckModel.exists({ photoUrls: image.imageUrl }),
      InspectionModel.exists({ evidencePhotoUrls: image.imageUrl }),
    ]);
    if (key && references && !references.some(Boolean) && !image.thumbnailUrl) {
      await StorageService.deletePrivateRequestImage(key);
    } else {
      await AccountRetentionTaskModel.updateOne({ _id: 'upload:' + image._id },
        { $setOnInsert: { reason: 'EVIDENCE', evidence: [image.imageUrl, image.thumbnailUrl]
          .flatMap(value => typeof value === 'string' ? fileReference(value) ?? [] : []) } }, { upsert: true });
    }
    await DeviceImageModel.deleteOne({ _id: image._id, uploadedById: userId, uploadedByRole: 'CUSTOMER' });
  }
  await Promise.all([
    destinations.length ? OtpRecordModel.deleteMany({ destination: { $in: destinations } }) : Promise.resolve(),
    CustomerEnquiryModel.deleteMany({ userId }),
    NotificationModel.deleteMany({ recipientType: 'USER', recipientId: userId }),
    AuditLogModel.updateMany({ actorType: 'CUSTOMER', actorId: userId },
      { $unset: { actorId: 1, actorEmail: 1, resourceId: 1, diff: 1, ipAddress: 1, userAgent: 1 } }),
  ]);
  await BuybackRequestModel.updateMany({ userId }, { $unset: { userId: 1 } });
  // The customer row owns login credentials, provider linkage and sessions.
  await UserModel.deleteOne({ _id: userId });
}

// For operators after a return or payout closes. Transaction and storage reviews
// stay queued separately because fulfillment completion does not settle those obligations.
export async function finalizeClosedAccountBookings(apply: boolean) {
  let eligible = 0;
  let waiting = 0;
  for await (const task of AccountRetentionTaskModel.find({ reason: 'FULFILLMENT' }).lean().cursor()) {
    const filter = { _id: task.booking, userId: { $exists: false } };
    if (!filter._id || !await BuybackRequestModel.exists({ ...filter, status: { $in: closed } })) {
      waiting++;
      continue;
    }
    eligible++;
    if (apply) {
      await scrubClosedBookings({ ...filter, _id: filter._id });
      await AccountRetentionTaskModel.deleteOne({ _id: task._id, reason: 'FULFILLMENT' });
    }
  }
  return { eligible, waiting, applied: apply };
}
