"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationService = exports.adminAlertText = exports.adminAlertHtml = void 0;
const nodemailer_1 = __importDefault(require("nodemailer"));
const index_js_1 = require("../../config/index.js");
const Notification_js_1 = require("../database/models/Notification.js");
const PLACEHOLDER_VALUES = new Set(['', 'dummy', 'changeme', 'your-smtp-user', 'your-smtp-password']);
const escapeHtml = (value) => value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const presentFields = (fields) => fields.filter((f) => f.value !== undefined && f.value !== null && String(f.value).trim() !== '');
/** Plain card with one labelled row per detail, like a form-submission email. */
const adminAlertHtml = (alert) => {
    const rows = presentFields(alert.fields)
        .map((f) => {
        const text = escapeHtml(String(f.value).trim()).replace(/\r?\n/g, '<br>');
        const value = f.href
            ? `<a href="${escapeHtml(f.href)}" style="color:#1d4ed8;text-decoration:underline;">${text}</a>`
            : text;
        return `<tr><td style="padding:0 0 16px;">
            <div style="font-size:13px;font-weight:700;color:#3730a3;margin:0 0 4px;">${escapeHtml(f.label)}</div>
            <div style="font-size:15px;line-height:1.5;color:#1f2937;">${value}</div>
          </td></tr>`;
    })
        .join('');
    const button = alert.link
        ? `<tr><td style="padding:4px 0 0;"><a href="${escapeHtml(alert.link.url)}" style="display:inline-block;background:#f59e0b;color:#1f1147;font-weight:700;font-size:14px;text-decoration:none;padding:11px 20px;border-radius:12px;">${escapeHtml(alert.link.label)}</a></td></tr>`
        : '';
    const greeting = escapeHtml(alert.greeting?.trim() || 'Hello,');
    const footer = escapeHtml(alert.footer?.trim() || 'Sent by Genie');
    return `<!doctype html>
<html><body style="margin:0;padding:0;background:#f6f7f9;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7f9;padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;border:1px solid #e5e7eb;font-family:'Segoe UI',Arial,sans-serif;">
        <tr><td style="padding:26px 28px 6px;">
          <p style="margin:0 0 10px;font-size:15px;color:#1f2937;">${greeting}</p>
          <p style="margin:0 0 22px;font-size:15px;line-height:1.5;color:#1f2937;">${escapeHtml(alert.intro)}</p>
        </td></tr>
        <tr><td style="padding:0 28px 22px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}${button}</table>
        </td></tr>
      </table>
      <p style="margin:14px 0 0;font-size:12px;color:#9ca3af;font-family:'Segoe UI',Arial,sans-serif;">${footer}</p>
    </td></tr>
  </table>
</body></html>`;
};
exports.adminAlertHtml = adminAlertHtml;
const adminAlertText = (alert) => [
    alert.greeting?.trim() || 'Hello,',
    '',
    alert.intro,
    '',
    ...presentFields(alert.fields).map((f) => `${f.label}: ${String(f.value).trim()}`),
    ...(alert.link ? ['', `${alert.link.label}: ${alert.link.url}`] : []),
].join('\n');
exports.adminAlertText = adminAlertText;
class NotificationService {
    static transporter = null;
    static hasWebhookConfigured() {
        return /^https?:\/\/\S+$/i.test(index_js_1.config.email.webhookUrl);
    }
    /** Email is usable when either an HTTPS mail webhook (port 443) or SMTP credentials are set. */
    static isEmailConfigured() {
        if (NotificationService.hasWebhookConfigured())
            return true;
        const { smtpService, smtpHost, smtpUser, smtpPass } = index_js_1.config.email;
        const hasServer = Boolean(smtpService || smtpHost);
        return (hasServer &&
            !PLACEHOLDER_VALUES.has(smtpUser.trim().toLowerCase()) &&
            !PLACEHOLDER_VALUES.has(smtpPass.trim().toLowerCase()));
    }
    static getMailTransporter() {
        if (!this.transporter) {
            const { smtpService, smtpHost, smtpPort, smtpSecure, smtpUser, smtpPass } = index_js_1.config.email;
            const timeouts = { connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000 };
            this.transporter = nodemailer_1.default.createTransport(smtpService
                ? { service: smtpService, auth: { user: smtpUser, pass: smtpPass }, ...timeouts }
                : {
                    host: smtpHost,
                    port: smtpPort,
                    secure: smtpSecure,
                    auth: { user: smtpUser, pass: smtpPass },
                    ...timeouts,
                });
        }
        return this.transporter;
    }
    static async dispatchEmail(payload) {
        if (NotificationService.hasWebhookConfigured()) {
            const response = await fetch(index_js_1.config.email.webhookUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    secret: index_js_1.config.email.webhookSecret || undefined,
                    to: payload.to,
                    replyTo: payload.replyTo || undefined,
                    fromName: index_js_1.config.email.fromName,
                    subject: payload.subject,
                    text: payload.text,
                    html: payload.html,
                    ...(payload.attachments?.length
                        ? {
                            attachments: payload.attachments.map((att) => ({
                                filename: att.filename,
                                mimeType: att.contentType || 'application/pdf',
                                contentBase64: att.content.toString('base64'),
                            })),
                        }
                        : {}),
                }),
                signal: AbortSignal.timeout(15000),
            });
            const raw = await response.text();
            if (!response.ok) {
                throw new Error(`Email webhook HTTP ${response.status}: ${raw.slice(0, 200)}`);
            }
            if (raw) {
                try {
                    const parsed = JSON.parse(raw);
                    if (parsed && parsed.ok === false) {
                        throw new Error(parsed.error || 'Email webhook rejected request');
                    }
                }
                catch (err) {
                    // Non-JSON 2xx (or parseable error thrown above)
                    if (err instanceof SyntaxError)
                        return;
                    throw err;
                }
            }
            return;
        }
        await NotificationService.getMailTransporter().sendMail({
            from: NotificationService.fromAddress(),
            to: payload.to,
            replyTo: payload.replyTo || undefined,
            subject: payload.subject,
            text: payload.text,
            html: payload.html,
            ...(payload.attachments?.length
                ? {
                    attachments: payload.attachments.map((att) => ({
                        filename: att.filename,
                        content: att.content,
                        contentType: att.contentType || 'application/pdf',
                    })),
                }
                : {}),
        });
    }
    static fromAddress() {
        return `"${index_js_1.config.email.fromName}" <${index_js_1.config.email.from}>`;
    }
    static otpEmailHtml(otp, expiresInMinutes) {
        const digits = escapeHtml(otp)
            .split('')
            .map((d) => `<td style="width:44px;height:52px;border-radius:12px;background:#fff7e6;border:1px solid #fcd9a0;font-size:26px;font-weight:800;color:#1f1147;text-align:center;font-family:'Segoe UI',Arial,sans-serif;">${d}</td>`)
            .join('<td style="width:8px"></td>');
        return `<!doctype html>
<html><body style="margin:0;padding:0;background:#f6f5fb;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f5fb;padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:20px;border:1px solid #ece9f5;overflow:hidden;font-family:'Segoe UI',Arial,sans-serif;">
        <tr><td style="height:6px;background:linear-gradient(90deg,#f59e0b,#ec4899,#8b5cf6);"></td></tr>
        <tr><td style="padding:28px 28px 8px;">
          <div style="font-size:22px;font-weight:800;color:#1f1147;letter-spacing:-0.3px;">Genie</div>
          <div style="font-size:13px;color:#6b6585;margin-top:2px;">Sell your old phone, get paid at your door</div>
        </td></tr>
        <tr><td style="padding:16px 28px 0;">
          <p style="margin:0 0 6px;font-size:16px;font-weight:700;color:#1f1147;">Your sign-in code</p>
          <p style="margin:0 0 18px;font-size:14px;line-height:1.5;color:#4b4666;">Enter this code on Genie to continue. It expires in ${expiresInMinutes} minutes.</p>
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>${digits}</tr></table>
        </td></tr>
        <tr><td style="padding:22px 28px 28px;">
          <p style="margin:0;font-size:12px;line-height:1.6;color:#8a85a3;">Never share this code with anyone, including Genie staff. If you didn't try to sign in, you can safely ignore this email.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
    }
    static async sendOtp(destination, channel, otp, expiresInMinutes = 5) {
        const messageBody = `Your Genie verification code is ${otp}. It expires in ${expiresInMinutes} minutes. Do not share this code with anyone.`;
        if (channel === 'WHATSAPP') {
            if (index_js_1.config.whatsapp.enabled && index_js_1.config.whatsapp.accessToken && index_js_1.config.whatsapp.phoneNumberId) {
                try {
                    // Meta WhatsApp Cloud API call
                    const response = await fetch(`${index_js_1.config.whatsapp.apiUrl}/${index_js_1.config.whatsapp.phoneNumberId}/messages`, {
                        method: 'POST',
                        headers: {
                            Authorization: `Bearer ${index_js_1.config.whatsapp.accessToken}`,
                            'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({
                            messaging_product: 'whatsapp',
                            to: destination.replace(/\D/g, ''),
                            type: 'text',
                            text: { body: messageBody },
                        }),
                    });
                    const resData = await response.json();
                    if (!response.ok) {
                        console.error('[WhatsApp API Error]', resData);
                        return { success: false, delivered: false, message: 'Failed to deliver WhatsApp message' };
                    }
                    return { success: true, delivered: true, message: 'WhatsApp OTP sent successfully' };
                }
                catch (err) {
                    console.error('[WhatsApp Service Exception]', err);
                    return { success: false, delivered: false, message: err.message };
                }
            }
            // WhatsApp dev adapter - log to console for testing
            console.log(`[WHATSAPP ADAPTER (DEV)] OTP for ${destination}: ${otp}`);
            return { success: true, delivered: false, message: 'WhatsApp OTP sent (Development sandbox)' };
        }
        // Email OTP via HTTPS webhook or nodemailer
        if (NotificationService.isEmailConfigured()) {
            try {
                await NotificationService.dispatchEmail({
                    to: destination,
                    subject: `${otp} is your Genie sign-in code`,
                    text: messageBody,
                    html: NotificationService.otpEmailHtml(otp, expiresInMinutes),
                });
                return { success: true, delivered: true, message: `We've sent a 6-digit code to ${destination}.` };
            }
            catch (err) {
                console.error('[Email Service Error]', err?.message || err);
                if (index_js_1.config.isProduction) {
                    return { success: false, delivered: false, message: 'We could not send the email right now. Please try again in a minute.' };
                }
                // Development: keep the flow usable even with a broken SMTP setup
                console.log(`[EMAIL ADAPTER (DEV)] SMTP failed, OTP for ${destination}: ${otp}`);
                return { success: true, delivered: false, message: 'Email OTP generated (SMTP failed — development fallback)' };
            }
        }
        if (index_js_1.config.isProduction) {
            console.error('[Email Service] SMTP is not configured (set SMTP_SERVICE or SMTP_HOST, SMTP_USER, SMTP_PASS).');
            return { success: false, delivered: false, message: 'Email sign-in is temporarily unavailable. Please continue with Google.' };
        }
        console.log(`[EMAIL ADAPTER (DEV)] OTP for ${destination}: ${otp}`);
        return { success: true, delivered: false, message: 'Email OTP sent (Development sandbox)' };
    }
    static async sendTemplatedEmail(to, mail, label) {
        if (process.env.NODE_ENV === 'test')
            return false;
        if (!NotificationService.isEmailConfigured()) {
            console.warn(`[NotificationService] ${label} email "${mail.subject}" not sent: SMTP is not configured.`);
            return false;
        }
        try {
            await NotificationService.dispatchEmail({
                to,
                replyTo: mail.replyTo || undefined,
                subject: mail.subject,
                text: (0, exports.adminAlertText)(mail),
                html: (0, exports.adminAlertHtml)(mail),
                attachments: mail.attachments,
            });
            return true;
        }
        catch (err) {
            console.error(`[NotificationService] ${label} email failed:`, err?.message || err);
            return false;
        }
    }
    /**
     * Emails the Genie team (ADMIN_NOTIFY_EMAILS, default genietnsupportteam@gmail.com) about a new
     * customer submission or partner finalization. Never throws and never slows the caller down.
     * Skipped in tests, so the test suite never mails the real inbox.
     */
    static async emailAdmins(alert) {
        const to = index_js_1.config.adminAlerts.emails;
        if (!to.length)
            return false;
        return NotificationService.sendTemplatedEmail(to.join(', '), alert, 'Admin');
    }
    static async emailIfValid(to, mail, label, skipSyntheticRevoo = false) {
        if (typeof to !== 'string')
            return false;
        const clean = to.trim();
        if (!EMAIL_FORMAT.test(clean))
            return false;
        if (skipSyntheticRevoo && /@revoo\.com$/i.test(clean))
            return false;
        return NotificationService.sendTemplatedEmail(clean, mail, label);
    }
    /**
     * Emails a customer confirmation or finalized invoice receipt. Never throws; skips invalid/missing
     * addresses and never runs during automated tests.
     */
    static async emailCustomer(to, mail) {
        return NotificationService.emailIfValid(to, mail, 'Customer');
    }
    /**
     * Emails an assigned pickup partner with booking details and partner check codes. Never throws;
     * skips missing, invalid, or legacy seeded @revoo.com placeholder emails.
     */
    static async emailPartner(to, mail) {
        return NotificationService.emailIfValid(to, mail, 'Partner', true);
    }
    static async notify(options) {
        try {
            // Persist in-app notification
            await Notification_js_1.NotificationModel.create({
                recipientType: options.recipientType,
                recipientId: options.recipientId,
                channel: options.channel,
                title: options.title,
                body: options.body,
                metadata: options.metadata,
                status: 'SENT',
            });
            // Dispatch external channel if configured
            if (options.channel === 'EMAIL' && NotificationService.isEmailConfigured()) {
                await NotificationService.getMailTransporter().sendMail({
                    from: NotificationService.fromAddress(),
                    to: options.destination,
                    subject: options.title,
                    text: options.body,
                });
            }
        }
        catch (err) {
            console.error('[NotificationService] Error recording notification:', err);
        }
    }
}
exports.NotificationService = NotificationService;
//# sourceMappingURL=NotificationService.js.map