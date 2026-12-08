import nodemailer, { Transporter } from 'nodemailer';
import { Resend } from 'resend';
import { config } from '../../config/index.js';
import { NotificationModel } from '../database/models/Notification.js';

export interface SendNotificationOptions {
  recipientType: 'USER' | 'ADMIN';
  recipientId?: string;
  destination: string; // phone or email
  channel: 'IN_APP' | 'EMAIL' | 'WHATSAPP';
  title: string;
  body: string;
  metadata?: Record<string, any>;
}

export interface OtpDispatchResult {
  success: boolean;
  /** True only when the code actually left our servers (Resend / WhatsApp accepted it). */
  delivered: boolean;
  message: string;
}

const PLACEHOLDER_VALUES = new Set([
  '',
  'dummy',
  'changeme',
  'your-resend-api-key',
  're_your_api_key',
  'your-smtp-user',
  'your-smtp-password',
]);

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

export interface AdminAlertField {
  label: string;
  /** Rows without a value are left out */
  value?: string | number | null;
  /** Makes the value a link (tel:, mailto:, https:) */
  href?: string;
}

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface AdminAlertHighlight {
  label: string;
  value?: string | number | null;
  accentLabel?: string;
  accentValue?: string | number | null;
}

/** An email sent by Genie (to the team or a customer). */
export interface AdminAlert {
  subject: string;
  intro: string;
  fields: AdminAlertField[];
  /** Customer's or team's email: hitting Reply in the inbox answers them */
  replyTo?: string;
  link?: { label: string; url: string };
  greeting?: string;
  footer?: string;
  /** Pill shown in the email header (e.g. BOOKING CONFIRMED, PAYMENT RECEIPT). */
  badge?: string;
  /** Prominent highlight banner rendered above the detail rows. */
  highlight?: AdminAlertHighlight;
  attachments?: EmailAttachment[];
}

const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const presentFields = (fields: AdminAlertField[]) =>
  fields.filter((f) => f.value !== undefined && f.value !== null && String(f.value).trim() !== '');

const brandAnimationsStyle = () => `<style>
  @keyframes genieShimmer {
    0% { background-position: 0% 50%; }
    100% { background-position: 200% 50%; }
  }
  @keyframes genieFloat {
    0%, 100% { transform: translateY(0px); }
    50% { transform: translateY(-2px); }
  }
  @keyframes genieFadeIn {
    0% { opacity: 0.85; transform: translateY(4px); }
    100% { opacity: 1; transform: translateY(0px); }
  }
  .genie-shimmer {
    background: linear-gradient(90deg, #F59E0B, #E11D48, #7C3AED, #F59E0B);
    background-size: 200% 100%;
    animation: genieShimmer 4.5s linear infinite;
  }
  .genie-float {
    animation: genieFloat 3.6s ease-in-out infinite;
  }
  .genie-card {
    animation: genieFadeIn 0.45s ease-out;
  }
  @media only screen and (max-width: 600px) {
    .genie-pad { padding-left: 18px !important; padding-right: 18px !important; }
    .genie-lbl { display: block !important; width: 100% !important; padding-bottom: 2px !important; }
    .genie-val { display: block !important; width: 100% !important; padding-top: 0 !important; }
  }
</style>`;

const genieHeaderHtml = (webUrl: string, badgeText: string) => {
  const logoSrc = `${escapeHtml(webUrl)}/genie_emblem.png`;
  return `<tr><td class="genie-shimmer" style="height:5px;background:#F59E0B;background-image:linear-gradient(90deg,#F59E0B,#E11D48,#7C3AED,#F59E0B);font-size:0;line-height:0;">&nbsp;</td></tr>
  <tr><td style="background:#1A1033;background-image:linear-gradient(135deg,#1A1033 0%,#2A1458 60%,#140B2E 100%);padding:20px 26px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr>
        <td valign="middle" style="padding:0;">
          <table role="presentation" cellpadding="0" cellspacing="0">
            <tr>
              <td valign="middle" style="padding-right:12px;">
                <div class="genie-float" style="width:46px;height:46px;border-radius:14px;background:rgba(255,255,255,0.08);border:1px solid rgba(251,191,36,0.35);padding:4px;text-align:center;">
                  <img src="${logoSrc}" width="38" height="36" alt="Genie" style="display:block;border:0;outline:none;margin:1px auto 0;width:38px;height:auto;" />
                </div>
              </td>
              <td valign="middle">
                <div style="font-size:21px;font-weight:800;color:#FFFFFF;letter-spacing:-0.4px;line-height:1.1;">Genie</div>
                <div style="font-size:11px;font-weight:600;color:#FCD34D;letter-spacing:0.4px;margin-top:3px;">SELL SMART · PAID AT YOUR DOOR</div>
              </td>
            </tr>
          </table>
        </td>
        <td align="right" valign="middle" style="padding-left:8px;">
          <span style="display:inline-block;padding:5px 11px;border-radius:999px;background:rgba(245,158,11,0.16);border:1px solid rgba(251,191,36,0.45);color:#FDE68A;font-size:10px;font-weight:800;letter-spacing:0.8px;text-transform:uppercase;white-space:nowrap;">${escapeHtml(badgeText)}</span>
        </td>
      </tr>
    </table>
  </td></tr>`;
};

