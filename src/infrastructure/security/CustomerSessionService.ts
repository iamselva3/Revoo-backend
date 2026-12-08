import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { UserModel } from '../database/models/User.js';
import { TokenService } from './tokenService.js';
import { config } from '../../config/index.js';
import { UserStatus } from '../../shared/types.js';

/**
 * Per-device customer sessions.
 *
 * Each sign-in creates its own session (stored on the user), so signing in on the phone app or
 * another browser never invalidates an existing one. Refresh tokens carry the session id (`sid`)
 * and rotate on every use:
 *   - presenting the current token rotates it;
 *   - presenting the token rotated away within GRACE_MS is accepted too, which absorbs
 *     two tabs/requests refreshing at the same moment;
 *   - presenting any older token is treated as token reuse and ends that one session only.
 */
export type CustomerLoginMethod = 'GOOGLE' | 'EMAIL_OTP' | 'WHATSAPP_OTP' | 'PASSWORD';

export class CustomerSessionService {
  static readonly MAX_SESSIONS = 10;
  static readonly GRACE_MS = 2 * 60 * 1000;

  private static payloadFor(user: { _id: any; phone?: string; email?: string }) {
    return {
      userId: user._id.toString(),
      phone: user.phone,
      email: user.email,
      type: 'CUSTOMER' as const,
    };
  }

  /** The refresh token that replaces `previous` (identical every time for the same inputs). */
  private static successorRefreshToken(
    user: { _id: any; phone?: string; email?: string },
    sid: string,
    previous: string,
    issuedAtSec: number
  ): string {
    const salt = crypto.createHmac('sha256', config.jwt.refreshSecret).update(previous).digest('hex');
    return jwt.sign(
      { ...CustomerSessionService.payloadFor(user), sid, tokenSalt: salt, iat: issuedAtSec },
      config.jwt.refreshSecret,
      { expiresIn: config.jwt.refreshExpiry as any }
    );
  }

  private static accessTokenFor(user: { _id: any; phone?: string; email?: string }, sid: string): string {
    return TokenService.generateCustomerTokenPair(CustomerSessionService.payloadFor(user), sid).accessToken;
  }

  /** Creates a new device session and returns its token pair (recording login method & timestamp on interactive sign-ins). */
  static async issue(
    user: { _id: any; phone?: string; email?: string },
    userAgent?: string,
    loginMethod?: CustomerLoginMethod
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const sid = crypto.randomUUID();
    const pair = TokenService.generateCustomerTokenPair(CustomerSessionService.payloadFor(user), sid);
    const now = new Date();

    await UserModel.updateOne(
      { _id: user._id },
      {
        ...(loginMethod
          ? {
              $set: { lastLoginAt: now, lastLoginMethod: loginMethod },
              $inc: { loginCount: 1 },
            }
          : {}),
        $push: {
          sessions: {
            $each: [
              {
                sid,
                hash: pair.refreshTokenHash,
                createdAt: now,
                lastUsedAt: now,
                userAgent: userAgent?.slice(0, 200),
              },
            ],
            $slice: -CustomerSessionService.MAX_SESSIONS, // keep the most recent devices
          },
        },
      }
    );

    return { accessToken: pair.accessToken, refreshToken: pair.refreshToken };
  }

  /**
   * Exchanges a refresh token for a new pair. Returns null when the session is unknown,
   * revoked, or the token was reused; throws if the token itself is invalid/expired.
   */
  static async rotate(
    refreshToken: string,
    userAgent?: string
  ): Promise<{ accessToken: string; refreshToken: string } | null> {
    const decoded = TokenService.verifyRefreshToken<any>(refreshToken);
    if (decoded?.type !== 'CUSTOMER') return null;

    const hash = TokenService.hashToken(refreshToken);

    // Optimistic concurrency: each write only applies if the session is unchanged since we read
    // it; if another refresh won the race, re-read and try again.
    for (let attempt = 0; attempt < 4; attempt++) {
      const user = await UserModel.findById(decoded.userId).select('+sessions +refreshTokenHash');
      // Same rule as the auth middleware: only suspended accounts are refused
      if (!user || user.status === UserStatus.BLOCKED) return null;

      // Tokens issued before per-device sessions existed: accept the current legacy token once
      // and move it into a proper session.
      if (!decoded.sid) {
        if (!user.refreshTokenHash || user.refreshTokenHash !== hash) return null;
        const claimed = await UserModel.updateOne(
          { _id: user._id, refreshTokenHash: hash },
          { $unset: { refreshTokenHash: 1 } }
        );
        if (claimed.modifiedCount === 0) return null;
        return CustomerSessionService.issue(user, userAgent);
      }

      const session = (user.sessions || []).find((s) => s.sid === decoded.sid);
      if (!session) return null;

      const now = Date.now();
      const isCurrent = session.hash === hash;
      const isJustRotated =
        session.prevHash === hash &&
        session.rotatedAt &&
        now - new Date(session.rotatedAt).getTime() < CustomerSessionService.GRACE_MS;

      if (isJustRotated) {
        // Another request already rotated this token moments ago: hand out the same successor.
        const issuedAtSec = Math.floor(new Date(session.rotatedAt!).getTime() / 1000);
        const successor = CustomerSessionService.successorRefreshToken(user, decoded.sid, refreshToken, issuedAtSec);
        if (TokenService.hashToken(successor) === session.hash) {
          return { accessToken: CustomerSessionService.accessTokenFor(user, decoded.sid), refreshToken: successor };
        }
        // Account identity fields changed in between (e.g. phone/email synced): rotate normally.
      }

      if (!isCurrent && !isJustRotated) {
        // An old refresh token came back: assume it leaked and end this session only.
        await UserModel.updateOne({ _id: user._id }, { $pull: { sessions: { sid: decoded.sid } } });
        return null;
      }

      const issuedAtSec = Math.floor(now / 1000);
      const successor = CustomerSessionService.successorRefreshToken(user, decoded.sid, refreshToken, issuedAtSec);
      const result = await UserModel.updateOne(
        { _id: user._id, sessions: { $elemMatch: { sid: decoded.sid, hash: session.hash } } },
        {
          $set: {
            'sessions.$.prevHash': hash,
            'sessions.$.hash': TokenService.hashToken(successor),
            'sessions.$.rotatedAt': new Date(issuedAtSec * 1000),
            'sessions.$.lastUsedAt': new Date(now),
          },
        }
      );
      if (result.modifiedCount === 1) {
        return { accessToken: CustomerSessionService.accessTokenFor(user, decoded.sid), refreshToken: successor };
      }
      // Lost the race to a concurrent refresh: loop and evaluate against the fresh state.
    }
    return null;
  }

  /** Ends the session a refresh token belongs to (logout on this device). Never throws. */
  static async revoke(refreshToken?: string): Promise<void> {
    if (!refreshToken) return;
    try {
      const decoded = TokenService.verifyRefreshToken<any>(refreshToken);
      if (decoded?.type !== 'CUSTOMER') return;
      if (decoded.sid) {
        await UserModel.updateOne({ _id: decoded.userId }, { $pull: { sessions: { sid: decoded.sid } } });
      } else {
        await UserModel.updateOne(
          { _id: decoded.userId, refreshTokenHash: TokenService.hashToken(refreshToken) },
          { $unset: { refreshTokenHash: 1 } }
        );
      }
    } catch {
      // Invalid or expired token: nothing to revoke.
    }
  }
}
