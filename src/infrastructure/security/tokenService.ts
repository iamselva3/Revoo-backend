import jwt, { SignOptions } from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { config } from '../../config/index.js';
import { AdminRole } from '../../shared/types.js';

export interface CustomerTokenPayload {
  userId: string;
  phone?: string;
  email?: string;
  type: 'CUSTOMER';
}

export interface AdminTokenPayload {
  adminId: string;
  email: string;
  role: AdminRole;
  fullName: string;
  type: 'ADMIN';
}

/** Pickup partner signed in to the partner app (genietn.in/partner). */
export interface PartnerTokenPayload {
  employeeId: string;
  fullName: string;
  employeeCode: string;
  type: 'PARTNER';
  tv?: number;
}

/** A partner stays signed in continuously until they sign out or Admin resets their PIN / disables access. */
export const PARTNER_SESSION_HOURS = 24 * 365;

export class TokenService {
  public static generatePartnerToken(payload: PartnerTokenPayload): string {
    return jwt.sign(payload, config.jwt.accessSecret, { expiresIn: '365d' as any });
  }

  /**
   * @param sid Session id embedded in the refresh token, identifying the device/browser session
   *            it belongs to (see CustomerSessionService).
   */
  public static generateCustomerTokenPair(payload: CustomerTokenPayload, sid?: string): {
    accessToken: string;
    refreshToken: string;
    refreshTokenHash: string;
  } {
    const accessToken = jwt.sign(payload, config.jwt.accessSecret, {
      expiresIn: config.jwt.accessExpiry as any,
    });

    const refreshTokenRaw = crypto.randomBytes(40).toString('hex');
    const refreshToken = jwt.sign(
      { ...payload, ...(sid ? { sid } : {}), tokenSalt: refreshTokenRaw },
      config.jwt.refreshSecret,
      { expiresIn: config.jwt.refreshExpiry as any }
    );

    const refreshTokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');

    return { accessToken, refreshToken, refreshTokenHash };
  }

  /** @param sid Session id of the admin's device/browser session (see AdminSessionService). */
  public static generateAdminTokenPair(payload: AdminTokenPayload, sid?: string): {
    accessToken: string;
    refreshToken: string;
    refreshTokenHash: string;
  } {
    const accessToken = jwt.sign(payload, config.jwt.accessSecret, {
      expiresIn: config.jwt.accessExpiry as any,
    });

    const refreshTokenRaw = crypto.randomBytes(40).toString('hex');
    const refreshToken = jwt.sign(
      { ...payload, ...(sid ? { sid } : {}), tokenSalt: refreshTokenRaw },
      config.jwt.refreshSecret,
      { expiresIn: config.jwt.refreshExpiry as any }
    );

    const refreshTokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');

    return { accessToken, refreshToken, refreshTokenHash };
  }

  public static verifyAccessToken<T = any>(token: string): T {
    return jwt.verify(token, config.jwt.accessSecret) as T;
  }

  public static verifyRefreshToken<T = any>(token: string): T {
    return jwt.verify(token, config.jwt.refreshSecret) as T;
  }

  public static hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  public static async hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, 12);
  }

  public static async comparePassword(password: string, hash: string): Promise<boolean> {
    return bcrypt.compare(password, hash);
  }

  public static generateOtp(digits = 6): string {
    const min = Math.pow(10, digits - 1);
    const max = Math.pow(10, digits) - 1;
    return crypto.randomInt(min, max + 1).toString();
  }

  public static hashOtp(otp: string): string {
    return crypto.createHash('sha256').update(otp).digest('hex');
  }

  private static partnerPinCipherKey(): Buffer {
    const secret = process.env.PARTNER_PIN_ENCRYPTION_KEY || config.jwt.accessSecret;
    return crypto.createHash('sha256').update(secret).digest();
  }

  public static encryptPartnerPin(pin: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', TokenService.partnerPinCipherKey(), iv);
    const encrypted = Buffer.concat([cipher.update(pin, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  public static decryptPartnerPin(payload?: string | null): string | null {
    if (!payload || typeof payload !== 'string') return null;
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') return null;
    try {
      const iv = Buffer.from(parts[1], 'hex');
      const tag = Buffer.from(parts[2], 'hex');
      const encrypted = Buffer.from(parts[3], 'hex');
      const decipher = crypto.createDecipheriv('aes-256-gcm', TokenService.partnerPinCipherKey(), iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
}

