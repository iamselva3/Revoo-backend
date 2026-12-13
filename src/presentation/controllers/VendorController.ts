import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import {
  VendorRegistrationModel,
  VendorRegistrationStatus,
} from '../../infrastructure/database/models/VendorRegistration.js';
import { normalizeIndianMobile } from '../../shared/contact.js';
import { escapeRegex } from '../../shared/regex.js';
import { AppError } from '../../shared/types.js';
import { AuthenticatedAdminRequest } from '../middlewares/auth.middleware.js';

const VALID_STATUSES: VendorRegistrationStatus[] = ['NEW', 'CONTACTED', 'APPROVED', 'REJECTED'];

function validateVendorPayload(body: any) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const rawPhone = body?.phone ?? body?.mobileNumber ?? '';
  const phone = normalizeIndianMobile(rawPhone);
  const address = typeof body?.address === 'string' ? body.address.trim() : '';
  const city = typeof body?.city === 'string' ? body.city.trim() : '';
  const district = typeof body?.district === 'string' ? body.district.trim() : '';
  const state = typeof body?.state === 'string' ? body.state.trim() : '';
  const notes = typeof body?.notes === 'string' ? body.notes.trim().slice(0, 500) : undefined;

  if (!name) throw new AppError('Please enter your name.', 400);
  if (!phone) throw new AppError('Please enter a valid 10-digit mobile number.', 400);
  if (!address) throw new AppError('Please enter the address.', 400);
  if (!city) throw new AppError('Please enter the city.', 400);
  if (!district) throw new AppError('Please enter the district.', 400);
  if (!state) throw new AppError('Please enter the state.', 400);

  return { name, phone, address, city, district, state, notes };
}

export class VendorController {
  /** POST /api/v1/vendors/register: public vendor / franchise registration from website. */
  public static async registerPublic(req: Request, res: Response, next: NextFunction) {
    try {
      const payload = validateVendorPayload(req.body);
      const created = await VendorRegistrationModel.create({
        ...payload,
        source: 'WEBSITE',
        status: 'NEW',
      });
      res.status(201).json({
        success: true,
        message: 'Thank you! Your vendor / franchise registration has been submitted.',
        data: created,
      });
    } catch (err) {
      next(err);
    }
  }

  /** GET /api/v1/vendors/admin: list all vendor / franchise registrations for Admin. */
  public static async adminList(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
      const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));

      const filter: Record<string, any> = {};
      if (status && VALID_STATUSES.includes(status as VendorRegistrationStatus)) {
        filter.status = status;
      }
      if (search) {
        const regex = new RegExp(escapeRegex(search), 'i');
        filter.$or = [
          { name: regex },
          { phone: regex },
          { address: regex },
          { city: regex },
          { district: regex },
          { state: regex },
        ];
      }

      const [items, total, newCount, contactedCount, approvedCount, allCount] = await Promise.all([
        VendorRegistrationModel.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        VendorRegistrationModel.countDocuments(filter),
        VendorRegistrationModel.countDocuments({ status: 'NEW' }),
        VendorRegistrationModel.countDocuments({ status: 'CONTACTED' }),
        VendorRegistrationModel.countDocuments({ status: 'APPROVED' }),
        VendorRegistrationModel.countDocuments(),
      ]);

      res.status(200).json({
        success: true,
        data: items,
        summary: {
          total: allCount,
          newCount,
          contactedCount,
          approvedCount,
        },
        meta: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /** POST /api/v1/vendors/admin: admin adds a vendor / franchise entry directly. */
  public static async adminCreate(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const payload = validateVendorPayload(req.body);
      const rawStatus = typeof req.body?.status === 'string' ? req.body.status.trim().toUpperCase() : 'APPROVED';
      const status: VendorRegistrationStatus = VALID_STATUSES.includes(rawStatus as VendorRegistrationStatus)
        ? (rawStatus as VendorRegistrationStatus)
        : 'APPROVED';

      const created = await VendorRegistrationModel.create({
        ...payload,
        source: 'ADMIN',
        status,
      });

      res.status(201).json({
        success: true,
        message: 'Vendor added successfully.',
        data: created,
      });
    } catch (err) {
      next(err);
    }
  }

  /** PATCH /api/v1/vendors/admin/:id: update vendor status / notes / details. */
  public static async adminUpdate(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const id = String(req.params.id || '');
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return next(new AppError('Vendor registration not found', 404));
      }

      const updates: Record<string, any> = {};
      if (typeof req.body?.status === 'string') {
        const s = req.body.status.trim().toUpperCase();
        if (!VALID_STATUSES.includes(s as VendorRegistrationStatus)) {
          return next(new AppError('Invalid vendor status', 400));
        }
        updates.status = s;
      }
      if (typeof req.body?.notes === 'string') {
        updates.notes = req.body.notes.trim().slice(0, 500);
      }
      for (const field of ['name', 'address', 'city', 'district', 'state'] as const) {
        if (typeof req.body?.[field] === 'string' && req.body[field].trim()) {
          updates[field] = req.body[field].trim();
        }
      }
      if (req.body?.phone !== undefined) {
        const normalized = normalizeIndianMobile(req.body.phone);
        if (!normalized) return next(new AppError('Please enter a valid 10-digit mobile number.', 400));
        updates.phone = normalized;
      }

      const updated = await VendorRegistrationModel.findByIdAndUpdate(id, { $set: updates }, { new: true });
      if (!updated) {
        return next(new AppError('Vendor registration not found', 404));
      }

      res.status(200).json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }

  /** DELETE /api/v1/vendors/admin/:id */
  public static async adminDelete(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const id = String(req.params.id || '');
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return next(new AppError('Vendor registration not found', 404));
      }
      const deleted = await VendorRegistrationModel.findByIdAndDelete(id);
      if (!deleted) {
        return next(new AppError('Vendor registration not found', 404));
      }
      res.status(200).json({ success: true, message: 'Vendor removed successfully.' });
    } catch (err) {
      next(err);
    }
  }
}
