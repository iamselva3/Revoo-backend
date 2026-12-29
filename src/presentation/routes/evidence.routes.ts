import { NextFunction, Request, Response, Router } from 'express';
import { AdminRole, AppError } from '../../shared/types.js';
import { DeviceImageModel } from '../../infrastructure/database/models/DeviceImage.js';
import { StorageService } from '../../infrastructure/storage/StorageService.js';
import { TokenService } from '../../infrastructure/security/tokenService.js';
import {
  authenticateAdmin, authenticateCustomer, authenticatePartner,
  AuthenticatedAdminRequest, AuthenticatedCustomerRequest, AuthenticatedPartnerRequest,
} from '../middlewares/auth.middleware.js';

type EvidenceRequest = AuthenticatedAdminRequest & AuthenticatedCustomerRequest & AuthenticatedPartnerRequest;

// Guest uploads support guest booking. Guest sessions never grant file read access.
export function identifyEvidenceActor(req: Request, res: Response, next: NextFunction) {
  const header = req.get('Authorization');
  if (!header) return next();
  try {
    const token = header.replace(/^Bearer /, '');
    const { type } = TokenService.verifyAccessToken<{ type: string }>(token);
    if (type === 'CUSTOMER') return authenticateCustomer(req, res, next);
    if (type === 'PARTNER') return authenticatePartner(req, res, next);
    if (type === 'ADMIN') return authenticateAdmin(req, res, next);
  } catch {
    return next(new AppError('Invalid or expired session.', 401));
  }
  return next(new AppError('Invalid session type.', 403));
}

const router = Router();
router.get(['/:folder/:name', '/legacy/:folder/:name'], identifyEvidenceActor, async (req: EvidenceRequest, res, next) => {
  try {
    const { folder, name } = req.params;
    const legacy = req.path.startsWith('/legacy/');
    if (!req.admin && !req.user && !req.partner) throw new AppError('Sign in to view evidence.', 401);
    if (!['requests', 'payments'].includes(folder) || !/^[a-z0-9_-]{1,120}\.(jpg|jpeg|png|gif|webp|avif)$/i.test(name)) {
      throw new AppError('Photo not found.', 404);
    }
    const allowedRoles = folder === 'payments' ? [AdminRole.ADMIN, AdminRole.SUPER_ADMIN] : Object.values(AdminRole);
    if (!req.admin || !allowedRoles.includes(req.admin.role)) {
      const actor = req.user || req.partner;
      if (legacy || folder !== 'requests' || !actor || !await DeviceImageModel.exists({
        imageUrl: `/api/v1/evidence/requests/${name}`,
        uploadedByRole: req.partner ? 'INSPECTOR' : 'CUSTOMER',
        uploadedById: actor.id,
      })) throw new AppError('Photo not found.', 404);
    }
    const data = await StorageService.readEvidence(folder, name, legacy);
    res.set({ 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff' }).type(name.split('.').pop()!).send(data);
  } catch (error: any) {
    next(error.code === 'ENOENT' || error.name === 'NoSuchKey' ? new AppError('Photo not found.', 404) : error);
  }
});
export default router;
