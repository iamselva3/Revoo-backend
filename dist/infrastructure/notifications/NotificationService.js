"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationService = exports.adminAlertText = exports.adminAlertHtml = void 0;
const nodemailer_1 = __importDefault(require("nodemailer"));
const resend_1 = require("resend");
const index_js_1 = require("../../config/index.js");
const Notification_js_1 = require("../database/models/Notification.js");
const PLACEHOLDER_VALUES = new Set([
    '',
    'dummy',
    'changeme',
    'your-resend-api-key',
    're_your_api_key',
    'your-smtp-user',
    'your-smtp-password',
]);
const escapeHtml = (value) => value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const presentFields = (fields) => fields.filter((f) => f.value !== undefined && f.value !== null && String(f.value).trim() !== '');
const emailResponsiveStyle = () => `<style>
  @media only screen and (max-width: 600px) {
    .genie-pad { padding-left: 20px !important; padding-right: 20px !important; }
    .genie-lbl { display: block !important; width: 100% !important; padding: 10px 14px 2px !important; }
    .genie-val { display: block !important; width: 100% !important; padding: 0 14px 10px !important; }
  }
</style>`;
const genieHeaderHtml = (webUrl, badgeText) => {
    const logoSrc = `${escapeHtml(webUrl)}/genie_emblem.png`;
    return `<tr><td style="height:4px;background:#F59E0B;font-size:0;line-height:0;">&nbsp;</td></tr>
  <tr><td style="background:#0F172A;padding:18px 24px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
      <tr>
        <td valign="middle" style="padding:0;">
          <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
            <tr>
              <td valign="middle" style="padding-right:12px;">
                <img src="${logoSrc}" width="32" height="32" alt="Genie" style="display:block;border:0;outline:none;width:32px;height:32px;object-fit:contain;" />
              </td>
              <td valign="middle">
                <div style="font-size:18px;font-weight:700;color:#FFFFFF;letter-spacing:-0.2px;line-height:1.2;">Genie</div>
                <div style="font-size:11px;font-weight:500;color:#94A3B8;line-height:1.3;margin-top:2px;">Doorstep Device Buyback</div>
              </td>
            </tr>
          </table>
        </td>
        <td align="right" valign="middle" style="padding-left:12px;">
          <span style="display:inline-block;padding:4px 10px;border-radius:4px;background:#1E293B;border:1px solid #334155;color:#F8FAFC;font-size:10px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase;white-space:nowrap;line-height:1.4;">${escapeHtml(badgeText)}</span>
        </td>
      </tr>
    </table>
  </td></tr>`;
};
/** Clean, production-grade Genie transactional HTML email with crisp alignment and flat palette. */
const adminAlertHtml = (alert) => {
    const webUrl = (index_js_1.config.adminAlerts.webUrl || 'https://genietn.in').replace(/\/+$/, '');
    const fields = presentFields(alert.fields);
    const rows = fields
        .map((f, idx) => {
        const text = escapeHtml(String(f.value).trim()).replace(/\r?\n/g, '<br>');
        const value = f.href
            ? `<a href="${escapeHtml(f.href)}" style="color:#0F172A;font-weight:600;text-decoration:underline;">${text}</a>`
            : text;
        const borderBottom = idx < fields.length - 1 ? 'border-bottom:1px solid #E2E8F0;' : '';
        return `<tr>
        <td class="genie-lbl" valign="top" width="36%" style="padding:12px 14px;${borderBottom}font-size:12px;line-height:1.5;font-weight:600;color:#475569;">${escapeHtml(f.label)}</td>
        <td class="genie-val" valign="top" width="64%" style="padding:12px 14px;${borderBottom}font-size:13.5px;line-height:1.5;font-weight:600;color:#0F172A;">${value}</td>
      </tr>`;
    })
        .join('');
    const hl = alert.highlight;
    const hasHighlight = hl && hl.value !== undefined && hl.value !== null && String(hl.value).trim() !== '';
    const highlightHtml = hasHighlight
        ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 20px;background:#F8FAFC;border:1px solid #E2E8F0;border-left:4px solid #0F172A;border-radius:6px;">
        <tr>
          <td valign="middle" style="padding:14px 16px;">
            <div style="font-size:11px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;color:#64748B;line-height:1.3;margin-bottom:4px;">${escapeHtml(hl.label)}</div>
            <div style="font-size:17px;font-weight:700;color:#0F172A;font-family:'Courier New',Courier,monospace;line-height:1.3;">${escapeHtml(String(hl.value))}</div>
          </td>
          ${hl.accentValue !== undefined && hl.accentValue !== null && String(hl.accentValue).trim() !== ''
            ? `<td align="right" valign="middle" style="padding:14px 16px;">
                  ${hl.accentLabel ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;color:#64748B;line-height:1.3;margin-bottom:4px;">${escapeHtml(hl.accentLabel)}</div>` : ''}
                  <div style="font-size:18px;font-weight:700;color:#0F172A;line-height:1.3;">${escapeHtml(String(hl.accentValue))}</div>
                </td>`
            : ''}
        </tr>
      </table>`
        : '';
    const button = alert.link
        ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:22px 0 4px;">
        <tr><td align="left">
          <a href="${escapeHtml(alert.link.url)}" style="display:inline-block;background:#0F172A;color:#FFFFFF;font-weight:600;font-size:13.5px;line-height:1.4;text-decoration:none;padding:11px 22px;border-radius:6px;">${escapeHtml(alert.link.label)}</a>
        </td></tr>
      </table>`
        : '';
    const greeting = escapeHtml(alert.greeting?.trim() || 'Hello,');
    const footer = escapeHtml(alert.footer?.trim() || `Sent by Genie · Support: ${index_js_1.config.email.from}`);
    const badgeText = alert.badge?.trim() || 'GENIE UPDATE';
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${emailResponsiveStyle()}</head>
<body style="margin:0;padding:0;background:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(alert.intro)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#F1F5F9;padding:28px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;max-width:600px;background:#FFFFFF;border-radius:8px;border:1px solid #E2E8F0;overflow:hidden;">
        ${genieHeaderHtml(webUrl, badgeText)}
        <tr><td class="genie-pad" style="padding:26px 24px 24px;">
          <p style="margin:0 0 8px;font-size:17px;font-weight:700;line-height:1.4;color:#0F172A;">${greeting}</p>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#334155;">${escapeHtml(alert.intro)}</p>
          ${highlightHtml}
          ${rows
        ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:6px;overflow:hidden;">${rows}</table>`
        : ''}
          ${button}
        </td></tr>
        <tr><td style="background:#F8FAFC;border-top:1px solid #E2E8F0;padding:16px 24px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
            <tr>
              <td valign="middle" style="font-size:12px;color:#64748B;line-height:1.5;">${footer}</td>
              <td align="right" valign="middle" style="font-size:12px;white-space:nowrap;line-height:1.5;">
                <a href="${escapeHtml(webUrl)}/track" style="color:#0F172A;font-weight:600;text-decoration:none;">Track</a>
                <span style="color:#CBD5E1;"> &middot; </span>
                <a href="${escapeHtml(webUrl)}/privacy" style="color:#64748B;text-decoration:none;">Privacy</a>
                <span style="color:#CBD5E1;"> &middot; </span>
                <a href="${escapeHtml(webUrl)}/terms" style="color:#64748B;text-decoration:none;">Terms</a>
              </td>
            </tr>
          </table>
        </td></tr>
      </table>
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
    static resendClient = null;
    static resendClientKey = '';
    static transporter = null;
    static transporterKey = '';
    /** Resend API is configured (used for customer OTP, confirmations, invoices & partner credentials/assignments). */
    static isEmailConfigured() {
        const key = index_js_1.config.email.resendApiKey.trim();
        if (!key)
            return false;
        return !PLACEHOLDER_VALUES.has(key.toLowerCase());
    }
    static hasAdminWebhookConfigured() {
        return /^https?:\/\/\S+$/i.test(index_js_1.config.email.adminWebhookUrl);
    }
    static isAdminSmtpConfigured() {
        const { smtpService, smtpHost, smtpUser, smtpPass } = index_js_1.config.email;
        const hasServer = Boolean(smtpService || smtpHost);
        return (hasServer &&
            !PLACEHOLDER_VALUES.has(smtpUser.trim().toLowerCase()) &&
            !PLACEHOLDER_VALUES.has(smtpPass.trim().toLowerCase()));
    }
    static isAdminEmailConfigured() {
        return (NotificationService.hasAdminWebhookConfigured() ||
            NotificationService.isAdminSmtpConfigured() ||
            NotificationService.isEmailConfigured());
    }
    static getResendClient() {
        const key = index_js_1.config.email.resendApiKey.trim();
        if (!this.resendClient || this.resendClientKey !== key) {
            this.resendClient = new resend_1.Resend(key);
            this.resendClientKey = key;
        }
        return this.resendClient;
    }
    static getMailTransporter() {
        const { smtpService, smtpHost, smtpPort, smtpSecure, smtpUser, smtpPass } = index_js_1.config.email;
        const key = `${smtpService}|${smtpHost}|${smtpPort}|${smtpSecure}|${smtpUser}`;
        if (!this.transporter || this.transporterKey !== key) {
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
            this.transporterKey = key;
        }
        return this.transporter;
    }
    static async dispatchEmail(payload) {
        const recipients = payload.to
            .split(',')
            .map((addr) => addr.trim())
            .filter(Boolean);
        const { data, error } = await NotificationService.getResendClient().emails.send({
            from: NotificationService.fromAddress(),
            to: recipients,
            replyTo: payload.replyTo?.trim() || undefined,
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
        if (error) {
            throw new Error(`Resend API error (${error.name || 'resend_error'}): ${error.message}`);
        }
        if (!data?.id) {
            throw new Error('Resend API returned no email ID.');
        }
        return data.id;
    }
    /**
     * Sends internal admin alerts through Google Apps Script relay (EMAIL_WEBHOOK_URL) or Nodemailer
     * SMTP (Gmail App Password), falling back to Resend only if neither admin channel is configured.
     */
    static async dispatchAdminEmail(payload) {
        if (NotificationService.hasAdminWebhookConfigured()) {
            const response = await fetch(index_js_1.config.email.adminWebhookUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    secret: index_js_1.config.email.adminWebhookSecret || undefined,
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
                throw new Error(`Admin email webhook HTTP ${response.status}: ${raw.slice(0, 200)}`);
            }
            if (raw) {
                try {
                    const parsed = JSON.parse(raw);
                    if (parsed && parsed.ok === false) {
                        throw new Error(parsed.error || 'Admin email webhook rejected request');
                    }
                }
                catch (err) {
                    if (err instanceof SyntaxError)
                        return;
                    throw err;
                }
            }
            return;
        }
        if (NotificationService.isAdminSmtpConfigured()) {
            const sender = index_js_1.config.email.smtpUser || index_js_1.config.email.supportEmail || index_js_1.config.email.from;
            await NotificationService.getMailTransporter().sendMail({
                from: `"${index_js_1.config.email.fromName}" <${sender}>`,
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
            return;
        }
        await NotificationService.dispatchEmail(payload);
    }
    static fromAddress() {
        return `"${index_js_1.config.email.fromName}" <${index_js_1.config.email.from}>`;
    }
    static otpEmailHtml(otp, expiresInMinutes) {
        const webUrl = (index_js_1.config.adminAlerts.webUrl || 'https://genietn.in').replace(/\/+$/, '');
        const digits = escapeHtml(otp)
            .split('')
            .map((d) => `<td valign="middle" align="center" style="width:42px;height:48px;border-radius:6px;background:#F8FAFC;border:1px solid #CBD5E1;font-size:24px;font-weight:700;line-height:48px;color:#0F172A;text-align:center;font-family:'Courier New',Courier,monospace;">${d}</td>`)
            .join('<td style="width:8px;">&nbsp;</td>');
        return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${emailResponsiveStyle()}</head>
<body style="margin:0;padding:0;background:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#F1F5F9;padding:28px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;max-width:520px;background:#FFFFFF;border-radius:8px;border:1px solid #E2E8F0;overflow:hidden;">
        ${genieHeaderHtml(webUrl, 'SIGN-IN CODE')}
        <tr><td class="genie-pad" style="padding:26px 24px 8px;">
          <p style="margin:0 0 8px;font-size:17px;font-weight:700;line-height:1.4;color:#0F172A;">Your verification code</p>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#334155;">Enter this 6-digit code on Genie to continue. It expires in <strong>${expiresInMinutes} minutes</strong>.</p>
          <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;"><tr>${digits}</tr></table>
        </td></tr>
        <tr><td class="genie-pad" style="padding:20px 24px 24px;">
          <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:6px;padding:12px 14px;font-size:12px;line-height:1.6;color:#64748B;">
            Never share this code with anyone, including Genie staff. If you did not try to sign in, you can safely ignore this email.
          </div>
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
            if (index_js_1.config.isDeployed) {
                return { success: false, delivered: false, message: 'WhatsApp sign-in is temporarily unavailable.' };
            }
            // Local development adapter
            console.log(`[WHATSAPP ADAPTER (DEV)] OTP for ${destination}: ${otp}`);
            return { success: true, delivered: false, message: 'WhatsApp OTP sent (Development sandbox)' };
        }
        // Email OTP via Resend
        if (NotificationService.isEmailConfigured()) {
            try {
                await NotificationService.dispatchEmail({
                    to: destination,
                    replyTo: index_js_1.config.email.supportEmail || undefined,
                    subject: `${otp} is your Genie sign-in code`,
                    text: messageBody,
                    html: NotificationService.otpEmailHtml(otp, expiresInMinutes),
                });
                return { success: true, delivered: true, message: `We've sent a 6-digit code to ${destination}.` };
            }
            catch (err) {
                console.error('[Email Service Error]', err?.message || err);
                if (index_js_1.config.isDeployed) {
                    return { success: false, delivered: false, message: 'We could not send the email right now. Please try again in a minute.' };
                }
                // Development: keep the flow usable if Resend rejects in local dev
                console.log(`[EMAIL ADAPTER (DEV)] Resend delivery failed, OTP for ${destination}: ${otp}`);
                return { success: true, delivered: false, message: 'Email OTP generated (Resend delivery failed — development fallback)' };
            }
        }
        if (index_js_1.config.isDeployed) {
            console.error('[Email Service] RESEND_API_KEY is not configured.');
            return { success: false, delivered: false, message: 'Email sign-in is temporarily unavailable. Please continue with Google.' };
        }
        console.log(`[EMAIL ADAPTER (DEV)] OTP for ${destination}: ${otp}`);
        return { success: true, delivered: false, message: 'Email OTP sent (Development sandbox)' };
    }
    static async sendTemplatedEmail(to, mail, label, useAdminChannel = false) {
        if (process.env.NODE_ENV === 'test')
            return false;
        const configured = useAdminChannel
            ? NotificationService.isAdminEmailConfigured()
            : NotificationService.isEmailConfigured();
        if (!configured) {
            console.warn(`[NotificationService] ${label} email "${mail.subject}" not sent: email transport is not configured.`);
            return false;
        }
        try {
            const payload = {
                to,
                replyTo: mail.replyTo || undefined,
                subject: mail.subject,
                text: (0, exports.adminAlertText)(mail),
                html: (0, exports.adminAlertHtml)(mail),
                attachments: mail.attachments,
            };
            if (useAdminChannel) {
                await NotificationService.dispatchAdminEmail(payload);
            }
            else {
                await NotificationService.dispatchEmail(payload);
            }
            return true;
        }
        catch (err) {
            console.error(`[NotificationService] ${label} email failed:`, err?.message || err);
            return false;
        }
    }
    /**
     * Emails the Genie team (ADMIN_NOTIFY_EMAILS, default genietnsupportteam@gmail.com) about a new
     * customer submission, partner update, or Turncash auto-sync. Routes through Apps Script / Gmail SMTP
     * when configured so internal admin alerts do not consume Resend's monthly quota.
     */
    static async emailAdmins(alert) {
        const to = index_js_1.config.adminAlerts.emails;
        if (!to.length)
            return false;
        return NotificationService.sendTemplatedEmail(to.join(', '), alert, 'Admin', true);
    }
    static sanitizeNonAdminMail(mail) {
        const adminBase = index_js_1.config.adminAlerts.adminUrl.toLowerCase();
        const isAdminUrl = (url) => {
            if (!url)
                return false;
            const lower = url.toLowerCase();
            return (adminBase && lower.startsWith(adminBase)) || /\/\/admin\.(genie|revoo)/i.test(lower);
        };
        const cleanLink = mail.link && !isAdminUrl(mail.link.url) ? mail.link : undefined;
        const cleanFields = mail.fields.filter((f) => !isAdminUrl(f.href) && !/admin\.(genie|revoo)/i.test(String(f.value ?? '')));
        return { ...mail, fields: cleanFields, link: cleanLink };
    }
    static async emailIfValid(to, mail, label, skipSyntheticRevoo = false) {
        if (typeof to !== 'string')
            return false;
        const clean = to.trim();
        if (!EMAIL_FORMAT.test(clean))
            return false;
        if (skipSyntheticRevoo && /@revoo\.com$/i.test(clean))
            return false;
        // Never include any admin.genietn.in / admin login URL in Customer or Partner emails
        const safeMail = NotificationService.sanitizeNonAdminMail(mail);
        return NotificationService.sendTemplatedEmail(clean, safeMail, label);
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
            if (options.channel === 'EMAIL' && process.env.NODE_ENV !== 'test' && NotificationService.isEmailConfigured()) {
                await NotificationService.dispatchEmail({
                    to: options.destination,
                    replyTo: index_js_1.config.email.supportEmail || undefined,
                    subject: options.title,
                    text: options.body,
                    html: `<p style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#1E293B;">${escapeHtml(options.body).replace(/\r?\n/g, '<br>')}</p>`,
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