/** Branded Genie HTML card email with dark indigo + amber/rose/violet header, highlight card and responsive rows. */
export const adminAlertHtml = (alert: AdminAlert): string => {
  const webUrl = (config.adminAlerts.webUrl || 'https://genietn.in').replace(/\/+$/, '');
  const fields = presentFields(alert.fields);
  const rows = fields
    .map((f, idx) => {
      const text = escapeHtml(String(f.value).trim()).replace(/\r?\n/g, '<br>');
      const value = f.href
        ? `<a href="${escapeHtml(f.href)}" style="color:#E11D48;font-weight:700;text-decoration:none;">${text}</a>`
        : text;
      const borderBottom = idx < fields.length - 1 ? 'border-bottom:1px solid #E2E8F0;' : '';
      return `<tr>
        <td class="genie-lbl" valign="top" width="38%" style="padding:11px 12px 11px 14px;${borderBottom}font-size:11px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;color:#6D28D9;">${escapeHtml(f.label)}</td>
        <td class="genie-val" valign="top" width="62%" style="padding:11px 14px 11px 8px;${borderBottom}font-size:14px;line-height:1.5;font-weight:600;color:#0F172A;">${value}</td>
      </tr>`;
    })
    .join('');

  const hl = alert.highlight;
  const hasHighlight = hl && hl.value !== undefined && hl.value !== null && String(hl.value).trim() !== '';
  const highlightHtml = hasHighlight
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;background:#FFFBEB;background-image:linear-gradient(135deg,#FFFBEB 0%,#FFF1F2 100%);border:1px solid #FDE68A;border-left:4px solid #E11D48;border-radius:14px;">
        <tr>
          <td valign="middle" style="padding:14px 16px;">
            <div style="font-size:10px;font-weight:800;letter-spacing:0.8px;text-transform:uppercase;color:#9F1239;margin-bottom:3px;">${escapeHtml(hl!.label)}</div>
            <div style="font-size:18px;font-weight:800;color:#1A1033;font-family:'Courier New',monospace;letter-spacing:0.3px;">${escapeHtml(String(hl!.value))}</div>
          </td>
          ${
            hl!.accentValue !== undefined && hl!.accentValue !== null && String(hl!.accentValue).trim() !== ''
              ? `<td align="right" valign="middle" style="padding:14px 16px;">
                  ${hl!.accentLabel ? `<div style="font-size:10px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase;color:#92400E;margin-bottom:2px;">${escapeHtml(hl!.accentLabel)}</div>` : ''}
                  <div style="font-size:20px;font-weight:800;color:#1A1033;">${escapeHtml(String(hl!.accentValue))}</div>
                </td>`
              : ''
          }
        </tr>
      </table>`
    : '';

  const button = alert.link
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0 4px;">
        <tr><td align="left">
          <a href="${escapeHtml(alert.link.url)}" style="display:inline-block;background:#F59E0B;background-image:linear-gradient(90deg,#F59E0B 0%,#FBBF24 100%);color:#1A1033;font-weight:800;font-size:14px;text-decoration:none;padding:13px 24px;border-radius:12px;border:1px solid #D97706;">${escapeHtml(alert.link.label)} &rarr;</a>
        </td></tr>
      </table>`
    : '';

  const greeting = escapeHtml(alert.greeting?.trim() || 'Hello,');
  const footer = escapeHtml(alert.footer?.trim() || `Sent by Genie · Support: ${config.email.from}`);
  const badgeText = alert.badge?.trim() || 'GENIE UPDATE';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${brandAnimationsStyle()}</head>
<body style="margin:0;padding:0;background:#F4F2FA;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(alert.intro)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F2FA;padding:28px 12px;">
    <tr><td align="center">
      <table role="presentation" class="genie-card" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FFFFFF;border-radius:20px;border:1px solid #E9E5F5;overflow:hidden;box-shadow:0 10px 30px rgba(26,16,51,0.08);">
        ${genieHeaderHtml(webUrl, badgeText)}
        <tr><td class="genie-pad" style="padding:26px 26px 24px;">
          <p style="margin:0 0 8px;font-size:18px;font-weight:800;color:#1A1033;letter-spacing:-0.2px;">${greeting}</p>
          <p style="margin:0 0 20px;font-size:14.5px;line-height:1.6;color:#475569;">${escapeHtml(alert.intro)}</p>
          ${highlightHtml}
          ${
            rows
              ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:14px;overflow:hidden;">${rows}</table>`
              : ''
          }
          ${button}
        </td></tr>
        <tr><td style="background:#FAF9FE;border-top:1px solid #EDE9FE;padding:16px 26px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="font-size:12px;color:#64748B;line-height:1.5;">${footer}</td>
              <td align="right" style="font-size:11px;white-space:nowrap;">
                <a href="${escapeHtml(webUrl)}/track" style="color:#6D28D9;font-weight:700;text-decoration:none;">Track</a>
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

export const adminAlertText = (alert: AdminAlert): string =>
  [
    alert.greeting?.trim() || 'Hello,',
    '',
    alert.intro,
    '',
    ...presentFields(alert.fields).map((f) => `${f.label}: ${String(f.value).trim()}`),
    ...(alert.link ? ['', `${alert.link.label}: ${alert.link.url}`] : []),
  ].join('\n');

export class NotificationService {
  private static resendClient: Resend | null = null;
  private static resendClientKey = '';
  private static transporter: Transporter | null = null;
  private static transporterKey = '';

  /** Resend API is configured (used for customer OTP, confirmations, invoices & partner credentials/assignments). */
  public static isEmailConfigured(): boolean {
    const key = config.email.resendApiKey.trim();
    if (!key) return false;
    return !PLACEHOLDER_VALUES.has(key.toLowerCase());
  }

  public static hasAdminWebhookConfigured(): boolean {
    return /^https?:\/\/\S+$/i.test(config.email.adminWebhookUrl);
  }

  public static isAdminSmtpConfigured(): boolean {
    const { smtpService, smtpHost, smtpUser, smtpPass } = config.email;
    const hasServer = Boolean(smtpService || smtpHost);
    return (
      hasServer &&
      !PLACEHOLDER_VALUES.has(smtpUser.trim().toLowerCase()) &&
      !PLACEHOLDER_VALUES.has(smtpPass.trim().toLowerCase())
    );
  }

  private static isAdminEmailConfigured(): boolean {
    return (
      NotificationService.hasAdminWebhookConfigured() ||
      NotificationService.isAdminSmtpConfigured() ||
      NotificationService.isEmailConfigured()
    );
  }

  private static getResendClient(): Resend {
    const key = config.email.resendApiKey.trim();
    if (!this.resendClient || this.resendClientKey !== key) {
      this.resendClient = new Resend(key);
      this.resendClientKey = key;
    }
    return this.resendClient;
  }

  private static getMailTransporter(): Transporter {
    const { smtpService, smtpHost, smtpPort, smtpSecure, smtpUser, smtpPass } = config.email;
    const key = `${smtpService}|${smtpHost}|${smtpPort}|${smtpSecure}|${smtpUser}`;
    if (!this.transporter || this.transporterKey !== key) {
      const timeouts = { connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000 };
      this.transporter = nodemailer.createTransport(
        smtpService
          ? { service: smtpService, auth: { user: smtpUser, pass: smtpPass }, ...timeouts }
          : {
              host: smtpHost,
              port: smtpPort,
              secure: smtpSecure,
              auth: { user: smtpUser, pass: smtpPass },
              ...timeouts,
            }
      );
      this.transporterKey = key;
    }
    return this.transporter;
  }

  private static async dispatchEmail(payload: {
    to: string;
    subject: string;
    text: string;
    html: string;
    replyTo?: string;
    attachments?: EmailAttachment[];
  }): Promise<string> {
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
  private static async dispatchAdminEmail(payload: {
    to: string;
    subject: string;
    text: string;
    html: string;
    replyTo?: string;
    attachments?: EmailAttachment[];
  }): Promise<void> {
    if (NotificationService.hasAdminWebhookConfigured()) {
      const response = await fetch(config.email.adminWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          secret: config.email.adminWebhookSecret || undefined,
          to: payload.to,
          replyTo: payload.replyTo || undefined,
          fromName: config.email.fromName,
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
        } catch (err: any) {
          if (err instanceof SyntaxError) return;
          throw err;
        }
      }
      return;
    }

    if (NotificationService.isAdminSmtpConfigured()) {
      const sender = config.email.smtpUser || config.email.supportEmail || config.email.from;
      await NotificationService.getMailTransporter().sendMail({
        from: `"${config.email.fromName}" <${sender}>`,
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

  private static fromAddress(): string {
    return `"${config.email.fromName}" <${config.email.from}>`;
  }

  private static otpEmailHtml(otp: string, expiresInMinutes: number): string {
    const webUrl = (config.adminAlerts.webUrl || 'https://genietn.in').replace(/\/+$/, '');
    const digits = escapeHtml(otp)
      .split('')
      .map(
        (d) =>
          `<td style="width:44px;height:54px;border-radius:12px;background:#FFFBEB;border:1.5px solid #F59E0B;font-size:26px;font-weight:800;color:#1A1033;text-align:center;font-family:'Segoe UI',Arial,sans-serif;">${d}</td>`
      )
      .join('<td style="width:8px"></td>');

    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${brandAnimationsStyle()}</head>
<body style="margin:0;padding:0;background:#F4F2FA;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F2FA;padding:28px 12px;">
    <tr><td align="center">
      <table role="presentation" class="genie-card" width="100%" cellpadding="0" cellspacing="0" style="max-width:500px;background:#FFFFFF;border-radius:20px;border:1px solid #E9E5F5;overflow:hidden;box-shadow:0 10px 30px rgba(26,16,51,0.08);">
        ${genieHeaderHtml(webUrl, 'SIGN-IN CODE')}
        <tr><td style="padding:26px 26px 8px;">
          <p style="margin:0 0 6px;font-size:18px;font-weight:800;color:#1A1033;">Your verification code</p>
          <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#475569;">Enter this 6-digit code on Genie to continue. It expires in <strong>${expiresInMinutes} minutes</strong>.</p>
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>${digits}</tr></table>
        </td></tr>
        <tr><td style="padding:22px 26px 26px;">
          <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;padding:12px 14px;font-size:12px;line-height:1.6;color:#64748B;">
            Never share this code with anyone, including Genie staff. If you did not try to sign in, you can safely ignore this email.
          </div>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
  }

  public static async sendOtp(
    destination: string,
    channel: 'WHATSAPP' | 'EMAIL',
    otp: string,
    expiresInMinutes = 5
  ): Promise<OtpDispatchResult> {
    const messageBody = `Your Genie verification code is ${otp}. It expires in ${expiresInMinutes} minutes. Do not share this code with anyone.`;

    if (channel === 'WHATSAPP') {
      if (config.whatsapp.enabled && config.whatsapp.accessToken && config.whatsapp.phoneNumberId) {
        try {
          // Meta WhatsApp Cloud API call
          const response = await fetch(`${config.whatsapp.apiUrl}/${config.whatsapp.phoneNumberId}/messages`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${config.whatsapp.accessToken}`,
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
        } catch (err: any) {
          console.error('[WhatsApp Service Exception]', err);
          return { success: false, delivered: false, message: err.message };
        }
      }
      // WhatsApp dev adapter - log to console for testing
      console.log(`[WHATSAPP ADAPTER (DEV)] OTP for ${destination}: ${otp}`);
      return { success: true, delivered: false, message: 'WhatsApp OTP sent (Development sandbox)' };
    }

    // Email OTP via Resend
    if (NotificationService.isEmailConfigured()) {
      try {
        await NotificationService.dispatchEmail({
          to: destination,
          replyTo: config.email.supportEmail || undefined,
          subject: `${otp} is your Genie sign-in code`,
          text: messageBody,
          html: NotificationService.otpEmailHtml(otp, expiresInMinutes),
        });
        return { success: true, delivered: true, message: `We've sent a 6-digit code to ${destination}.` };
      } catch (err: any) {
        console.error('[Email Service Error]', err?.message || err);
        if (config.isDeployed) {
          return { success: false, delivered: false, message: 'We could not send the email right now. Please try again in a minute.' };
        }
        // Development: keep the flow usable if Resend rejects in local dev
        console.log(`[EMAIL ADAPTER (DEV)] Resend delivery failed, OTP for ${destination}: ${otp}`);
        return { success: true, delivered: false, message: 'Email OTP generated (Resend delivery failed — development fallback)' };
      }
    }

    if (config.isDeployed) {
      console.error('[Email Service] RESEND_API_KEY is not configured.');
      return { success: false, delivered: false, message: 'Email sign-in is temporarily unavailable. Please continue with Google.' };
    }
    console.log(`[EMAIL ADAPTER (DEV)] OTP for ${destination}: ${otp}`);
    return { success: true, delivered: false, message: 'Email OTP sent (Development sandbox)' };
  }

  private static async sendTemplatedEmail(to: string, mail: AdminAlert, label: string, useAdminChannel = false): Promise<boolean> {
    if (process.env.NODE_ENV === 'test') return false;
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
        text: adminAlertText(mail),
        html: adminAlertHtml(mail),
        attachments: mail.attachments,
      };
      if (useAdminChannel) {
        await NotificationService.dispatchAdminEmail(payload);
      } else {
        await NotificationService.dispatchEmail(payload);
      }
      return true;
    } catch (err: any) {
      console.error(`[NotificationService] ${label} email failed:`, err?.message || err);
      return false;
    }
  }

  /**
   * Emails the Genie team (ADMIN_NOTIFY_EMAILS, default genietnsupportteam@gmail.com) about a new
   * customer submission, partner update, or Turncash auto-sync. Routes through Apps Script / Gmail SMTP
   * when configured so internal admin alerts do not consume Resend's monthly quota.
   */
  public static async emailAdmins(alert: AdminAlert): Promise<boolean> {
    const to = config.adminAlerts.emails;
    if (!to.length) return false;
    return NotificationService.sendTemplatedEmail(to.join(', '), alert, 'Admin', true);
  }

  private static sanitizeNonAdminMail(mail: AdminAlert): AdminAlert {
    const adminBase = config.adminAlerts.adminUrl.toLowerCase();
    const isAdminUrl = (url?: string) => {
      if (!url) return false;
      const lower = url.toLowerCase();
      return (adminBase && lower.startsWith(adminBase)) || /\/\/admin\.(genie|revoo)/i.test(lower);
    };
    const cleanLink = mail.link && !isAdminUrl(mail.link.url) ? mail.link : undefined;
    const cleanFields = mail.fields.filter((f) => !isAdminUrl(f.href) && !/admin\.(genie|revoo)/i.test(String(f.value ?? '')));
    return { ...mail, fields: cleanFields, link: cleanLink };
  }

  private static async emailIfValid(
    to: string | null | undefined,
    mail: AdminAlert,
    label: string,
    skipSyntheticRevoo = false
  ): Promise<boolean> {
    if (typeof to !== 'string') return false;
    const clean = to.trim();
    if (!EMAIL_FORMAT.test(clean)) return false;
    if (skipSyntheticRevoo && /@revoo\.com$/i.test(clean)) return false;
    // Never include any admin.genietn.in / admin login URL in Customer or Partner emails
    const safeMail = NotificationService.sanitizeNonAdminMail(mail);
    return NotificationService.sendTemplatedEmail(clean, safeMail, label);
  }

  /**
   * Emails a customer confirmation or finalized invoice receipt. Never throws; skips invalid/missing
   * addresses and never runs during automated tests.
   */
  public static async emailCustomer(to: string | null | undefined, mail: AdminAlert): Promise<boolean> {
    return NotificationService.emailIfValid(to, mail, 'Customer');
  }

  /**
   * Emails an assigned pickup partner with booking details and partner check codes. Never throws;
   * skips missing, invalid, or legacy seeded @revoo.com placeholder emails.
   */
  public static async emailPartner(to: string | null | undefined, mail: AdminAlert): Promise<boolean> {
    return NotificationService.emailIfValid(to, mail, 'Partner', true);
  }

  public static async notify(options: SendNotificationOptions): Promise<void> {
    try {
      // Persist in-app notification
      await NotificationModel.create({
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
          replyTo: config.email.supportEmail || undefined,
          subject: options.title,
          text: options.body,
          html: `<p style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#1E293B;">${escapeHtml(options.body).replace(/\r?\n/g, '<br>')}</p>`,
        });
      }
    } catch (err) {
      console.error('[NotificationService] Error recording notification:', err);
    }
  }
}
