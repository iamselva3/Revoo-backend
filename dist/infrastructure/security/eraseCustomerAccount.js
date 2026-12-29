"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.eraseCustomerAccount = eraseCustomerAccount;
exports.finalizeClosedAccountBookings = finalizeClosedAccountBookings;
const BuybackRequest_js_1 = require("../database/models/BuybackRequest.js");
const AccountRetentionTask_js_1 = require("../database/models/AccountRetentionTask.js");
const AuditLog_js_1 = require("../database/models/AuditLog.js");
const CustomerEnquiry_js_1 = require("../database/models/CustomerEnquiry.js");
const CustomerOfferDecision_js_1 = require("../database/models/CustomerOfferDecision.js");
const DeviceImage_js_1 = require("../database/models/DeviceImage.js");
const DeviceReturn_js_1 = require("../database/models/DeviceReturn.js");
const DoorstepCheck_js_1 = require("../database/models/DoorstepCheck.js");
const FinalOffer_js_1 = require("../database/models/FinalOffer.js");
const Inspection_js_1 = require("../database/models/Inspection.js");
const Invoice_js_1 = require("../database/models/Invoice.js");
const Notification_js_1 = require("../database/models/Notification.js");
const OtpRecord_js_1 = require("../database/models/OtpRecord.js");
const Payment_js_1 = require("../database/models/Payment.js");
const User_js_1 = require("../database/models/User.js");
const contact_js_1 = require("../../shared/contact.js");
const types_js_1 = require("../../shared/types.js");
const StorageService_js_1 = require("../storage/StorageService.js");
const uncollected = [
    types_js_1.RequestStatus.SUBMITTED, types_js_1.RequestStatus.UNDER_REVIEW,
    types_js_1.RequestStatus.COLLECTION_SCHEDULED, types_js_1.RequestStatus.ASSIGNED_FOR_COLLECTION,
];
const closed = [types_js_1.RequestStatus.CANCELLED, types_js_1.RequestStatus.RETURNED, types_js_1.RequestStatus.PAYMENT_COMPLETED];
function fileReference(value) {
    try {
        const url = new URL(value, 'https://local.invalid');
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
            return;
        if (value.startsWith('/') && !value.startsWith('//'))
            return url.pathname;
        return url.origin + url.pathname;
    }
    catch {
        return;
    }
}
async function scrubClosedBookings(filter) {
    const scope = { ...filter, status: { $in: closed } };
    for await (const booking of BuybackRequest_js_1.BuybackRequestModel.find(scope).lean().cursor()) {
        const requestId = booking._id;
        const [checks, inspections, photos, payments] = await Promise.all([
            DoorstepCheck_js_1.DoorstepCheckModel.find({ requestId }).select('photoUrls').lean(),
            Inspection_js_1.InspectionModel.find({ requestId }).select('evidencePhotoUrls').lean(),
            DeviceImage_js_1.DeviceImageModel.find({ requestId }).select('imageUrl thumbnailUrl').lean(),
            Payment_js_1.PaymentModel.find({ requestId }).select('paymentProofUrl').lean(),
        ]);
        const evidence = [...booking.photoUrls ?? [], ...checks.flatMap(record => record.photoUrls ?? []),
            ...inspections.flatMap(record => record.evidencePhotoUrls ?? []),
            ...photos.flatMap(record => [record.imageUrl, record.thumbnailUrl])]
            .flatMap(value => typeof value === 'string' ? fileReference(value) ?? [] : []);
        if (evidence.length) {
            await AccountRetentionTask_js_1.AccountRetentionTaskModel.updateOne({ _id: 'media:' + requestId }, { $setOnInsert: { booking: requestId, reason: 'EVIDENCE', evidence: [...new Set(evidence)] } }, { upsert: true });
        }
        if (payments.some(record => record.paymentProofUrl)) {
            await AccountRetentionTask_js_1.AccountRetentionTaskModel.updateOne({ _id: 'payment:' + requestId }, { $setOnInsert: { booking: requestId, reason: 'TRANSACTION_REVIEW' } }, { upsert: true });
        }
        await Promise.all([
            DoorstepCheck_js_1.DoorstepCheckModel.updateMany({ requestId }, { $set: { photoUrls: [] }, $unset: { imei: 1, notes: 1, customerCondition: 1 } }),
            Inspection_js_1.InspectionModel.updateMany({ requestId }, { $set: { evidencePhotoUrls: [], discrepancies: [] },
                $unset: { customerVisibleNotes: 1, internalInspectionNotes: 1 } }),
            CustomerOfferDecision_js_1.CustomerOfferDecisionModel.updateMany({ requestId }, { $unset: { rejectionReason: 1, ipAddress: 1, userAgent: 1 } }),
            DeviceReturn_js_1.DeviceReturnModel.updateMany({ requestId }, { $unset: { notes: 1, reason: 1, trackingReference: 1 } }),
            FinalOffer_js_1.FinalOfferModel.updateMany({ requestId }, { $unset: { internalNotes: 1, rejectionReason: 1 } }),
            Payment_js_1.PaymentModel.updateMany({ requestId }, { $unset: { notes: 1 } }),
            DeviceImage_js_1.DeviceImageModel.deleteMany({ requestId }),
        ]);
        await BuybackRequest_js_1.BuybackRequestModel.updateOne({ ...scope, _id: requestId }, {
            $set: { 'customerDetails.fullName': 'Deleted User', 'customerDetails.phone': 'DELETED',
                pickupAddress: { street: 'Deleted', city: 'Deleted', state: 'Deleted', pincode: '000000' },
                photoUrls: [],
                timeline: booking.timeline.map(({ status, timestamp }) => ({ status, timestamp })) },
            $unset: { 'customerDetails.email': 1, 'customerDetails.alternatePhone': 1, payoutDetails: 1,
                'deviceDetails.imeiOrSerial': 1, 'declaredCondition.additionalNotes': 1 },
        });
    }
}
async function eraseCustomerAccount(user) {
    const userId = user._id;
    const email = user.email?.trim().toLowerCase();
    const destinations = [...(email ? [email] : []), ...(user.phone ? (0, contact_js_1.phoneLookupCandidates)(user.phone) : [])];
    await BuybackRequest_js_1.BuybackRequestModel.updateMany({ userId, status: { $in: uncollected } }, {
        $set: { status: types_js_1.RequestStatus.CANCELLED },
        $push: { timeline: { status: types_js_1.RequestStatus.CANCELLED, timestamp: new Date() } },
    });
    await scrubClosedBookings({ userId });
    // Devices already in custody still need a payout or return. Flag them for minimization
    // when fulfillment closes, keeping the account itself independent of fulfillment.
    for await (const { _id } of BuybackRequest_js_1.BuybackRequestModel.find({ userId, status: { $nin: closed } }).select('_id').lean().cursor()) {
        await AccountRetentionTask_js_1.AccountRetentionTaskModel.updateOne({ _id: 'booking:' + _id }, { $setOnInsert: { booking: _id, reason: 'FULFILLMENT' } }, { upsert: true });
    }
    if (email) {
        for await (const { _id } of Invoice_js_1.InvoiceModel.find({ customerEmail: email }).select('_id').lean().cursor()) {
            // Retail orders are guest-capable and shipment and invoice requirements vary.
            await AccountRetentionTask_js_1.AccountRetentionTaskModel.updateOne({ _id: 'invoice:' + _id }, { $setOnInsert: { reason: 'TRANSACTION_REVIEW' } }, { upsert: true });
        }
    }
    for await (const image of DeviceImage_js_1.DeviceImageModel.find({ uploadedByRole: 'CUSTOMER', uploadedById: userId }).lean().cursor()) {
        const key = /^\/api\/v1\/evidence\/requests\/([a-f0-9-]{36}\.(?:jpg|png|avif|gif|webp))$/.exec(image.imageUrl)?.[1];
        const references = key && await Promise.all([
            BuybackRequest_js_1.BuybackRequestModel.exists({ photoUrls: image.imageUrl }),
            DoorstepCheck_js_1.DoorstepCheckModel.exists({ photoUrls: image.imageUrl }),
            Inspection_js_1.InspectionModel.exists({ evidencePhotoUrls: image.imageUrl }),
        ]);
        if (key && references && !references.some(Boolean) && !image.thumbnailUrl) {
            await StorageService_js_1.StorageService.deletePrivateRequestImage(key);
        }
        else {
            await AccountRetentionTask_js_1.AccountRetentionTaskModel.updateOne({ _id: 'upload:' + image._id }, { $setOnInsert: { reason: 'EVIDENCE', evidence: [image.imageUrl, image.thumbnailUrl]
                        .flatMap(value => typeof value === 'string' ? fileReference(value) ?? [] : []) } }, { upsert: true });
        }
        await DeviceImage_js_1.DeviceImageModel.deleteOne({ _id: image._id, uploadedById: userId, uploadedByRole: 'CUSTOMER' });
    }
    await Promise.all([
        destinations.length ? OtpRecord_js_1.OtpRecordModel.deleteMany({ destination: { $in: destinations } }) : Promise.resolve(),
        CustomerEnquiry_js_1.CustomerEnquiryModel.deleteMany({ userId }),
        Notification_js_1.NotificationModel.deleteMany({ recipientType: 'USER', recipientId: userId }),
        AuditLog_js_1.AuditLogModel.updateMany({ actorType: 'CUSTOMER', actorId: userId }, { $unset: { actorId: 1, actorEmail: 1, resourceId: 1, diff: 1, ipAddress: 1, userAgent: 1 } }),
    ]);
    await BuybackRequest_js_1.BuybackRequestModel.updateMany({ userId }, { $unset: { userId: 1 } });
    // The customer row owns login credentials, provider linkage and sessions.
    await User_js_1.UserModel.deleteOne({ _id: userId });
}
// For operators after a return or payout closes. Transaction and storage reviews
// stay queued separately because fulfillment completion does not settle those obligations.
async function finalizeClosedAccountBookings(apply) {
    let eligible = 0;
    let waiting = 0;
    for await (const task of AccountRetentionTask_js_1.AccountRetentionTaskModel.find({ reason: 'FULFILLMENT' }).lean().cursor()) {
        const filter = { _id: task.booking, userId: { $exists: false } };
        if (!filter._id || !await BuybackRequest_js_1.BuybackRequestModel.exists({ ...filter, status: { $in: closed } })) {
            waiting++;
            continue;
        }
        eligible++;
        if (apply) {
            await scrubClosedBookings({ ...filter, _id: filter._id });
            await AccountRetentionTask_js_1.AccountRetentionTaskModel.deleteOne({ _id: task._id, reason: 'FULFILLMENT' });
        }
    }
    return { eligible, waiting, applied: apply };
}
//# sourceMappingURL=eraseCustomerAccount.js.map