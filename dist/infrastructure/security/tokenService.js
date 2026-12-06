"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TokenService = exports.PARTNER_SESSION_HOURS = void 0;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const crypto_1 = __importDefault(require("crypto"));
const index_js_1 = require("../../config/index.js");
/** A partner stays signed in for one working day, then signs in again with their PIN. */
exports.PARTNER_SESSION_HOURS = 12;
class TokenService {
    static generatePartnerToken(payload) {
        return jsonwebtoken_1.default.sign(payload, index_js_1.config.jwt.accessSecret, { expiresIn: `${exports.PARTNER_SESSION_HOURS}h` });
    }
    /**
     * @param sid Session id embedded in the refresh token, identifying the device/browser session
     *            it belongs to (see CustomerSessionService).
     */
    static generateCustomerTokenPair(payload, sid) {
        const accessToken = jsonwebtoken_1.default.sign(payload, index_js_1.config.jwt.accessSecret, {
            expiresIn: index_js_1.config.jwt.accessExpiry,
        });
        const refreshTokenRaw = crypto_1.default.randomBytes(40).toString('hex');
        const refreshToken = jsonwebtoken_1.default.sign({ ...payload, ...(sid ? { sid } : {}), tokenSalt: refreshTokenRaw }, index_js_1.config.jwt.refreshSecret, { expiresIn: index_js_1.config.jwt.refreshExpiry });
        const refreshTokenHash = crypto_1.default.createHash('sha256').update(refreshToken).digest('hex');
        return { accessToken, refreshToken, refreshTokenHash };
    }
    /** @param sid Session id of the admin's device/browser session (see AdminSessionService). */
    static generateAdminTokenPair(payload, sid) {
        const accessToken = jsonwebtoken_1.default.sign(payload, index_js_1.config.jwt.accessSecret, {
            expiresIn: index_js_1.config.jwt.accessExpiry,
        });
        const refreshTokenRaw = crypto_1.default.randomBytes(40).toString('hex');
        const refreshToken = jsonwebtoken_1.default.sign({ ...payload, ...(sid ? { sid } : {}), tokenSalt: refreshTokenRaw }, index_js_1.config.jwt.refreshSecret, { expiresIn: index_js_1.config.jwt.refreshExpiry });
        const refreshTokenHash = crypto_1.default.createHash('sha256').update(refreshToken).digest('hex');
        return { accessToken, refreshToken, refreshTokenHash };
    }
    static verifyAccessToken(token) {
        return jsonwebtoken_1.default.verify(token, index_js_1.config.jwt.accessSecret);
    }
    static verifyRefreshToken(token) {
        return jsonwebtoken_1.default.verify(token, index_js_1.config.jwt.refreshSecret);
    }
    static hashToken(token) {
        return crypto_1.default.createHash('sha256').update(token).digest('hex');
    }
    static async hashPassword(password) {
        return bcryptjs_1.default.hash(password, 12);
    }
    static async comparePassword(password, hash) {
        return bcryptjs_1.default.compare(password, hash);
    }
    static generateOtp(digits = 6) {
        const min = Math.pow(10, digits - 1);
        const max = Math.pow(10, digits) - 1;
        return crypto_1.default.randomInt(min, max + 1).toString();
    }
    static hashOtp(otp) {
        return crypto_1.default.createHash('sha256').update(otp).digest('hex');
    }
    static partnerPinCipherKey() {
        const secret = process.env.PARTNER_PIN_ENCRYPTION_KEY || index_js_1.config.jwt.accessSecret;
        return crypto_1.default.createHash('sha256').update(secret).digest();
    }
    static encryptPartnerPin(pin) {
        const iv = crypto_1.default.randomBytes(12);
        const cipher = crypto_1.default.createCipheriv('aes-256-gcm', TokenService.partnerPinCipherKey(), iv);
        const encrypted = Buffer.concat([cipher.update(pin, 'utf8'), cipher.final()]);
        const tag = cipher.getAuthTag();
        return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
    }
    static decryptPartnerPin(payload) {
        if (!payload || typeof payload !== 'string')
            return null;
        const parts = payload.split(':');
        if (parts.length !== 4 || parts[0] !== 'v1')
            return null;
        try {
            const iv = Buffer.from(parts[1], 'hex');
            const tag = Buffer.from(parts[2], 'hex');
            const encrypted = Buffer.from(parts[3], 'hex');
            const decipher = crypto_1.default.createDecipheriv('aes-256-gcm', TokenService.partnerPinCipherKey(), iv);
            decipher.setAuthTag(tag);
            return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
        }
        catch {
            return null;
        }
    }
}
exports.TokenService = TokenService;
//# sourceMappingURL=tokenService.js.map