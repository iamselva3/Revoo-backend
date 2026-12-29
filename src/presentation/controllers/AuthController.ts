import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { TokenService } from '../../infrastructure/security/tokenService.js';
import { GoogleAuthService } from '../../infrastructure/security/GoogleAuthService.js';
import { CustomerSessionService } from '../../infrastructure/security/CustomerSessionService.js';
import { AdminSessionService } from '../../infrastructure/security/AdminSessionService.js';
import { UserModel } from '../../infrastructure/database/models/User.js';
import { AdminUserModel } from '../../infrastructure/database/models/AdminUser.js';
import { OtpRecordModel } from '../../infrastructure/database/models/OtpRecord.js';
import { EmailOtpLimitModel } from '../../infrastructure/database/models/EmailOtpLimit.js';
import { BuybackRequestModel } from '../../infrastructure/database/models/BuybackRequest.js';
import { NotificationService } from '../../infrastructure/notifications/NotificationService.js';
import { eraseCustomerAccount } from '../../infrastructure/security/eraseCustomerAccount.js';
import {
  ensureReviewerDemoData,
  isPlayReviewerEmail,
  verifyPlayReviewerCode,
} from '../../infrastructure/security/playReviewer.js';
import { AppError, UserStatus } from '../../shared/types.js';
import { logAuditEvent } from '../middlewares/audit.middleware.js';
import { AuthenticatedCustomerRequest, AuthenticatedAdminRequest } from '../middlewares/auth.middleware.js';
import { config } from '../../config/index.js';
import { normalizeIndianMobile, phoneLookupCandidates } from '../../shared/contact.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EMAIL_OTP_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_EMAIL_OTP_PER_24H = 3;

