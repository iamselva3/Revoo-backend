"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.config = void 0;
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
exports.config = {
    port: parseInt(process.env.PORT || '5000', 10),
    nodeEnv: process.env.NODE_ENV || 'development',
    isProduction: process.env.NODE_ENV === 'production',
    isDeployed: process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER),
    isLocalDevOrTest: process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test',
    mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/revoo_dev',
    jwt: {
        accessSecret: process.env.JWT_ACCESS_SECRET || 'revoo_dev_access_secret_key_very_long_and_secure_2026',
        refreshSecret: process.env.JWT_REFRESH_SECRET || 'revoo_dev_refresh_secret_key_very_long_and_secure_2026',
        accessExpiry: process.env.JWT_ACCESS_EXPIRY || '15m',
        refreshExpiry: process.env.JWT_REFRESH_EXPIRY || '7d',
    },
    cors: {
        origin: (process.env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:3000').split(','),
    },
    storage: {
        // 'r2' stores uploads in the Cloudflare R2 bucket; anything else (or missing R2 keys) keeps them
        // on the server's local disk under uploadDir.
        driver: process.env.STORAGE_DRIVER || 'r2',
        uploadDir: process.env.UPLOAD_DIR || 'uploads',
        r2: {
            // Keys are secrets: set them in the environment only (never commit them).
            accountId: process.env.R2_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || '',
            bucketName: process.env.R2_BUCKET_NAME || 'genie',
            privateBucket: process.env.R2_PRIVATE_BUCKET_NAME || '',
            accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
            secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
            // Public address of the bucket (custom domain connected in Cloudflare R2)
            publicDomain: (process.env.R2_PUBLIC_DOMAIN || 'https://images.genietn.in').replace(/\/+$/, ''),
        },
    },
    email: {
        // Resend transactional email API (used ONLY for customer OTP, bookings, invoices & partner assignment/credentials)
        resendApiKey: (process.env.RESEND_API_KEY || process.env.Resend_API || process.env.RESEND_API || '').trim(),
        from: (process.env.EMAIL_FROM || 'noreply@genietn.in').trim(),
        fromName: (process.env.EMAIL_FROM_NAME || 'Genie').trim(),
        supportEmail: (process.env.SUPPORT_EMAIL ||
            (process.env.ADMIN_NOTIFY_EMAILS || '').split(',').map((e) => e.trim()).find(Boolean) ||
            'genietnsupportteam@gmail.com').trim(),
        // Admin alert delivery (pickups, partner checks, Turncash auto-sync): prefers Apps Script HTTPS relay
        // or Nodemailer Gmail SMTP so internal alerts never consume Resend's monthly quota.
        adminWebhookUrl: (process.env.EMAIL_WEBHOOK_URL || '').trim(),
        adminWebhookSecret: (process.env.EMAIL_WEBHOOK_SECRET || '').trim(),
        smtpService: (process.env.SMTP_SERVICE || '').trim(),
        smtpHost: (process.env.SMTP_HOST || '').trim(),
        smtpPort: parseInt(process.env.SMTP_PORT || '587', 10),
        smtpSecure: process.env.SMTP_SECURE
            ? process.env.SMTP_SECURE === 'true'
            : parseInt(process.env.SMTP_PORT || '587', 10) === 465,
        smtpUser: (process.env.SMTP_USER || '').trim(),
        smtpPass: (process.env.SMTP_PASS || '').trim(),
    },
    adminAlerts: {
        // Who gets an email for every new pickup request, Buy order and enquiry (comma-separated)
        emails: (process.env.ADMIN_NOTIFY_EMAILS || 'genietnsupportteam@gmail.com')
            .split(',')
            .map((e) => e.trim())
            .filter(Boolean),
        // The admin portal, for the "Open in admin" button
        adminUrl: (process.env.ADMIN_URL || 'https://admin.genietn.in').replace(/\/+$/, ''),
        // The public web app / partner portal base URL, for partner assignment links
        webUrl: (process.env.WEB_URL || 'https://genietn.in').replace(/\/+$/, ''),
    },
    google: {
        // Comma-separated extra OAuth client IDs whose Google tokens we accept (e.g. web + Android).
        allowedClientIds: (process.env.GOOGLE_ALLOWED_CLIENT_IDS || '')
            .split(',')
            .map((id) => id.trim())
            .filter(Boolean),
        clientId: process.env.GOOGLE_CLIENT_ID || '',
        clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
        redirectUri: process.env.GOOGLE_REDIRECT_URI || 'http://localhost:5000/api/v1/auth/customer/google/callback',
    },
    whatsapp: {
        enabled: process.env.WHATSAPP_ENABLED === 'true',
        apiUrl: process.env.WHATSAPP_API_URL || 'https://graph.facebook.com/v19.0',
        phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
        accessToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
    },
    groq: {
        apiKey: process.env.Groq_api || process.env.GROQ_API_KEY || process.env.GROQ_API || '',
        model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
    },
    playReviewer: {
        email: (process.env.PLAY_REVIEWER_EMAIL || '').toLowerCase().trim(),
        code: (process.env.PLAY_REVIEWER_CODE || '').trim(),
        get enabled() {
            return Boolean(this.email && /^\d{6}$/.test(this.code));
        },
    },
};
if (exports.config.isDeployed && (!process.env.JWT_ACCESS_SECRET || !process.env.JWT_REFRESH_SECRET)) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET environment variables must be configured in production.');
}
if (!exports.config.isDeployed && process.env.NODE_ENV !== 'test' && (!process.env.JWT_ACCESS_SECRET || !process.env.JWT_REFRESH_SECRET)) {
    console.warn('[Config] Using development fallback JWT secrets. Set JWT_ACCESS_SECRET and JWT_REFRESH_SECRET before deploying.');
}
//# sourceMappingURL=index.js.map