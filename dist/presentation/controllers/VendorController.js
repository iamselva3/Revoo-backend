"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.VendorController = void 0;
const mongoose_1 = __importDefault(require("mongoose"));
const VendorRegistration_js_1 = require("../../infrastructure/database/models/VendorRegistration.js");
const contact_js_1 = require("../../shared/contact.js");
const regex_js_1 = require("../../shared/regex.js");
const types_js_1 = require("../../shared/types.js");
const VALID_STATUSES = ['NEW', 'CONTACTED', 'APPROVED', 'REJECTED'];
function validateVendorPayload(body) {
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const rawPhone = body?.phone ?? body?.mobileNumber ?? '';
    const phone = (0, contact_js_1.normalizeIndianMobile)(rawPhone);
    const address = typeof body?.address === 'string' ? body.address.trim() : '';
    const city = typeof body?.city === 'string' ? body.city.trim() : '';
    const district = typeof body?.district === 'string' ? body.district.trim() : '';
    const state = typeof body?.state === 'string' ? body.state.trim() : '';
    const notes = typeof body?.notes === 'string' ? body.notes.trim().slice(0, 500) : undefined;
    if (!name)
        throw new types_js_1.AppError('Please enter your name.', 400);
    if (!phone)
        throw new types_js_1.AppError('Please enter a valid 10-digit mobile number.', 400);
    if (!address)
        throw new types_js_1.AppError('Please enter the address.', 400);
    if (!city)
        throw new types_js_1.AppError('Please enter the city.', 400);
    if (!district)
        throw new types_js_1.AppError('Please enter the district.', 400);
    if (!state)
        throw new types_js_1.AppError('Please enter the state.', 400);
    return { name, phone, address, city, district, state, notes };
}
class VendorController {
    /** POST /api/v1/vendors/register: public vendor / franchise registration from website. */
    static async registerPublic(req, res, next) {
        try {
            const payload = validateVendorPayload(req.body);
            const created = await VendorRegistration_js_1.VendorRegistrationModel.create({
                ...payload,
                source: 'WEBSITE',
                status: 'NEW',
            });
            res.status(201).json({
                success: true,
                message: 'Thank you! Your vendor / franchise registration has been submitted.',
                data: created,
            });
        }
        catch (err) {
            next(err);
        }
    }
    /** GET /api/v1/vendors/admin: list all vendor / franchise registrations for Admin. */
    static async adminList(req, res, next) {
        try {
            const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
            const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
            const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
            const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
            const filter = {};
            if (status && VALID_STATUSES.includes(status)) {
                filter.status = status;
            }
            if (search) {
                const regex = new RegExp((0, regex_js_1.escapeRegex)(search), 'i');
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
                VendorRegistration_js_1.VendorRegistrationModel.find(filter)
                    .sort({ createdAt: -1 })
                    .skip((page - 1) * limit)
                    .limit(limit)
                    .lean(),
                VendorRegistration_js_1.VendorRegistrationModel.countDocuments(filter),
                VendorRegistration_js_1.VendorRegistrationModel.countDocuments({ status: 'NEW' }),
                VendorRegistration_js_1.VendorRegistrationModel.countDocuments({ status: 'CONTACTED' }),
                VendorRegistration_js_1.VendorRegistrationModel.countDocuments({ status: 'APPROVED' }),
                VendorRegistration_js_1.VendorRegistrationModel.countDocuments(),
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
        }
        catch (err) {
            next(err);
        }
    }
    /** POST /api/v1/vendors/admin: admin adds a vendor / franchise entry directly. */
    static async adminCreate(req, res, next) {
        try {
            const payload = validateVendorPayload(req.body);
            const rawStatus = typeof req.body?.status === 'string' ? req.body.status.trim().toUpperCase() : 'APPROVED';
            const status = VALID_STATUSES.includes(rawStatus)
                ? rawStatus
                : 'APPROVED';
            const created = await VendorRegistration_js_1.VendorRegistrationModel.create({
                ...payload,
                source: 'ADMIN',
                status,
            });
            res.status(201).json({
                success: true,
                message: 'Vendor added successfully.',
                data: created,
            });
        }
        catch (err) {
            next(err);
        }
    }
    /** PATCH /api/v1/vendors/admin/:id: update vendor status / notes / details. */
    static async adminUpdate(req, res, next) {
        try {
            const id = String(req.params.id || '');
            if (!mongoose_1.default.Types.ObjectId.isValid(id)) {
                return next(new types_js_1.AppError('Vendor registration not found', 404));
            }
            const updates = {};
            if (typeof req.body?.status === 'string') {
                const s = req.body.status.trim().toUpperCase();
                if (!VALID_STATUSES.includes(s)) {
                    return next(new types_js_1.AppError('Invalid vendor status', 400));
                }
                updates.status = s;
            }
            if (typeof req.body?.notes === 'string') {
                updates.notes = req.body.notes.trim().slice(0, 500);
            }
            for (const field of ['name', 'address', 'city', 'district', 'state']) {
                if (typeof req.body?.[field] === 'string' && req.body[field].trim()) {
                    updates[field] = req.body[field].trim();
                }
            }
            if (req.body?.phone !== undefined) {
                const normalized = (0, contact_js_1.normalizeIndianMobile)(req.body.phone);
                if (!normalized)
                    return next(new types_js_1.AppError('Please enter a valid 10-digit mobile number.', 400));
                updates.phone = normalized;
            }
            const updated = await VendorRegistration_js_1.VendorRegistrationModel.findByIdAndUpdate(id, { $set: updates }, { new: true });
            if (!updated) {
                return next(new types_js_1.AppError('Vendor registration not found', 404));
            }
            res.status(200).json({ success: true, data: updated });
        }
        catch (err) {
            next(err);
        }
    }
    /** DELETE /api/v1/vendors/admin/:id */
    static async adminDelete(req, res, next) {
        try {
            const id = String(req.params.id || '');
            if (!mongoose_1.default.Types.ObjectId.isValid(id)) {
                return next(new types_js_1.AppError('Vendor registration not found', 404));
            }
            const deleted = await VendorRegistration_js_1.VendorRegistrationModel.findByIdAndDelete(id);
            if (!deleted) {
                return next(new types_js_1.AppError('Vendor registration not found', 404));
            }
            res.status(200).json({ success: true, message: 'Vendor removed successfully.' });
        }
        catch (err) {
            next(err);
        }
    }
}
exports.VendorController = VendorController;
//# sourceMappingURL=VendorController.js.map