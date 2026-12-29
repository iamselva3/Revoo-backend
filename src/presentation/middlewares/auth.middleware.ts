import { Request, Response, NextFunction } from 'express';
import { AppError, AdminRole } from '../../shared/types.js';
import { TokenService, CustomerTokenPayload, AdminTokenPayload, PartnerTokenPayload } from '../../infrastructure/security/tokenService.js';
import { EmployeeModel } from '../../infrastructure/database/models/Employee.js';
import { UserModel } from '../../infrastructure/database/models/User.js';
import { AdminUserModel } from '../../infrastructure/database/models/AdminUser.js';

export interface AuthenticatedCustomerRequest extends Request {
  user?: CustomerTokenPayload & { id: string };
}

export interface AuthenticatedAdminRequest extends Request {
  admin?: AdminTokenPayload & { id: string };
}

export const authenticateCustomer = async (
  req: AuthenticatedCustomerRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(new AppError('Authentication required. Missing Bearer token.', 401));
    }

    const token = authHeader.split(' ')[1];
    const decoded = TokenService.verifyAccessToken<CustomerTokenPayload>(token);

    if (decoded.type !== 'CUSTOMER') {
      return next(new AppError('Invalid token type for customer access.', 403));
    }

    const user = await UserModel.findById(decoded.userId);
    if (!user) {
      return next(new AppError('User account not found.', 401));
    }

    if (user.status === 'BLOCKED') {
      return next(new AppError('This user account has been suspended.', 403));
    }

    req.user = {
      ...decoded,
      id: user._id.toString(),
    };

    next();
  } catch (err: any) {
    if (err.name === 'TokenExpiredError') {
      return next(new AppError('Access token expired. Please refresh your session.', 401));
    }
    return next(new AppError('Invalid or corrupted authentication token.', 401));
  }
};

/**
 * Allows guest requests without an Authorization header while still validating
 * Bearer tokens (returning 401 on expired/invalid tokens) when a logged-in client sends one.
 */
export const optionalAuthenticateCustomer = async (
  req: AuthenticatedCustomerRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) return next();
  return authenticateCustomer(req, res, next);
};

export const authenticateAdmin = async (
  req: AuthenticatedAdminRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(new AppError('Admin authentication required. Missing Bearer token.', 401));
    }

    const token = authHeader.split(' ')[1];
    const decoded = TokenService.verifyAccessToken<AdminTokenPayload>(token);

    if (decoded.type !== 'ADMIN') {
      return next(new AppError('Access forbidden. Admin token required.', 403));
    }

    const admin = await AdminUserModel.findById(decoded.adminId);
    if (!admin || !admin.isActive) {
      return next(new AppError('Admin account inactive or not found.', 401));
    }

    req.admin = {
      ...decoded,
      id: admin._id.toString(),
      role: admin.role,
    };

    next();
  } catch (err: any) {
    if (err.name === 'TokenExpiredError') {
      return next(new AppError('Admin session expired. Please log in again.', 401));
    }
    return next(new AppError('Invalid or corrupted admin credentials.', 401));
  }
};

export const requireAdminRoles = (...roles: AdminRole[]) => {
  return (req: AuthenticatedAdminRequest, res: Response, next: NextFunction) => {
    if (!req.admin) {
      return next(new AppError('Authentication required.', 401));
    }
    if (!roles.includes(req.admin.role) && req.admin.role !== AdminRole.SUPER_ADMIN) {
      return next(new AppError(`Permission denied. Required role: ${roles.join(' or ')}.`, 403));
    }
    next();
  };
};


export interface AuthenticatedPartnerRequest extends Request {
  partner?: PartnerTokenPayload & { id: string; phone: string };
}

/** Pickup partner app: a PARTNER token of an employee whose partner access is still switched on. */
export const authenticatePartner = async (req: AuthenticatedPartnerRequest, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(new AppError('Please sign in to the partner app.', 401));
    }
    const decoded = TokenService.verifyAccessToken<PartnerTokenPayload>(authHeader.split(' ')[1]);
    if (decoded.type !== 'PARTNER') {
      return next(new AppError('Please sign in to the partner app.', 403));
    }
    const employee = await EmployeeModel.findById(decoded.employeeId).select('+partnerTokenVersion');
    if (!employee || !employee.partnerAccessEnabled || employee.status === 'INACTIVE') {
      return next(new AppError('Your partner access is switched off. Please contact the Genie team.', 401));
    }
    if (typeof decoded.tv === 'number' && decoded.tv !== (employee.partnerTokenVersion ?? 0)) {
      return next(new AppError('Your partner PIN was updated by admin. Please sign in with your new code.', 401));
    }
    req.partner = { ...decoded, id: employee._id.toString(), fullName: employee.fullName, phone: employee.phone };
    next();
  } catch (err: any) {
    if (err.name === 'TokenExpiredError') {
      return next(new AppError('Your session ended. Please sign in again.', 401));
    }
    return next(new AppError('Please sign in to the partner app.', 401));
  }
};