async function generateUniqueReferralCode(nameHint?: string): Promise<string> {
  const baseName =
    String(nameHint || 'REVOO')
      .replace(/[^a-zA-Z]/g, '')
      .toUpperCase()
      .slice(0, 5) || 'REVOO';

  for (let attempt = 0; attempt < 8; attempt++) {
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const candidate = `REV-${baseName}${suffix}`;
    const exists = await UserModel.exists({ referralCode: candidate });
    if (!exists) return candidate;
  }

  return `REV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export class AuthController {
  public static async requestCustomerOtp(req: Request, res: Response, next: NextFunction) {
    try {
      const { channel } = req.body || {};
      const rawDest = req.body?.destination ?? req.body?.phone ?? req.body?.email;
      if (channel !== 'EMAIL' && channel !== 'WHATSAPP') {
        return next(new AppError('Unsupported verification channel.', 400));
      }
      if (!rawDest || typeof rawDest !== 'string') {
        return next(new AppError('Phone number or email destination is required.', 400));
      }

      let normalizedDest = '';
      let emailLimitDoc: any = null;
      const now = new Date();
      if (channel === 'EMAIL') {
        normalizedDest = rawDest.toLowerCase().trim();
        if (!EMAIL_PATTERN.test(normalizedDest)) {
          return next(new AppError('Please enter a valid email address.', 400));
        }

        if (isPlayReviewerEmail(normalizedDest)) {
          const reviewerLimit = await EmailOtpLimitModel.findOne({ email: `reviewer:${normalizedDest}` });
          if (reviewerLimit?.lockedUntil && reviewerLimit.lockedUntil > now) {
            return next(new AppError('Too many failed reviewer verification attempts. Please try again later.', 429));
          }
          return res.status(200).json({
            success: true,
            message: 'Verification code ready. Please enter your reviewer access code.',
            data: {
              destination: normalizedDest,
              channel,
              resendCooldownSeconds: 0,
              expiresInSeconds: 300,
            },
          });
        }

        // Security & Resend-quota protection: >3 sign-in code requests for an email locks that email for 24 hours.
        emailLimitDoc = await EmailOtpLimitModel.findOne({ email: normalizedDest });
        if (emailLimitDoc?.lockedUntil && emailLimitDoc.lockedUntil > now) {
          return next(
            new AppError(
              'Too many sign-in code requests for this email. It is locked for 24 hours. Please continue with Google or try again tomorrow.',
              429
            )
          );
        }
        if (
          emailLimitDoc &&
          now.getTime() - emailLimitDoc.windowStartedAt.getTime() < EMAIL_OTP_WINDOW_MS &&
          emailLimitDoc.requestCount >= MAX_EMAIL_OTP_PER_24H
        ) {
          const lockUntil = new Date(now.getTime() + EMAIL_OTP_WINDOW_MS);
          emailLimitDoc.lockedUntil = lockUntil;
          emailLimitDoc.expiresAt = lockUntil;
          await emailLimitDoc.save();
          return next(
            new AppError(
              'You have requested more than 3 sign-in codes for this email. For security, this email is locked for 24 hours. Please continue with Google.',
              429
            )
          );
        }
      } else {
        const mobile = normalizeIndianMobile(rawDest);
        if (!mobile) {
          return next(new AppError('Please enter a valid 10-digit Indian mobile number.', 400));
        }
        normalizedDest = mobile;
      }

      // Check recent OTP request to throttle resends (60s cooldown)
      const existingOtp = await OtpRecordModel.findOne({
        destination: normalizedDest,
        channel,
        isUsed: false,
        expiresAt: { $gt: new Date() },
      }).sort({ createdAt: -1 });

      if (existingOtp && existingOtp.resendAvailableAt > new Date()) {
        const remainingSeconds = Math.ceil((existingOtp.resendAvailableAt.getTime() - Date.now()) / 1000);
        return next(new AppError(`Please wait ${remainingSeconds} seconds before requesting a new code.`, 429));
      }

      // Generate 6-digit cryptographic OTP
      const otp = TokenService.generateOtp(6);
      const otpHash = TokenService.hashOtp(otp);

      const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes
      const resendAvailableAt = new Date(Date.now() + 60 * 1000); // 60 seconds

      const otpRecord = await OtpRecordModel.create({
        destination: normalizedDest,
        channel,
        otpHash,
        attempts: 0,
        maxAttempts: 3,
        expiresAt,
        resendAvailableAt,
        isUsed: false,
      });

      // Dispatch through NotificationService (Resend for EMAIL)
      const dispatchResult = await NotificationService.sendOtp(normalizedDest, channel, otp, 5);
      if (!dispatchResult.success) {
        // Don't leave an undeliverable code blocking the resend cooldown
        await OtpRecordModel.deleteOne({ _id: otpRecord._id });
        return next(new AppError(dispatchResult.message, 503));
      }

      if (channel === 'EMAIL') {
        const withinWindow =
          emailLimitDoc && now.getTime() - emailLimitDoc.windowStartedAt.getTime() < EMAIL_OTP_WINDOW_MS;
        const windowStartedAt = withinWindow ? emailLimitDoc.windowStartedAt : now;
        const nextCount = withinWindow ? emailLimitDoc.requestCount + 1 : 1;
        const expiresAt24h = new Date(windowStartedAt.getTime() + EMAIL_OTP_WINDOW_MS);
        await EmailOtpLimitModel.findOneAndUpdate(
          { email: normalizedDest },
          {
            $set: {
              requestCount: nextCount,
              windowStartedAt,
              lockedUntil: null,
              expiresAt: expiresAt24h,
            },
          },
          { upsert: true }
        );
      }

      // The account itself is created only after the code is verified (see verifyCustomerOtp).
      res.status(200).json({
        success: true,
        message: dispatchResult.message,
        data: {
          destination: normalizedDest,
          channel,
          resendCooldownSeconds: 60,
          expiresInSeconds: 300,
          // Only expose the code in explicit local dev/test runs (never in deployed Render instances where NODE_ENV may be unset)
          ...(config.isLocalDevOrTest && !dispatchResult.delivered ? { devOtp: otp } : {}),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public static async verifyCustomerOtp(req: Request, res: Response, next: NextFunction) {
    try {
      const { channel, otp, fullName } = req.body || {};
      const rawDest = req.body?.destination ?? req.body?.phone ?? req.body?.email;
      if (channel !== 'EMAIL' && channel !== 'WHATSAPP') {
        return next(new AppError('Unsupported verification channel.', 400));
      }
      if (!rawDest || typeof rawDest !== 'string') {
        return next(new AppError('Phone number or email destination is required.', 400));
      }
      if (typeof otp !== 'string' || !/^\d{6}$/.test(otp.trim())) {
        return next(new AppError('Please enter the 6-digit verification code.', 400));
      }
      if (fullName !== undefined && typeof fullName !== 'string') {
        return next(new AppError('Full name must be a string.', 400));
      }

      let normalizedDest = '';
      let emailLimitDoc: any = null;
      const now = new Date();
      if (channel === 'EMAIL') {
        normalizedDest = rawDest.toLowerCase().trim();
        if (!EMAIL_PATTERN.test(normalizedDest)) {
          return next(new AppError('Please enter a valid email address.', 400));
        }

        if (isPlayReviewerEmail(normalizedDest)) {
          const check = await verifyPlayReviewerCode(normalizedDest, otp);
          if (!check.ok) {
            if (check.locked) {
              return next(new AppError('Too many failed reviewer verification attempts. Please try again later.', 429));
            }
            return next(
              new AppError(
                `Incorrect verification code. ${check.remainingAttempts ?? 0} attempts remaining.`,
                400
              )
            );
          }

          let user = await UserModel.findOne({ email: normalizedDest });
          if (!user) {
            user = await UserModel.create({
              email: normalizedDest,
              fullName: 'Google Play Reviewer',
              authProvider: 'email_otp',
              isVerified: true,
              status: UserStatus.ACTIVE,
            });
          } else {
            if (user.status !== UserStatus.ACTIVE) {
              return next(new AppError('Your account has been deactivated. Please contact support.', 403));
            }
            user.isVerified = true;
            await user.save();
          }

          await ensureReviewerDemoData(user);
          const tokenPair = await CustomerSessionService.issue(user, req.get('user-agent'), 'EMAIL_OTP');
          return res.status(200).json({
            success: true,
            message: 'Authentication successful.',
            data: {
              user: {
                id: user._id,
                fullName: user.fullName,
                phone: user.phone,
                email: user.email,
                isVerified: user.isVerified,
                address: user.address,
              },
              tokens: {
                accessToken: tokenPair.accessToken,
                refreshToken: tokenPair.refreshToken,
              },
            },
          });
        }

        // Security & Resend-quota protection: >3 sign-in code requests for an email locks that email for 24 hours.
        emailLimitDoc = await EmailOtpLimitModel.findOne({ email: normalizedDest });
        if (emailLimitDoc?.lockedUntil && emailLimitDoc.lockedUntil > now) {
          return next(
            new AppError(
              'Too many sign-in code requests for this email. It is locked for 24 hours. Please continue with Google or try again tomorrow.',
              429
            )
          );
        }
        if (
          emailLimitDoc &&
          now.getTime() - emailLimitDoc.windowStartedAt.getTime() < EMAIL_OTP_WINDOW_MS &&
          emailLimitDoc.requestCount >= MAX_EMAIL_OTP_PER_24H
        ) {
          const lockUntil = new Date(now.getTime() + EMAIL_OTP_WINDOW_MS);
          emailLimitDoc.lockedUntil = lockUntil;
          emailLimitDoc.expiresAt = lockUntil;
          await emailLimitDoc.save();
          return next(
            new AppError(
              'You have requested more than 3 sign-in codes for this email. For security, this email is locked for 24 hours. Please continue with Google.',
              429
            )
          );
        }
      } else {
        const mobile = normalizeIndianMobile(rawDest);
        if (!mobile) {
          return next(new AppError('Please enter a valid 10-digit Indian mobile number.', 400));
        }
        normalizedDest = mobile;
      }

      const otpRecord = await OtpRecordModel.findOne({
        destination: normalizedDest,
        channel,
        isUsed: false,
        expiresAt: { $gt: new Date() },
      }).sort({ createdAt: -1 });

      if (!otpRecord) {
        return next(new AppError('OTP expired or not found. Please request a new code.', 400));
      }

      if (otpRecord.attempts >= otpRecord.maxAttempts) {
        return next(new AppError('Maximum OTP verification attempts exceeded. Please request a new code.', 429));
      }

      const inputHash = TokenService.hashOtp(otp.trim());
      if (inputHash !== otpRecord.otpHash) {
        const updated = await OtpRecordModel.findOneAndUpdate(
          { _id: otpRecord._id, isUsed: false, attempts: { $lt: otpRecord.maxAttempts } },
          { $inc: { attempts: 1 } },
          { new: true }
        );
        if (!updated) {
          return next(new AppError('Maximum OTP verification attempts exceeded. Please request a new code.', 429));
        }
        return next(
          new AppError(
            `Incorrect verification code. ${Math.max(0, updated.maxAttempts - updated.attempts)} attempts remaining.`,
            400
          )
        );
      }

      // Atomically mark OTP used so concurrent replay requests cannot both succeed
      const claimedOtp = await OtpRecordModel.findOneAndUpdate(
        {
          _id: otpRecord._id,
          isUsed: false,
          attempts: { $lt: otpRecord.maxAttempts },
          expiresAt: { $gt: new Date() },
        },
        { $set: { isUsed: true } },
        { new: true }
      );
      if (!claimedOtp) {
        return next(new AppError('OTP expired or already used. Please request a new code.', 400));
      }

      // Find or create customer (match legacy unnormalized phone formats too, store canonical)
      const query =
        channel === 'EMAIL'
          ? { email: normalizedDest }
          : { phone: { $in: phoneLookupCandidates(normalizedDest) } };
      let user = await UserModel.findOne(query);

      const cleanFullName = typeof fullName === 'string' ? fullName.trim() : undefined;
      if (!user) {
        user = await UserModel.create({
          ...(channel === 'EMAIL' ? { email: normalizedDest } : { phone: normalizedDest }),
          fullName: cleanFullName || (channel === 'EMAIL' ? normalizedDest.split('@')[0] : 'Revoo User'),
          authProvider: channel === 'EMAIL' ? 'email_otp' : 'whatsapp_otp',
          isVerified: true,
          status: UserStatus.ACTIVE,
        });
      } else {
        if (user.status !== UserStatus.ACTIVE) {
          return next(new AppError('Your account has been deactivated. Please contact support.', 403));
        }
        user.isVerified = true;
        if (channel === 'WHATSAPP' && user.phone !== normalizedDest) {
          user.phone = normalizedDest;
        }
        if (cleanFullName && !user.fullName) {
          user.fullName = cleanFullName;
        }
        await user.save();
      }

      const tokenPair = await CustomerSessionService.issue(
        user,
        req.get('user-agent'),
        channel === 'EMAIL' ? 'EMAIL_OTP' : 'WHATSAPP_OTP'
      );

      res.status(200).json({
        success: true,
        message: 'Authentication successful.',
        data: {
          user: {
            id: user._id,
            fullName: user.fullName,
            phone: user.phone,
            email: user.email,
            isVerified: user.isVerified,
            address: user.address,
          },
          tokens: {
            accessToken: tokenPair.accessToken,
            refreshToken: tokenPair.refreshToken,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public static async customerPasswordLogin(req: Request, res: Response, next: NextFunction) {
    try {
      const { identifier, password } = req.body || {};
      if (typeof identifier !== 'string' || typeof password !== 'string' || !identifier.trim() || !password) {
        return next(new AppError('Please provide your email/phone and password.', 400));
      }

      const trimmedId = identifier.trim();
      const isEmail = trimmedId.includes('@');
      let query: Record<string, any>;
      if (isEmail) {
        const normalizedEmail = trimmedId.toLowerCase();
        if (!EMAIL_PATTERN.test(normalizedEmail)) {
          return next(new AppError('Please enter a valid email address.', 400));
        }
        query = { email: normalizedEmail };
      } else {
        const mobile = normalizeIndianMobile(trimmedId);
        if (!mobile) {
          return next(new AppError('Please enter a valid email address or 10-digit Indian mobile number.', 400));
        }
        query = { phone: { $in: phoneLookupCandidates(mobile) } };
      }

      const user = await UserModel.findOne(query).select('+passwordHash');

      if (!user) {
        return next(new AppError('No account found with this email or phone. Please sign up or sign in with OTP.', 401));
      }

      if (!user.passwordHash) {
        return next(new AppError('This account was created via OTP or Google. Please sign in using OTP or Google.', 401));
      }

      const isMatch = await TokenService.comparePassword(password, user.passwordHash);
      if (!isMatch) {
        return next(new AppError('Incorrect password. Please verify and try again.', 401));
      }

      if (user.status !== UserStatus.ACTIVE) {
        return next(new AppError('Your account has been deactivated. Please contact support.', 403));
      }

      await user.save();
      const tokenPair = await CustomerSessionService.issue(user, req.get('user-agent'), 'PASSWORD');

      res.status(200).json({
        success: true,
        message: 'Sign in successful.',
        data: {
          user: {
            id: user._id,
            fullName: user.fullName,
            phone: user.phone,
            email: user.email,
            isVerified: user.isVerified,
            address: user.address,
          },
          tokens: {
            accessToken: tokenPair.accessToken,
            refreshToken: tokenPair.refreshToken,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public static async customerSignup(req: Request, res: Response, next: NextFunction) {
    try {
      const { fullName, identifier, password, referralCode } = req.body || {};
      if (
        typeof fullName !== 'string' ||
        typeof identifier !== 'string' ||
        typeof password !== 'string' ||
        (referralCode !== undefined && typeof referralCode !== 'string')
      ) {
        return next(new AppError('Full name, email or phone, and password are required.', 400));
      }

      const cleanName = fullName.replace(/\s+/g, ' ').trim();
      const trimmedId = identifier.trim();
      if (!cleanName || !trimmedId || !password) {
        return next(new AppError('Full name, email or phone, and password are required.', 400));
      }
      if (cleanName.length < 2) {
        return next(new AppError('Please enter your full name (at least 2 characters).', 400));
      }
      if (password.length < 6) {
        return next(new AppError('Password must be at least 6 characters long.', 400));
      }

      const isEmail = trimmedId.includes('@');
      let normalizedDest = '';
      let lookupQuery: Record<string, any>;
      if (isEmail) {
        normalizedDest = trimmedId.toLowerCase();
        if (!EMAIL_PATTERN.test(normalizedDest)) {
          return next(new AppError('Please enter a valid email address.', 400));
        }
        lookupQuery = { email: normalizedDest };
      } else {
        const mobile = normalizeIndianMobile(trimmedId);
        if (!mobile) {
          return next(new AppError('Please enter a valid email address or 10-digit Indian mobile number.', 400));
        }
        normalizedDest = mobile;
        lookupQuery = { phone: { $in: phoneLookupCandidates(mobile) } };
      }

      const existingUser = await UserModel.findOne(lookupQuery);
      // Never allow signup to overwrite an existing OTP or Google account lacking passwordHash
      if (existingUser) {
        return next(new AppError('An account with this email/phone already exists. Please sign in.', 400));
      }

      const passwordHash = await TokenService.hashPassword(password);
      const userReferralCode = await generateUniqueReferralCode(cleanName);

      let referrerUser = null;
      if (referralCode && referralCode.trim()) {
        referrerUser = await UserModel.findOne({ referralCode: referralCode.toUpperCase().trim() });
        if (referrerUser) {
          referrerUser.referredCount = (referrerUser.referredCount || 0) + 1;
          referrerUser.referralPoints = (referrerUser.referralPoints || 0) + 500;
          await referrerUser.save();
        }
      }

      const user = await UserModel.create({
        fullName: cleanName,
        ...(isEmail ? { email: normalizedDest } : { phone: normalizedDest }),
        passwordHash,
        authProvider: 'local',
        isVerified: true,
        status: UserStatus.ACTIVE,
        referralCode: userReferralCode,
        referralPoints: referrerUser ? 1000 : 500, // 500 welcome points + 500 referral bonus if referred
        referredBy: referrerUser?.referralCode,
      });

      const tokenPair = await CustomerSessionService.issue(user, req.get('user-agent'), 'PASSWORD');

      res.status(201).json({
        success: true,
        message: 'Account created successfully.',
        data: {
          user: {
            id: user._id,
            fullName: user.fullName,
            phone: user.phone,
            email: user.email,
            isVerified: user.isVerified,
            address: user.address,
          },
          tokens: {
            accessToken: tokenPair.accessToken,
            refreshToken: tokenPair.refreshToken,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public static async customerGoogleAuth(req: Request, res: Response, next: NextFunction) {
    try {
      const { idToken, code, accessToken, referralCode } = req.body;

      // Identity must always be proven by Google. A client-supplied email alone is never trusted.
      let googleUser;
      if (idToken) {
        // Cryptographically signed Google ID Token (mobile app, One Tap)
        googleUser = await GoogleAuthService.verifyGoogleIdToken(idToken);
      } else if (code) {
        // OAuth 2.0 authorization code exchange
        googleUser = await GoogleAuthService.exchangeAuthCode(code);
      } else if (accessToken) {
        // OAuth 2.0 access token from the web token client; audience is checked server-side
        googleUser = await GoogleAuthService.verifyAccessToken(accessToken);
      } else {
        return next(new AppError('Google ID Token (idToken), authorization code (code), or access token is required for Google Sign-In.', 400));
      }

      if (!googleUser.isEmailVerified) {
        return next(new AppError('Your Google account email is not verified.', 401));
      }

      const email = googleUser.email;
      const fullName = googleUser.fullName;
      const googleId = googleUser.googleId;

      const normalizedEmail = email.toLowerCase().trim();
      let user = await UserModel.findOne({
        $or: [
          { googleId },
          { email: normalizedEmail },
        ],
      });

      if (!user) {
        let referrerUser = null;
        if (typeof referralCode === 'string' && referralCode.trim()) {
          referrerUser = await UserModel.findOne({ referralCode: referralCode.toUpperCase().trim() });
          if (referrerUser) {
            referrerUser.referredCount = (referrerUser.referredCount || 0) + 1;
            referrerUser.referralPoints = (referrerUser.referralPoints || 0) + 500;
            await referrerUser.save();
          }
        }

        const userReferralCode = await generateUniqueReferralCode(fullName || 'GOOGLE');

        user = await UserModel.create({
          fullName: fullName || normalizedEmail.split('@')[0],
          email: normalizedEmail,
          googleId,
          authProvider: 'google',
          isVerified: true,
          status: UserStatus.ACTIVE,
          referralCode: userReferralCode,
          referralPoints: referrerUser ? 1000 : 500,
          referredBy: referrerUser?.referralCode,
        });
      } else {
        if (user.status !== UserStatus.ACTIVE) {
          return next(new AppError('Your account has been deactivated. Please contact support.', 403));
        }
        if (!user.googleId) {
          user.googleId = googleId;
        }
        if (fullName && !user.fullName) {
          user.fullName = fullName;
        }
        user.isVerified = true;
        await user.save();
      }

      const tokenPair = await CustomerSessionService.issue(user, req.get('user-agent'), 'GOOGLE');

      res.status(200).json({
        success: true,
        message: 'Google Sign-in successful.',
        data: {
          user: {
            id: user._id,
            fullName: user.fullName,
            phone: user.phone,
            email: user.email,
            isVerified: user.isVerified,
            address: user.address,
            authProvider: user.authProvider,
            referralCode: user.referralCode,
          },
          tokens: {
            accessToken: tokenPair.accessToken,
            refreshToken: tokenPair.refreshToken,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public static async refreshCustomerToken(req: Request, res: Response, next: NextFunction) {
    try {
      const { refreshToken } = req.body || {};
      if (!refreshToken || typeof refreshToken !== 'string') {
        return next(new AppError('Refresh token is required.', 400));
      }

      let tokenPair: { accessToken: string; refreshToken: string } | null;
      try {
        tokenPair = await CustomerSessionService.rotate(refreshToken, req.get('user-agent'));
      } catch {
        return next(new AppError('Refresh token invalid or expired. Please log in again.', 401));
      }
      if (!tokenPair) {
        return next(new AppError('Your session has ended. Please log in again.', 401));
      }

      res.status(200).json({
        success: true,
        message: 'Token refreshed.',
        data: {
          accessToken: tokenPair.accessToken,
          refreshToken: tokenPair.refreshToken,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Ends this device's session. Works with an expired access token: the refresh token in the
   * body identifies the session. Older clients that only send the access token still clear the
   * legacy single-session token.
   */
  public static async customerLogout(req: Request, res: Response, next: NextFunction) {
    try {
      await CustomerSessionService.revoke(req.body?.refreshToken);

      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        try {
          const decoded = TokenService.verifyAccessToken<any>(authHeader.slice(7));
          if (decoded?.type === 'CUSTOMER' && decoded.userId) {
            await UserModel.findByIdAndUpdate(decoded.userId, { $unset: { refreshTokenHash: 1 } });
          }
        } catch {
          // expired/invalid access token: the refresh-token revoke above is enough
        }
      }
      res.status(200).json({ success: true, message: 'Logged out successfully.' });
    } catch (err) {
      next(err);
    }
  }

  public static async getCustomerProfile(req: AuthenticatedCustomerRequest, res: Response, next: NextFunction) {
    try {
      const user = await UserModel.findById(req.user?.id);
      if (!user) return next(new AppError('User not found', 404));

      // If user profile is missing a phone number, search their latest buyback request to sync
      if (!user.phone) {
        const latestReq = await BuybackRequestModel.findOne({ userId: user._id }).sort({ createdAt: -1 });
        if (latestReq) {
          const possiblePhone =
            (latestReq.customerDetails?.phone && latestReq.customerDetails.phone !== 'N/A' && latestReq.customerDetails.phone) ||
            (latestReq.pickupAddress as any)?.phone;
          const mobile = normalizeIndianMobile(possiblePhone);
          if (mobile) {
            const taken = await UserModel.exists({
              _id: { $ne: user._id },
              phone: { $in: phoneLookupCandidates(mobile) },
            });
            if (!taken) {
              user.phone = mobile;
              await user.save();
            }
          }
        }
      }

      res.status(200).json({
        success: true,
        data: {
          id: user._id,
          fullName: user.fullName,
          phone: user.phone,
          email: user.email,
          address: user.address,
          status: user.status,
          referralCode: user.referralCode,
          referralPoints: user.referralPoints ?? 500,
          createdAt: user.createdAt,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public static async getCustomerReferral(req: AuthenticatedCustomerRequest, res: Response, next: NextFunction) {
    try {
      const user = await UserModel.findById(req.user?.id);
      if (!user) return next(new AppError('User not found', 404));

      if (!user.referralCode) {
        user.referralCode = await generateUniqueReferralCode(user.fullName);
        user.referralPoints = user.referralPoints ?? 500;
        await user.save();
      }

      res.status(200).json({
        success: true,
        data: {
          referralCode: user.referralCode,
          referralPoints: user.referralPoints || 500,
          pointsValueInInr: user.referralPoints || 500,
          referredCount: user.referredCount || 0,
          bonusPerReferral: 500,
          shareText: `Hey! Sell or buy certified smartphones on Genie with highest valuation and instant UPI payout. Use my referral code ${user.referralCode} to get ₹500 extra bonus! Visit: https://genietn.in`,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public static async updateCustomerProfile(req: AuthenticatedCustomerRequest, res: Response, next: NextFunction) {
    try {
      // Customers may edit their name, mobile number and saved address. Email is the login
      // identity (Google / email OTP) and is intentionally not editable here.
      const { fullName, phone, address } = req.body;
      const updates: Record<string, any> = {};

      if (fullName !== undefined) {
        const name = String(fullName).replace(/\s+/g, ' ').trim();
        if (name.length < 2 || name.length > 60) {
          return next(new AppError('Please enter your full name (2 to 60 characters).', 400));
        }
        updates.fullName = name;
      }

      if (phone !== undefined) {
        const mobile = normalizeIndianMobile(phone);
        if (!mobile) {
          return next(new AppError('Please enter a valid 10-digit Indian mobile number.', 400));
        }
        // One mobile number per account, so phone-based sign-in can never land in someone else's account
        const taken = await UserModel.exists({
          _id: { $ne: req.user?.id },
          phone: { $in: phoneLookupCandidates(mobile) },
        });
        if (taken) {
          return next(new AppError('This mobile number is already linked to another Genie account.', 409));
        }
        updates.phone = mobile;
      }

      if (address && typeof address === 'object') updates.address = address;

      const user = await UserModel.findByIdAndUpdate(req.user?.id, { $set: updates }, { new: true, runValidators: true });
      if (!user) return next(new AppError('User not found', 404));

      res.status(200).json({
        success: true,
        message: 'Profile updated successfully.',
        data: {
          id: user._id,
          fullName: user.fullName,
          phone: user.phone,
          email: user.email,
          address: user.address,
          status: user.status,
          referralCode: user.referralCode,
          createdAt: user.createdAt,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * DELETE /api/v1/auth/customer/account
   * Permanently deletes the signed-in customer's account, sessions and OTP records (Play Store requirement),
   * while cancelling pending uncollected pickups and stripping personal contact PII from retained records.
   */
  public static async deleteCustomerAccount(req: AuthenticatedCustomerRequest, res: Response, next: NextFunction) {
    try {
      const userId = req.user?.id;
      const user = await UserModel.findById(userId);
      if (!user) return next(new AppError('User not found', 404));

      await eraseCustomerAccount(user);

      res.status(200).json({
        success: true,
        message: 'Your account has been deleted. Limited records may be retained for fulfillment or legal obligations.',
      });
    } catch (err) {
      next(err);
    }
  }

  // --- Admin Authentication ---
  public static async adminLogin(req: Request, res: Response, next: NextFunction) {
    try {
      const { email, password } = req.body || {};
      if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
        return next(new AppError('Email and password are required.', 400));
      }
      const lowerEmail = email.toLowerCase().trim();
      if (isPlayReviewerEmail(lowerEmail)) {
        return next(new AppError('Invalid email or password credentials.', 401));
      }
      let admin: any = await AdminUserModel.findOne({ email: lowerEmail }).select('+passwordHash');
      if (!admin && (lowerEmail.endsWith('@genie.com') || lowerEmail.endsWith('@genie.in'))) {
        admin = await AdminUserModel.findOne({
          email: lowerEmail.replace('@genie.com', '@revoo.com').replace('@genie.in', '@revoo.com'),
        }).select('+passwordHash');
      }

      if (!admin || !admin.isActive) {
        return next(new AppError('Invalid email or password credentials.', 401));
      }

      const isMatch = await TokenService.comparePassword(password, admin.passwordHash);
      if (!isMatch) {
        return next(new AppError('Invalid email or password credentials.', 401));
      }

      // Each sign-in is its own session: logging in elsewhere never logs this device out
      const tokenPair = await AdminSessionService.issue(admin, req.get('user-agent'));
      admin.lastLogin = new Date();
      await AdminUserModel.updateOne({ _id: admin._id }, { $set: { lastLogin: admin.lastLogin } });

      await logAuditEvent({
        req,
        actorType: 'ADMIN',
        actorId: admin._id.toString(),
        actorEmail: admin.email,
        action: 'ADMIN_LOGIN',
        resourceType: 'AdminUser',
        resourceId: admin._id.toString(),
      });

      res.status(200).json({
        success: true,
        message: 'Admin authenticated successfully.',
        data: {
          admin: {
            id: admin._id,
            fullName: admin.fullName,
            email: admin.email,
            role: admin.role,
            lastLogin: admin.lastLogin,
          },
          tokens: {
            accessToken: tokenPair.accessToken,
            refreshToken: tokenPair.refreshToken,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public static async adminRefreshToken(req: Request, res: Response, next: NextFunction) {
    try {
      const { refreshToken } = req.body || {};
      if (!refreshToken) return next(new AppError('Admin session expired. Please log in again.', 401));
      const tokenPair = await AdminSessionService.rotate(refreshToken, req.get('user-agent'));
      if (!tokenPair) return next(new AppError('Invalid or expired admin refresh token.', 401));

      res.status(200).json({
        success: true,
        message: 'Admin token refreshed.',
        data: {
          accessToken: tokenPair.accessToken,
          refreshToken: tokenPair.refreshToken,
        },
      });
    } catch (err) {
      next(new AppError('Admin session expired. Please log in again.', 401));
    }
  }

  public static async adminLogout(req: Request, res: Response, next: NextFunction) {
    try {
      // Ends only this device's session (works even after the access token has expired)
      await AdminSessionService.revoke(req.body?.refreshToken);
      res.status(200).json({ success: true, message: 'Admin logged out successfully.' });
    } catch (err) {
      next(err);
    }
  }

  public static async getAdminProfile(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const admin = await AdminUserModel.findById(req.admin?.id);
      if (!admin) return next(new AppError('Admin not found', 404));

      res.status(200).json({
        success: true,
        data: {
          id: admin._id,
          fullName: admin.fullName,
          email: admin.email,
          role: admin.role,
          lastLogin: admin.lastLogin,
        },
      });
    } catch (err) {
      next(err);
    }
  }
}

