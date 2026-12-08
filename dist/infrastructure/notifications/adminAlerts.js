"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.partnerCredentialsEmail = exports.partnerAssignmentEmail = exports.customerPayoutInvoiceEmail = exports.payoutCompletedAdminAlert = exports.customerOrderInvoiceEmail = exports.customerEnquiryConfirmationEmail = exports.customerPickupConfirmationEmail = exports.customerDoorstepCheckDetailsEmail = exports.customerDoorstepInvoiceEmail = exports.customerCollectedInvoiceEmail = exports.doorstepFinalizedInvoiceAdminAlert = exports.doorstepCheckAlert = exports.saleInvoiceNumber = exports.newEnquiryAlert = exports.newBuyOrderAlert = exports.newPickupRequestAlert = void 0;
exports.buildBuybackInvoicePdfAttachment = buildBuybackInvoicePdfAttachment;
/**
 * The emails the Genie team gets when a customer sends us something: a pickup booking (website or
 * app), a Buy-store order (app) or a support enquiry. Sent to ADMIN_NOTIFY_EMAILS.
 */
const index_js_1 = require("../../config/index.js");
const invoicePdf_js_1 = require("./invoicePdf.js");
// Written out by hand: Node's own date formatting differs between versions
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const IST_OFFSET_MS = 330 * 60 * 1000;
const rupees = (n) => {
    const v = Number(n);
    return Number.isFinite(v) ? `₹${Math.round(v).toLocaleString('en-IN')}` : undefined;
};
/** "16 Nov 2026, 1:50 pm" in India time */
const submittedAt = (when = new Date()) => {
    const d = new Date(when.getTime() + IST_OFFSET_MS);
    const h = d.getUTCHours();
    const minutes = String(d.getUTCMinutes()).padStart(2, '0');
    return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${h % 12 || 12}:${minutes} ${h < 12 ? 'am' : 'pm'}`;
};
/** "9845012345" -> "+91 98450 12345" with a tap-to-call link; anything else as given. */
const phoneField = (label, raw) => {
    const digits = String(raw ?? '').replace(/\D/g, '');
    const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
    if (/^[6-9]\d{9}$/.test(ten))
        return { label, value: `+91 ${ten.slice(0, 5)} ${ten.slice(5)}`, href: `tel:+91${ten}` };
    return { label, value: raw && raw !== 'N/A' ? raw : undefined };
};
const emailField = (label, email) => email ? { label, value: email, href: `mailto:${email}` } : { label, value: undefined };
const deviceName = (brand, model) => {
    const b = (brand || '').trim();
    const m = (model || '').trim();
    return b && !m.toLowerCase().startsWith(b.toLowerCase()) ? `${b} ${m}` : m || b;
};
/** "2026-11-12" -> "Thu, 12 Nov 2026"; free text (e.g. a slot) as given. */
const pickupDay = (raw) => {
    if (!raw)
        return undefined;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
    if (!m)
        return raw;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return Number.isNaN(d.getTime()) ? raw : `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
const payout = (p) => {
    if (!p?.method)
        return undefined;
    if (p.method === 'UPI')
        return p.upiId ? `UPI · ${p.upiId}` : 'UPI';
    if (p.method === 'BANK_TRANSFER') {
        const acct = p.accountNumber ? `account ending ${String(p.accountNumber).slice(-4)}` : '';
        return ['Bank transfer', [p.bankName, acct].filter(Boolean).join(', '), p.ifscCode ? `IFSC ${p.ifscCode}` : '']
            .filter(Boolean)
            .join(' · ');
    }
    if (p.method === 'INSTANT_CASH')
        return 'Cash at pickup';
    return String(p.method);
};
/** Customer's own answers, as the website sends them: "Screen: No spot, Minor scratches". */
const conditionSummary = (declared) => {
    const summary = Array.isArray(declared?.summary) ? declared.summary : [];
    const lines = summary
        .map((s) => {
        const items = Array.isArray(s?.items) ? s.items.filter(Boolean).join(', ') : '';
        return s?.title && items ? `${s.title}: ${items}` : null;
    })
        .filter(Boolean);
    return lines.length ? lines.join('\n') : undefined;
};
const formatPickupAddress = (addr) => {
    const a = addr || {};
    const text = [
        a.street,
        a.area,
        a.landmark ? `Landmark: ${a.landmark}` : null,
        [a.city, a.state].filter(Boolean).join(', ') + (a.pincode ? ` - ${a.pincode}` : ''),
    ]
        .filter((v) => v && String(v).trim())
        .join('\n');
    return text || undefined;
};
const newPickupRequestAlert = (r) => {
    const device = deviceName(r.deviceDetails?.brandName, r.deviceDetails?.modelName);
    const storage = r.deviceDetails?.storageCapacity;
    const amount = rupees(r.indicativeEstimate?.estimatedAmount);
    const address = formatPickupAddress(r.pickupAddress);
    const when = [pickupDay(r.scheduledPickupDate), r.preferredTimeWindow].filter(Boolean);
    const uniqueWhen = when.filter((v, i) => when.indexOf(v) === i).join(' · ');
    return {
        badge: 'NEW PICKUP',
        highlight: {
            label: 'Request Number',
            value: r.requestNumber,
            accentLabel: 'Quoted Price',
            accentValue: amount,
        },
        subject: `New pickup request ${r.requestNumber}: ${device}${storage ? ` (${storage})` : ''}${amount ? ` · ${amount}` : ''}`,
        intro: 'A new pickup request has been submitted. Details below.',
        replyTo: r.customerDetails?.email,
        fields: [
            { label: 'Request number', value: r.requestNumber },
            { label: 'Full name', value: r.customerDetails?.fullName },
            phoneField('Phone', r.customerDetails?.phone),
            phoneField('Alternative phone', r.customerDetails?.alternatePhone),
            emailField('Email', r.customerDetails?.email),
            { label: 'Device', value: [device, storage].filter(Boolean).join(' · ') },
            { label: 'Quoted price', value: amount },
            { label: 'Condition', value: conditionSummary(r.declaredCondition) },
            { label: 'Pickup address', value: address },
            { label: 'Pickup date', value: uniqueWhen },
            { label: 'Payout', value: payout(r.payoutDetails) },
            { label: 'Photos', value: Array.isArray(r.photoUrls) && r.photoUrls.length ? `${r.photoUrls.length} uploaded` : undefined },
            { label: 'Submitted on', value: submittedAt(r.createdAt ? new Date(r.createdAt) : undefined) },
        ],
        link: r._id ? { label: 'Open request in admin', url: `${index_js_1.config.adminAlerts.adminUrl}/requests/${r._id}` } : undefined,
    };
};
exports.newPickupRequestAlert = newPickupRequestAlert;
const newBuyOrderAlert = (o) => {
    const product = o.productName || deviceName(o.brand, '');
    const total = rupees(o.totalAmount);
    return {
        badge: 'NEW BUY ORDER',
        highlight: {
            label: 'Order Number',
            value: o.orderNumber,
            accentLabel: 'Order Total',
            accentValue: total,
        },
        subject: `New Buy order ${o.orderNumber}: ${product}${total ? ` · ${total}` : ''}`,
        intro: 'A customer has placed an order in the Buy store. Details below.',
        replyTo: o.customerEmail,
        fields: [
            { label: 'Order number', value: o.orderNumber },
            { label: 'Invoice number', value: o.invoiceNumber },
            { label: 'Full name', value: o.customerName },
            phoneField('Phone', o.customerPhone),
            emailField('Email', o.customerEmail),
            { label: 'Product', value: product },
            { label: 'Details', value: [o.storage, o.color, o.grade].filter(Boolean).join(' · ') },
            { label: 'Quantity', value: o.quantity },
            { label: 'Total', value: total },
            { label: 'Payment', value: o.paymentMethod },
            { label: 'Delivery address', value: [o.shippingAddress, o.addressTag ? `(${o.addressTag})` : ''].filter(Boolean).join(' ') },
            { label: 'Submitted on', value: submittedAt(o.createdAt ? new Date(o.createdAt) : undefined) },
        ],
        link: { label: 'Open orders in admin', url: `${index_js_1.config.adminAlerts.adminUrl}/invoices` },
    };
};
exports.newBuyOrderAlert = newBuyOrderAlert;
const newEnquiryAlert = (e) => ({
    badge: 'NEW ENQUIRY',
    highlight: {
        label: 'Ticket Number',
        value: e.ticketNumber,
    },
    subject: `New enquiry ${e.ticketNumber}: ${e.subject}`,
    intro: 'A new enquiry has been submitted on the website. Details below.',
    replyTo: e.email,
    fields: [
        { label: 'Ticket number', value: e.ticketNumber },
        { label: 'Full name', value: e.name },
        emailField('Email', e.email),
        phoneField('Phone', e.phone),
        { label: 'Subject', value: e.subject },
        { label: 'Message', value: e.message },
        { label: 'Submitted on', value: submittedAt(e.createdAt ? new Date(e.createdAt) : undefined) },
    ],
    link: { label: 'Open enquiries in admin', url: `${index_js_1.config.adminAlerts.adminUrl}/enquiries` },
});
exports.newEnquiryAlert = newEnquiryAlert;
const OUTCOME_LABELS = {
    AGREED: 'Customer agreed to the price',
    DECLINED: 'Customer declined the price',
    NOT_BUYABLE: 'Device could not be bought',
};
const changeLines = (check) => Array.isArray(check?.changes) && check.changes.length
    ? check.changes
        .map((c) => `${c.component}: ${c.difference < 0 ? '−' : '+'}${rupees(Math.abs(c.difference))}`)
        .join('\n')
    : undefined;
const saleInvoiceNumber = (requestNumber) => {
    const clean = String(requestNumber || '').replace(/^(GENIE|REV)-/i, '');
    return clean ? `GENIE-INV-${clean}` : 'GENIE-INV';
};
exports.saleInvoiceNumber = saleInvoiceNumber;
const LABEL_ENUM = {
    NO_SPOT: 'No spots',
    MINOR_SPOTS: 'Minor spots',
    MAJOR_SPOTS_OR_LINES: 'Major spots / lines',
    NO_SCRATCH: 'No scratches',
    MINOR_SCRATCHES: 'Minor scratches',
    HEAVY_SCRATCHES: 'Heavy scratches',
    CRACKED_GLASS: 'Cracked or broken glass',
    NO_DEFECTS: 'No defects',
    BACK_PANEL_BROKEN: 'Back panel broken',
    MINOR_DENT_OR_SCRATCHES: 'Minor dent / scratches',
    HEAVY_DENT: 'Heavy dent',
    BENT_OR_BROKEN: 'Bent or broken frame',
    BELOW_3_MONTHS: 'Below 3 months',
    '3_TO_6_MONTHS': '3–6 months',
    '6_TO_11_MONTHS': '6–11 months',
    ABOVE_11_MONTHS: 'Above 11 months',
};
const HARDWARE_FAULT_LABELS = {
    batteryHealthBelow83: 'Battery health < 83%',
    frontCameraNotWorking: 'Front camera issue',
    backCameraNotWorking: 'Back camera issue',
    cameraGlassBroken: 'Camera glass broken',
    networkProblem: 'Network issue',
    chargingPortNotWorking: 'Charging port issue',
    wifiOrBluetoothNotWorking: 'Wi-Fi / Bluetooth issue',
    earSpeakerNotWorking: 'Ear speaker issue',
    microphoneNotWorking: 'Microphone issue',
    biometricsNotWorking: 'Fingerprint / Face ID issue',
    powerButtonNotWorking: 'Power button issue',
    volumeButtonNotWorking: 'Volume button issue',
    vibratorNotWorking: 'Vibrator issue',
    proximitySensorNotWorking: 'Proximity sensor issue',
};
const formatEnum = (v) => (v ? LABEL_ENUM[v] || v.replace(/_/g, ' ').toLowerCase() : undefined);
/** Human-readable summary of all condition answers the collecting partner entered. */
const formatCheckedCondition = (c) => {
    if (!c || typeof c !== 'object')
        return undefined;
    const lines = [];
    const bq = c.basicQuestions || {};
    if (bq.isPhoneWorking === false) {
        lines.push('Power / Basic: Does not switch on');
        return lines.join('\n');
    }
    const basics = [
        bq.isPhoneWorking !== undefined ? `Powers on: ${bq.isPhoneWorking ? 'Yes' : 'No'}` : null,
        bq.isTouchscreenWorking !== undefined ? `Touch working: ${bq.isTouchscreenWorking ? 'Yes' : 'No'}` : null,
        bq.isDisplayOriginal !== undefined ? `Display original: ${bq.isDisplayOriginal ? 'Yes' : 'No'}` : null,
    ].filter(Boolean);
    if (basics.length)
        lines.push(basics.join(' · '));
    if (c.screenDisplayCondition)
        lines.push(`Screen display: ${formatEnum(c.screenDisplayCondition)}`);
    if (c.touchGlassCondition)
        lines.push(`Touch glass: ${formatEnum(c.touchGlassCondition)}`);
    if (c.backPanelCondition)
        lines.push(`Back panel: ${formatEnum(c.backPanelCondition)}`);
    if (c.sidePanelCondition)
        lines.push(`Side frame: ${formatEnum(c.sidePanelCondition)}`);
    const faults = Object.entries(c.hardwareFaults || {})
        .filter(([, active]) => Boolean(active))
        .map(([key]) => HARDWARE_FAULT_LABELS[key] || key);
    if (faults.length)
        lines.push(`Hardware faults: ${faults.join(', ')}`);
    const accessories = [
        c.hasOriginalCharger ? 'Original charger' : null,
        c.hasOriginalBox ? 'Original box' : null,
        c.hasValidBill ? 'Valid bill' : null,
        bq.hasValidWarranty ? 'Valid warranty' : null,
        c.deviceAge ? `Age: ${formatEnum(c.deviceAge)}` : null,
    ].filter(Boolean);
    if (accessories.length)
        lines.push(`Extras / Docs: ${accessories.join(' · ')}`);
    return lines.length ? lines.join('\n') : undefined;
};
const formatCheckedBreakdown = (breakdown) => Array.isArray(breakdown) && breakdown.length
    ? breakdown
        .map((b) => {
        const adj = Number(b.adjustment) || 0;
        const amount = adj < 0 ? `−${rupees(-adj)}` : adj > 0 ? `+${rupees(adj)}` : '₹0';
        const desc = b.description ? ` (${b.description})` : '';
        return `${b.component}${desc}: ${amount}`;
    })
        .join('\n')
    : undefined;
const storageSummary = (check) => {
    const booked = check?.device?.bookedStorage;
    const checked = check?.device?.checkedStorage;
    if (booked && checked && booked !== checked)
        return `${checked} (booked ${booked})`;
    return checked || booked;
};
const photoSummary = (photoUrls) => Array.isArray(photoUrls) && photoUrls.length
    ? `${photoUrls.length} uploaded\n${photoUrls.slice(0, 5).join('\n')}`
    : undefined;
/** A pickup partner's check at the door changed the price, or the pickup didn't go ahead. */
const doorstepCheckAlert = (check, r) => {
    const device = deviceName(check.device?.brandName, check.device?.modelName);
    const diff = Number(check.difference) || 0;
    const change = diff < 0 ? `reduced by ${rupees(-diff)}` : diff > 0 ? `raised by ${rupees(diff)}` : 'unchanged';
    const changes = changeLines(check);
    return {
        badge: diff < 0 ? 'PRICE REDUCED' : check.outcome !== 'AGREED' ? 'NOT COLLECTED' : 'PRICE ADJUSTED',
        highlight: {
            label: 'Request Number',
            value: check.requestNumber,
            accentLabel: 'Checked Price',
            accentValue: rupees(check.finalAmount),
        },
        subject: `Doorstep check ${check.requestNumber}: price ${change} by ${check.partnerName}`,
        intro: diff < 0
            ? 'A pickup partner lowered the price at the door. Details below.'
            : check.outcome !== 'AGREED'
                ? 'A pickup partner checked a device but the pickup did not go ahead. Details below.'
                : 'A pickup partner changed the price at the door. Details below.',
        fields: [
            { label: 'Request number', value: check.requestNumber },
            { label: 'Partner', value: [check.partnerName, check.partnerCode].filter(Boolean).join(' · ') },
            { label: 'Customer', value: r?.customerDetails?.fullName },
            { label: 'Device', value: [device, storageSummary(check)].filter(Boolean).join(' · ') },
            { label: 'Quoted price', value: rupees(check.quotedAmount) },
            { label: 'Final price', value: rupees(check.finalAmount) },
            { label: 'What changed', value: changes || undefined },
            { label: 'Partner entered condition', value: formatCheckedCondition(check.checkedCondition) },
            { label: 'Checked price breakdown', value: formatCheckedBreakdown(check.checkedBreakdown) },
            { label: 'Result', value: [OUTCOME_LABELS[check.outcome] || check.outcome, check.notBuyableReason].filter(Boolean).join(': ') },
            { label: 'IMEI / serial', value: check.imei },
            { label: 'Partner notes', value: check.notes },
            { label: 'Photos', value: photoSummary(check.photoUrls) },
            { label: 'Checked on', value: submittedAt(check.createdAt ? new Date(check.createdAt) : undefined) },
        ],
        link: r?._id ? { label: 'Open request in admin', url: `${index_js_1.config.adminAlerts.adminUrl}/requests/${r._id}` } : undefined,
    };
};
exports.doorstepCheckAlert = doorstepCheckAlert;
/** Invoice / deal-closed alert sent to the Genie team when a partner closes the deal at the door. */
const doorstepFinalizedInvoiceAdminAlert = (check, r) => {
    const device = deviceName(check.device?.brandName, check.device?.modelName);
    const invoiceNo = (0, exports.saleInvoiceNumber)(check.requestNumber);
    const diff = Number(check.difference) || 0;
    const priceNote = diff === 0 ? 'Unchanged' : diff < 0 ? `Reduced by ${rupees(-diff)}` : `Raised by ${rupees(diff)}`;
    return {
        badge: 'DEAL CLOSED BY PARTNER',
        highlight: {
            label: 'Invoice Number',
            value: invoiceNo,
            accentLabel: 'Finalized Amount',
            accentValue: rupees(check.finalAmount),
        },
        subject: `Deal closed by partner ${invoiceNo} (${check.requestNumber}): ${device} · ${rupees(check.finalAmount)}`,
        intro: 'A pickup partner has closed the deal at the doorstep (status: Received by Partner). Verify and mark as Collected in Admin to send the final invoice to the customer.',
        replyTo: r?.customerDetails?.email || undefined,
        fields: [
            { label: 'Invoice number', value: invoiceNo },
            { label: 'Request number', value: check.requestNumber },
            { label: 'Partner', value: [check.partnerName, check.partnerCode].filter(Boolean).join(' · ') },
            { label: 'Seller', value: r?.customerDetails?.fullName },
            phoneField('Phone', r?.customerDetails?.phone),
            emailField('Email', r?.customerDetails?.email),
            { label: 'Pickup address', value: formatPickupAddress(r?.pickupAddress) },
            { label: 'Device', value: [device, storageSummary(check)].filter(Boolean).join(' · ') },
            { label: 'IMEI / serial', value: check.imei },
            { label: 'Quoted price', value: rupees(check.quotedAmount) },
            { label: 'Price adjustment', value: priceNote },
            { label: 'What changed', value: changeLines(check) },
            { label: 'Partner entered condition', value: formatCheckedCondition(check.checkedCondition) },
            { label: 'Checked price breakdown', value: formatCheckedBreakdown(check.checkedBreakdown) },
            { label: 'Finalized amount', value: rupees(check.finalAmount) },
            { label: 'Payout', value: payout(r?.payoutDetails) },
            { label: 'Partner notes', value: check.notes },
            { label: 'Photos', value: photoSummary(check.photoUrls) },
            { label: 'Finalized on', value: submittedAt(check.createdAt ? new Date(check.createdAt) : undefined) },
        ],
        link: r?._id ? { label: 'Open request in admin', url: `${index_js_1.config.adminAlerts.adminUrl}/requests/${r._id}` } : undefined,
    };
};
exports.doorstepFinalizedInvoiceAdminAlert = doorstepFinalizedInvoiceAdminAlert;
/** Verified collection invoice sent to the customer when admin marks a pickup as Collected without a partner doorstep check. */
const customerCollectedInvoiceEmail = (r) => {
    const device = deviceName(r?.deviceDetails?.brandName, r?.deviceDetails?.modelName);
    const storage = r?.deviceDetails?.storageCapacity;
    const invoiceNo = (0, exports.saleInvoiceNumber)(r?.requestNumber);
    const amount = r?.doorstepCheck?.finalAmount ?? r?.indicativeEstimate?.estimatedAmount;
    const sellerName = r?.customerDetails?.fullName?.trim();
    const displayDevice = [device, storage].filter(Boolean).join(' ');
    return {
        badge: 'INVOICE READY · PDF',
        highlight: {
            label: 'Invoice Number',
            value: invoiceNo,
            accentLabel: 'Finalized Payout',
            accentValue: rupees(amount),
        },
        greeting: sellerName ? `Hi ${sellerName},` : 'Hello,',
        subject: `Your Genie invoice ${invoiceNo} (${r?.requestNumber || ''}): ${device} · ${rupees(amount)}`.trim(),
        intro: `Thank you for selling your ${displayDevice || 'device'} with Genie! Your device collection has been verified, and your official invoice (${invoiceNo}) is attached as a PDF below.`,
        replyTo: index_js_1.config.email.supportEmail,
        fields: [
            { label: 'Invoice number', value: invoiceNo },
            { label: 'Request number', value: r?.requestNumber },
            { label: 'Device', value: [device, storage].filter(Boolean).join(' · ') },
            { label: 'Finalized payout amount', value: rupees(amount) },
            { label: 'Payout method', value: payout(r?.payoutDetails) },
            emailField('Need help? Support', index_js_1.config.email.supportEmail),
        ],
        link: r?.requestNumber
            ? { label: 'Track pickup status', url: `${index_js_1.config.adminAlerts.webUrl}/track?id=${encodeURIComponent(r.requestNumber)}` }
            : undefined,
        footer: `Thank you for choosing Genie! · Support: ${index_js_1.config.email.supportEmail}`,
    };
};
exports.customerCollectedInvoiceEmail = customerCollectedInvoiceEmail;
/** Finalized transaction invoice sent to the customer (seller) once admin verifies & marks Collected. */
const customerDoorstepInvoiceEmail = (check, r) => {
    const device = deviceName(check.device?.brandName, check.device?.modelName);
    const invoiceNo = (0, exports.saleInvoiceNumber)(check.requestNumber);
    const sellerName = r?.customerDetails?.fullName?.trim();
    const displayDevice = [device, check.device?.checkedStorage].filter(Boolean).join(' ');
    return {
        badge: 'INVOICE READY · PDF',
        highlight: {
            label: 'Invoice Number',
            value: invoiceNo,
            accentLabel: 'Finalized Payout',
            accentValue: rupees(check.finalAmount),
        },
        greeting: sellerName ? `Hi ${sellerName},` : 'Hello,',
        subject: `Your Genie invoice ${invoiceNo} (${check.requestNumber}): ${device} · ${rupees(check.finalAmount)}`,
        intro: `Thank you for selling your ${displayDevice || 'device'} with Genie! Your pickup has been verified and collected, and your official invoice (${invoiceNo}) is attached as a PDF below.`,
        replyTo: index_js_1.config.email.supportEmail,
        fields: [
            { label: 'Invoice number', value: invoiceNo },
            { label: 'Request number', value: check.requestNumber },
            { label: 'Device', value: [device, check.device?.checkedStorage].filter(Boolean).join(' · ') },
            { label: 'Finalized payout amount', value: rupees(check.finalAmount) },
            { label: 'Payout method', value: payout(r?.payoutDetails) },
            emailField('Need help? Support', index_js_1.config.email.supportEmail),
        ],
        link: check.requestNumber
            ? { label: 'Track pickup status', url: `${index_js_1.config.adminAlerts.webUrl}/track?id=${encodeURIComponent(check.requestNumber)}` }
            : undefined,
        footer: `Thank you for choosing Genie! · Support: ${index_js_1.config.email.supportEmail}`,
    };
};
exports.customerDoorstepInvoiceEmail = customerDoorstepInvoiceEmail;
/** Full doorstep verification confirmation email sent to the customer right when the delivery partner submits the check. */
const customerDoorstepCheckDetailsEmail = (check, r) => {
    const device = deviceName(check.device?.brandName, check.device?.modelName);
    const sellerName = r?.customerDetails?.fullName?.trim();
    const isAgreed = check.outcome === 'AGREED';
    const invoiceNo = isAgreed ? (0, exports.saleInvoiceNumber)(check.requestNumber) : undefined;
    const diff = Number(check.difference) || 0;
    const priceNote = diff === 0 ? 'Unchanged' : diff < 0 ? `Reduced by ${rupees(-diff)}` : `Raised by ${rupees(diff)}`;
    const partnerLabel = [check.partnerName, check.partnerCode].filter(Boolean).join(' · ');
    return {
        badge: isAgreed ? 'DOORSTEP VERIFIED' : check.outcome === 'DECLINED' ? 'OFFER DECLINED' : 'PICKUP CANCELLED',
        highlight: {
            label: isAgreed ? 'Booking & Invoice Reference' : 'Booking Reference',
            value: invoiceNo ? `${check.requestNumber} · ${invoiceNo}` : check.requestNumber,
            accentLabel: isAgreed ? 'Confirmed Amount' : 'Checked Quote',
            accentValue: rupees(check.finalAmount),
        },
        greeting: sellerName ? `Hi ${sellerName},` : 'Hello,',
        subject: isAgreed
            ? `Doorstep verification confirmed ${check.requestNumber}: ${device} · ${rupees(check.finalAmount)}`
            : `Doorstep verification update ${check.requestNumber}: ${device} (${OUTCOME_LABELS[check.outcome] || check.outcome})`,
        intro: isAgreed
            ? `Our pickup partner (${check.partnerName}) has completed your doorstep device verification for ${device}. All verification details and your provisional invoice (${invoiceNo}) are attached below.`
            : `Our pickup partner (${check.partnerName}) has recorded the doorstep check for ${device}. A complete summary of the inspection is below.`,
        replyTo: index_js_1.config.email.supportEmail,
        fields: [
            { label: 'Request number', value: check.requestNumber },
            ...(invoiceNo ? [{ label: 'Invoice number', value: invoiceNo }] : []),
            { label: 'Pickup partner', value: partnerLabel },
            { label: 'Customer name', value: r?.customerDetails?.fullName },
            phoneField('Phone', r?.customerDetails?.phone),
            phoneField('Alternative phone', r?.customerDetails?.alternatePhone),
            { label: 'Pickup address', value: formatPickupAddress(r?.pickupAddress) },
            { label: 'Device', value: [device, storageSummary(check)].filter(Boolean).join(' · ') },
            { label: 'IMEI / serial', value: check.imei },
            { label: 'Quoted price', value: rupees(check.quotedAmount) },
            { label: 'Final verified price', value: rupees(check.finalAmount) },
            { label: 'Price adjustment', value: priceNote },
            { label: 'What changed', value: changeLines(check) },
            { label: 'Checked condition', value: formatCheckedCondition(check.checkedCondition) },
            { label: 'Checked price breakdown', value: formatCheckedBreakdown(check.checkedBreakdown) },
            { label: 'Verification result', value: [OUTCOME_LABELS[check.outcome] || check.outcome, check.notBuyableReason].filter(Boolean).join(': ') },
            { label: 'Payout method', value: payout(r?.payoutDetails) },
            { label: 'Partner notes', value: check.notes },
            { label: 'Verified on', value: submittedAt(check.createdAt ? new Date(check.createdAt) : undefined) },
            emailField('Support email', index_js_1.config.email.supportEmail),
        ],
        link: check.requestNumber
            ? { label: 'Track pickup status', url: `${index_js_1.config.adminAlerts.webUrl}/track?id=${encodeURIComponent(check.requestNumber)}` }
            : undefined,
        footer: `Sent by Genie · Support: ${index_js_1.config.email.supportEmail}`,
    };
};
exports.customerDoorstepCheckDetailsEmail = customerDoorstepCheckDetailsEmail;
/** Generates a PDF attachment for a customer collection / payout invoice email. */
async function buildBuybackInvoicePdfAttachment(r, check, payment) {
    const requestNumber = check?.requestNumber || r?.requestNumber || '';
    const invoiceNumber = (0, exports.saleInvoiceNumber)(requestNumber);
    const device = deviceName(check?.device?.brandName || r?.deviceDetails?.brandName, check?.device?.modelName || r?.deviceDetails?.modelName);
    const storage = check?.device?.checkedStorage || r?.deviceDetails?.storageCapacity;
    const finalAmount = payment?.amount ??
        check?.finalAmount ??
        r?.doorstepCheck?.finalAmount ??
        r?.indicativeEstimate?.estimatedAmount ??
        0;
    const partnerLabel = check
        ? [check.partnerName, check.partnerCode].filter(Boolean).join(' · ')
        : r?.doorstepCheck?.partnerName || r?.assignedCollector?.staffName;
    const content = await (0, invoicePdf_js_1.generateBuybackInvoicePdf)({
        invoiceNumber,
        requestNumber,
        customerName: r?.customerDetails?.fullName,
        customerPhone: r?.customerDetails?.phone,
        customerEmail: r?.customerDetails?.email,
        pickupAddress: formatPickupAddress(r?.pickupAddress),
        deviceLabel: [device, storage].filter(Boolean).join(' · ') || 'Smartphone',
        imei: check?.imei || r?.deviceDetails?.imeiOrSerial,
        quotedAmount: check?.quotedAmount ?? r?.indicativeEstimate?.estimatedAmount,
        finalAmount,
        changes: Array.isArray(check?.changes) ? check.changes : undefined,
        payoutSummary: payout(r?.payoutDetails),
        partnerLabel,
        paymentReference: payment?.paymentReference,
        issuedAt: payment?.paidAt ? new Date(payment.paidAt) : new Date(),
    });
    return {
        filename: `${invoiceNumber}.pdf`,
        content,
        contentType: 'application/pdf',
    };
}
/** Booking confirmation email sent to the customer when submitting a pickup request. */
const customerPickupConfirmationEmail = (r) => {
    const device = deviceName(r.deviceDetails?.brandName, r.deviceDetails?.modelName);
    const storage = r.deviceDetails?.storageCapacity;
    const amount = rupees(r.indicativeEstimate?.estimatedAmount);
    const address = formatPickupAddress(r.pickupAddress);
    const when = [pickupDay(r.scheduledPickupDate), r.preferredTimeWindow].filter(Boolean);
    const uniqueWhen = when.filter((v, i) => when.indexOf(v) === i).join(' · ');
    const name = r.customerDetails?.fullName?.trim();
    return {
        badge: 'PICKUP BOOKED',
        highlight: {
            label: 'Booking Reference',
            value: r.requestNumber,
            accentLabel: 'Estimated Payout',
            accentValue: amount,
        },
        greeting: name ? `Hi ${name},` : 'Hello,',
        subject: `Pickup booking confirmed ${r.requestNumber}: ${device}${storage ? ` (${storage})` : ''}${amount ? ` · ${amount}` : ''}`,
        intro: 'Thank you for booking a free doorstep pickup with Genie. Your booking number and pickup details are below — once our pickup partner confirms verification at your doorstep, all updated details will also be emailed to you.',
        replyTo: index_js_1.config.email.supportEmail,
        fields: [
            { label: 'Request number', value: r.requestNumber },
            { label: 'Device', value: [device, storage].filter(Boolean).join(' · ') },
            { label: 'Indicative valuation', value: amount },
            phoneField('Phone', r.customerDetails?.phone),
            phoneField('Alternative phone', r.customerDetails?.alternatePhone),
            { label: 'Pickup schedule', value: uniqueWhen },
            { label: 'Pickup address', value: address },
            { label: 'Payout preference', value: payout(r.payoutDetails) },
            { label: 'Submitted on', value: submittedAt(r.createdAt ? new Date(r.createdAt) : undefined) },
            emailField('Support email', index_js_1.config.email.supportEmail),
        ],
        link: r.requestNumber
            ? { label: 'Track pickup status', url: `${index_js_1.config.adminAlerts.webUrl}/track?id=${encodeURIComponent(r.requestNumber)}` }
            : undefined,
        footer: `Sent by Genie · Support: ${index_js_1.config.email.supportEmail}`,
    };
};
exports.customerPickupConfirmationEmail = customerPickupConfirmationEmail;
/** Confirmation email sent to the customer after submitting an enquiry form. */
const customerEnquiryConfirmationEmail = (e) => {
    const name = e.name?.trim();
    return {
        badge: 'ENQUIRY RECEIVED',
        highlight: {
            label: 'Ticket Number',
            value: e.ticketNumber,
        },
        greeting: name ? `Hi ${name},` : 'Hello,',
        subject: `We received your enquiry ${e.ticketNumber}: ${e.subject}`,
        intro: 'Thank you for contacting Genie! Our team has received your enquiry and will respond shortly.',
        replyTo: index_js_1.config.email.supportEmail,
        fields: [
            { label: 'Ticket number', value: e.ticketNumber },
            { label: 'Subject', value: e.subject },
            { label: 'Message', value: e.message },
            { label: 'Submitted on', value: submittedAt(e.createdAt ? new Date(e.createdAt) : undefined) },
            emailField('Support email', index_js_1.config.email.supportEmail),
        ],
        footer: `Sent by Genie · Support: ${index_js_1.config.email.supportEmail}`,
    };
};
exports.customerEnquiryConfirmationEmail = customerEnquiryConfirmationEmail;
/** Order & tax invoice email sent to the customer after placing a Buy-store order. */
const customerOrderInvoiceEmail = (o) => {
    const product = o.productName || deviceName(o.brand, '');
    const total = rupees(o.totalAmount);
    const name = o.customerName?.trim();
    return {
        badge: 'ORDER CONFIRMED',
        highlight: {
            label: 'Invoice Number',
            value: o.invoiceNumber,
            accentLabel: 'Total Amount',
            accentValue: total,
        },
        greeting: name ? `Hi ${name},` : 'Hello,',
        subject: `Order invoice ${o.invoiceNumber} (${o.orderNumber}): ${product}${total ? ` · ${total}` : ''}`,
        intro: 'Thank you for ordering with Genie! Here is your order confirmation and invoice summary.',
        replyTo: index_js_1.config.email.supportEmail,
        fields: [
            { label: 'Invoice number', value: o.invoiceNumber },
            { label: 'Order number', value: o.orderNumber },
            { label: 'Product', value: product },
            { label: 'Details', value: [o.storage, o.color, o.grade].filter(Boolean).join(' · ') },
            { label: 'Quantity', value: o.quantity },
            { label: 'Unit price', value: rupees(o.unitPrice) },
            { label: 'Total amount', value: total },
            { label: 'Payment method', value: o.paymentMethod },
            { label: 'Delivery address', value: [o.shippingAddress, o.addressTag ? `(${o.addressTag})` : ''].filter(Boolean).join(' ') },
            { label: 'Status', value: o.status || 'CONFIRMED' },
            { label: 'Order date', value: submittedAt(o.createdAt ? new Date(o.createdAt) : undefined) },
            emailField('Support email', index_js_1.config.email.supportEmail),
        ],
        footer: `Sent by Genie · Support: ${index_js_1.config.email.supportEmail}`,
    };
};
exports.customerOrderInvoiceEmail = customerOrderInvoiceEmail;
/** Payout completion invoice sent to the Genie team when admin records payment. */
const payoutCompletedAdminAlert = (payment, r) => {
    const device = deviceName(r?.deviceDetails?.brandName, r?.deviceDetails?.modelName);
    const amount = rupees(payment.amount);
    return {
        badge: 'PAYOUT INVOICE',
        highlight: {
            label: 'Request Number',
            value: r?.requestNumber,
            accentLabel: 'Paid Amount',
            accentValue: amount,
        },
        subject: `Payout invoice ${r?.requestNumber || ''}: ${device} · ${amount}`.trim(),
        intro: 'Payment for a completed device buyback has been recorded. Receipt details below.',
        replyTo: r?.customerDetails?.email || undefined,
        fields: [
            { label: 'Invoice / reference', value: payment.paymentReference },
            { label: 'Request number', value: r?.requestNumber },
            { label: 'Seller', value: r?.customerDetails?.fullName },
            phoneField('Phone', r?.customerDetails?.phone),
            emailField('Email', r?.customerDetails?.email),
            { label: 'Device', value: [device, r?.deviceDetails?.storageCapacity].filter(Boolean).join(' · ') },
            { label: 'Paid amount', value: amount },
            { label: 'Payment method', value: payment.paymentMethod },
            { label: 'Recorded by', value: payment.recordedByAdminName },
            { label: 'Paid on', value: submittedAt(payment.paidAt ? new Date(payment.paidAt) : undefined) },
        ],
        link: r?._id ? { label: 'Open request in admin', url: `${index_js_1.config.adminAlerts.adminUrl}/requests/${r._id}` } : undefined,
    };
};
exports.payoutCompletedAdminAlert = payoutCompletedAdminAlert;
/** Payout receipt invoice sent to the customer when payment completes. */
const customerPayoutInvoiceEmail = (payment, r) => {
    const device = deviceName(r?.deviceDetails?.brandName, r?.deviceDetails?.modelName);
    const amount = rupees(payment.amount);
    const name = r?.customerDetails?.fullName?.trim();
    const invoiceNo = (0, exports.saleInvoiceNumber)(r?.requestNumber);
    return {
        badge: 'PAID · PDF ATTACHED',
        highlight: {
            label: 'Invoice Number',
            value: invoiceNo,
            accentLabel: 'Amount Paid',
            accentValue: amount,
        },
        greeting: name ? `Hi ${name},` : 'Hello,',
        subject: `Payment receipt ${r?.requestNumber || ''}: ${amount} paid for ${device}`.trim(),
        intro: `Thank you for choosing Genie! Your payout of ${amount || 'the finalized amount'} for your ${device || 'device'} has been completed. Please find your official invoice (${invoiceNo}) attached as a PDF below.`,
        replyTo: index_js_1.config.email.supportEmail,
        fields: [
            { label: 'Payment reference', value: payment.paymentReference },
            { label: 'Request number', value: r?.requestNumber },
            { label: 'Device', value: [device, r?.deviceDetails?.storageCapacity].filter(Boolean).join(' · ') },
            { label: 'Amount paid', value: amount },
            { label: 'Payment method', value: payment.paymentMethod },
            { label: 'Paid on', value: submittedAt(payment.paidAt ? new Date(payment.paidAt) : undefined) },
            emailField('Support email', index_js_1.config.email.supportEmail),
        ],
        link: r?.requestNumber
            ? { label: 'Track pickup status', url: `${index_js_1.config.adminAlerts.webUrl}/track?id=${encodeURIComponent(r.requestNumber)}` }
            : undefined,
        footer: `Sent by Genie · Support: ${index_js_1.config.email.supportEmail}`,
    };
};
exports.customerPayoutInvoiceEmail = customerPayoutInvoiceEmail;
/** Assignment notification sent to a pickup partner when Admin assigns a collection to them. */
const partnerAssignmentEmail = (employee, r, opts) => {
    const device = deviceName(r?.deviceDetails?.brandName, r?.deviceDetails?.modelName);
    const storage = r?.deviceDetails?.storageCapacity;
    const amount = rupees(r?.indicativeEstimate?.estimatedAmount);
    const name = employee?.fullName?.trim();
    const rawDate = opts?.scheduledDate instanceof Date
        ? opts.scheduledDate.toISOString()
        : opts?.scheduledDate || r?.scheduledPickupDate;
    const whenParts = [pickupDay(rawDate), opts?.timeSlot || r?.preferredTimeWindow].filter(Boolean);
    const scheduledWhen = whenParts.filter((v, i) => whenParts.indexOf(v) === i).join(' · ');
    const partnerPortalBase = `${index_js_1.config.adminAlerts.webUrl}/partner`;
    return {
        badge: 'PICKUP ASSIGNED',
        highlight: {
            label: 'Partner Check Code',
            value: r?.requestNumber,
            accentLabel: 'Quoted Price',
            accentValue: amount,
        },
        greeting: name ? `Hi ${name},` : 'Hello,',
        subject: `Pickup assigned ${r?.requestNumber || ''}: ${device}${storage ? ` (${storage})` : ''}${amount ? ` · ${amount}` : ''}`.trim(),
        intro: 'You have been assigned a doorstep device pickup on Genie. Enter the booking code below in the Partner App (or tap Open in Partner App) to view and complete the doorstep check.',
        replyTo: index_js_1.config.email.supportEmail,
        fields: [
            { label: 'Partner check code', value: r?.requestNumber },
            { label: 'Partner ID', value: employee?.employeeCode },
            { label: 'Customer name', value: r?.customerDetails?.fullName },
            phoneField('Customer phone', r?.customerDetails?.phone),
            phoneField('Alternate phone', r?.customerDetails?.alternatePhone),
            emailField('Customer email', r?.customerDetails?.email),
            { label: 'Device', value: [device, storage].filter(Boolean).join(' · ') },
            { label: 'Quoted price', value: amount },
            { label: 'Condition', value: conditionSummary(r?.declaredCondition) },
            { label: 'Pickup address', value: formatPickupAddress(r?.pickupAddress) },
            { label: 'Scheduled pickup', value: scheduledWhen || undefined },
            { label: 'Payout mode', value: payout(r?.payoutDetails) },
            { label: 'Admin notes', value: opts?.notes?.trim() || undefined },
            { label: 'Assigned by', value: opts?.assignedBy?.trim() || undefined },
            emailField('Support email', index_js_1.config.email.supportEmail),
        ],
        link: r?.requestNumber
            ? { label: 'Open in Partner App', url: `${partnerPortalBase}?r=${encodeURIComponent(r.requestNumber)}` }
            : undefined,
        footer: `Genie Partner Portal: ${partnerPortalBase} · Support: ${index_js_1.config.email.supportEmail}`,
    };
};
exports.partnerAssignmentEmail = partnerAssignmentEmail;
/** Welcome or passcode-reset email sent to a pickup partner with their login PIN and Partner ID. */
const partnerCredentialsEmail = (employee, pin, opts) => {
    const name = employee?.fullName?.trim();
    const code = employee?.employeeCode?.trim();
    const partnerPortalUrl = `${index_js_1.config.adminAlerts.webUrl}/partner`;
    const isReset = Boolean(opts?.isReset);
    return {
        badge: isReset ? 'PIN RESET' : 'PARTNER ACCESS',
        highlight: {
            label: '6-Digit Partner PIN',
            value: pin,
            accentLabel: 'Partner ID',
            accentValue: code,
        },
        greeting: name ? `Hi ${name},` : 'Hello,',
        subject: isReset
            ? `Your Genie Partner PIN was reset${code ? ` (${code})` : ''}`
            : `Welcome to Genie Partner App${code ? ` (${code})` : ''}`,
        intro: isReset
            ? 'Your 6-digit Genie Partner App passcode has been reset by the admin team. Use your updated details below to sign in.'
            : 'Your Genie Pickup Partner account has been created. Use the Partner ID, phone number and 6-digit passcode below to sign in to the Partner App.',
        replyTo: index_js_1.config.email.supportEmail,
        fields: [
            { label: 'Partner ID', value: code },
            phoneField('Login phone', employee?.phone),
            { label: '6-digit PIN', value: pin },
            emailField('Support email', index_js_1.config.email.supportEmail),
        ],
        link: { label: 'Open Partner App', url: partnerPortalUrl },
        footer: `Genie Partner Portal: ${partnerPortalUrl} · Support: ${index_js_1.config.email.supportEmail}`,
    };
};
exports.partnerCredentialsEmail = partnerCredentialsEmail;
//# sourceMappingURL=adminAlerts.js.map