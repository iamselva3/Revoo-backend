"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.EmployeeController = exports.serializeAdminEmployee = void 0;
const mongoose_1 = __importDefault(require("mongoose"));
const Employee_js_1 = require("../../infrastructure/database/models/Employee.js");
const BuybackRequest_js_1 = require("../../infrastructure/database/models/BuybackRequest.js");
const DoorstepCheck_js_1 = require("../../infrastructure/database/models/DoorstepCheck.js");
const sequence_js_1 = require("../../infrastructure/database/sequence.js");
const tokenService_js_1 = require("../../infrastructure/security/tokenService.js");
const NotificationService_js_1 = require("../../infrastructure/notifications/NotificationService.js");
const adminAlerts_js_1 = require("../../infrastructure/notifications/adminAlerts.js");
const types_js_1 = require("../../shared/types.js");
const regex_js_1 = require("../../shared/regex.js");
const PIN_PATTERN = /^\d{6}$/;
/** Strip secret hashes/ciphertext and expose decrypted 6-digit PIN only to authenticated admins. */
const serializeAdminEmployee = (doc, knownPin) => {
    const plain = typeof doc?.toObject === 'function' ? doc.toObject() : { ...(doc || {}) };
    const partnerPin = knownPin ?? tokenService_js_1.TokenService.decryptPartnerPin(plain.partnerPinEncrypted);
    delete plain.partnerPinHash;
    delete plain.partnerPinEncrypted;
    delete plain.partnerFailedAttempts;
    delete plain.partnerLockedUntil;
    return {
        ...plain,
        partnerPin: partnerPin || null,
    };
};
exports.serializeAdminEmployee = serializeAdminEmployee;
const UPDATABLE_EMPLOYEE_FIELDS = new Set([
    'fullName', 'phone', 'email', 'state', 'district', 'assignedPincodes',
    'role', 'groupName', 'status', 'vehicleType',
]);
class EmployeeController {
    /**
     * GET /api/v1/employees
     * List all employees with filters for district, status, role, search
     */
    static async listEmployees(req, res, next) {
        try {
            const q = (req.query.q || '').trim();
            const district = (req.query.district || '').trim();
            const status = (req.query.status || '').trim();
            const role = (req.query.role || '').trim();
            const filter = {};
            if (district && district !== 'ALL') {
                filter.district = { $regex: `^${(0, regex_js_1.escapeRegex)(district)}$`, $options: 'i' };
            }
            if (status && status !== 'ALL') {
                filter.status = status;
            }
            if (role && role !== 'ALL') {
                filter.role = role;
            }
            if (q) {
                filter.$or = [
                    { fullName: { $regex: q, $options: 'i' } },
                    { employeeCode: { $regex: q, $options: 'i' } },
                    { phone: { $regex: q, $options: 'i' } },
                    { district: { $regex: q, $options: 'i' } },
                    { assignedPincodes: { $in: [q] } },
                ];
            }
            const employees = await Employee_js_1.EmployeeModel.find(filter)
                .select('+partnerPinEncrypted')
                .sort({ completedPickups: -1, rating: -1, createdAt: -1 })
                .limit(200);
            // District statistics
            const totalCount = await Employee_js_1.EmployeeModel.countDocuments();
            const activeCount = await Employee_js_1.EmployeeModel.countDocuments({ status: 'ACTIVE' });
            const distinctDistricts = await Employee_js_1.EmployeeModel.distinct('district');
            return res.status(200).json({
                success: true,
                count: employees.length,
                stats: {
                    total: totalCount,
                    active: activeCount,
                    districtsCovered: distinctDistricts.length,
                },
                data: employees.map((emp) => (0, exports.serializeAdminEmployee)(emp)),
            });
        }
        catch (err) {
            console.error('[EmployeeController] listEmployees error:', err);
            return next(err);
        }
    }
    /**
     * GET /api/v1/employees/recommend
     * Smart Staff Recommendation based on customer request PIN code and district
     */
    static async recommendStaff(req, res, next) {
        try {
            const pincode = (req.query.pincode || '').trim();
            const district = (req.query.district || '').trim();
            const city = (req.query.city || '').trim();
            const results = [];
            const seenIds = new Set();
            // 1. Exact PIN code match (Top recommendation)
            if (pincode) {
                const pinMatches = await Employee_js_1.EmployeeModel.find({
                    status: { $in: ['ACTIVE', 'ON_DUTY'] },
                    assignedPincodes: pincode,
                }).limit(10);
                for (const emp of pinMatches) {
                    seenIds.add(emp._id.toString());
                    results.push({
                        ...emp.toObject(),
                        matchType: 'EXACT_PINCODE_MATCH',
                        matchBadge: `✓ Recommended: Assigned to PIN ${pincode}`,
                        confidence: 100,
                    });
                }
            }
            // 2. District or City Hub match
            const targetDistrict = district || city;
            if (targetDistrict) {
                const districtMatches = await Employee_js_1.EmployeeModel.find({
                    status: { $in: ['ACTIVE', 'ON_DUTY'] },
                    $or: [
                        { district: { $regex: targetDistrict, $options: 'i' } },
                        { groupName: { $regex: targetDistrict, $options: 'i' } },
                    ],
                }).limit(15);
                for (const emp of districtMatches) {
                    if (!seenIds.has(emp._id.toString())) {
                        seenIds.add(emp._id.toString());
                        results.push({
                            ...emp.toObject(),
                            matchType: 'DISTRICT_HUB_MATCH',
                            matchBadge: `Nearby: ${emp.district} Flying Squad`,
                            confidence: 85,
                        });
                    }
                }
            }
            // 3. Fallback to active partners in Tamil Nadu if none found
            if (results.length < 5) {
                const fallbacks = await Employee_js_1.EmployeeModel.find({
                    status: 'ACTIVE',
                    _id: { $nin: Array.from(seenIds) },
                })
                    .sort({ completedPickups: -1, rating: -1 })
                    .limit(8);
                for (const emp of fallbacks) {
                    results.push({
                        ...emp.toObject(),
                        matchType: 'GENERAL_ACTIVE_STAFF',
                        matchBadge: `${emp.district} Partner (Available)`,
                        confidence: 60,
                    });
                }
            }
            return res.status(200).json({
                success: true,
                count: results.length,
                query: { pincode, district, city },
                data: results,
            });
        }
        catch (err) {
            console.error('[EmployeeController] recommendStaff error:', err);
            return next(err);
        }
    }
    /**
     * POST /api/v1/employees
     * Add a new collection personnel / pickup partner
     */
    static async createEmployee(req, res, next) {
        try {
            const { fullName, phone, email, district, state = 'Tamil Nadu', assignedPincodes = [], role = 'PICKUP_PARTNER', groupName, status = 'ACTIVE', vehicleType = 'BIKE', pin, partnerAccessEnabled, } = req.body;
            if (typeof fullName !== 'string' || !fullName.trim() ||
                typeof phone !== 'string' || !phone.trim() ||
                typeof district !== 'string' || !district.trim()) {
                return res.status(400).json({ success: false, message: 'Name, phone, and district are required' });
            }
            if (email !== undefined && typeof email !== 'string') {
                return res.status(400).json({ success: false, message: 'Email must be a string' });
            }
            const rawPin = pin === undefined || pin === null ? '' : String(pin).trim();
            if (rawPin && !PIN_PATTERN.test(rawPin)) {
                return res.status(400).json({ success: false, message: 'The PIN must be 6 digits.' });
            }
            const accessEnabled = partnerAccessEnabled !== false;
            const effectivePin = rawPin || tokenService_js_1.TokenService.generateOtp(6);
            const [partnerPinHash, partnerPinEncrypted] = [
                await tokenService_js_1.TokenService.hashPassword(effectivePin),
                tokenService_js_1.TokenService.encryptPartnerPin(effectivePin),
            ];
            const cleanName = fullName.trim();
            const { doc: newEmp } = await (0, sequence_js_1.createWithUniqueSequence)({
                model: Employee_js_1.EmployeeModel,
                field: 'employeeCode',
                counterKey: 'employee-code',
                formatNumber: (seq) => `GENIE-TN-${String(seq).padStart(3, '0')}`,
                extractPattern: /^(?:GENIE|REV)-TN-(\d+)$/i,
                defaultFloor: 0,
                buildDoc: (generatedCode) => ({
                    fullName: cleanName,
                    employeeCode: generatedCode,
                    phone: phone.trim(),
                    email: (email && email.trim()) || '',
                    state,
                    district: district.trim(),
                    assignedPincodes: Array.isArray(assignedPincodes)
                        ? assignedPincodes
                        : assignedPincodes
                            ? String(assignedPincodes).split(',').map((p) => p.trim()).filter(Boolean)
                            : [],
                    role,
                    groupName: groupName || `${district.trim()} Regional Squad`,
                    status,
                    vehicleType,
                    completedPickups: 0,
                    rating: 5.0,
                    partnerAccessEnabled: accessEnabled,
                    partnerPinHash,
                    partnerPinEncrypted,
                }),
            });
            if (accessEnabled && newEmp.email) {
                void NotificationService_js_1.NotificationService.emailPartner(newEmp.email, (0, adminAlerts_js_1.partnerCredentialsEmail)(newEmp, effectivePin, { isReset: false }));
            }
            return res.status(201).json({
                success: true,
                message: 'Pickup partner created successfully',
                data: (0, exports.serializeAdminEmployee)(newEmp, effectivePin),
            });
        }
        catch (err) {
            console.error('[EmployeeController] createEmployee error:', err);
            return next(err);
        }
    }
    /**
     * PUT /api/v1/employees/:id
     * Update employee details
     */
    static async updateEmployee(req, res, next) {
        try {
            const { id } = req.params;
            const body = req.body && typeof req.body === 'object' ? req.body : {};
            const updates = {};
            for (const [key, value] of Object.entries(body)) {
                if (UPDATABLE_EMPLOYEE_FIELDS.has(key)) {
                    updates[key] = value;
                }
            }
            if (Object.keys(updates).length === 0) {
                return next(new types_js_1.AppError('No valid employee fields provided to update.', 400));
            }
            if (updates.assignedPincodes && typeof updates.assignedPincodes === 'string') {
                updates.assignedPincodes = updates.assignedPincodes.split(',').map((p) => p.trim()).filter(Boolean);
            }
            const updated = await Employee_js_1.EmployeeModel.findByIdAndUpdate(id, { $set: updates }, { new: true, runValidators: true }).select('+partnerPinEncrypted');
            if (!updated) {
                return res.status(404).json({ success: false, message: 'Employee not found' });
            }
            return res.status(200).json({ success: true, message: 'Employee updated successfully', data: (0, exports.serializeAdminEmployee)(updated) });
        }
        catch (err) {
            console.error('[EmployeeController] updateEmployee error:', err);
            return next(err);
        }
    }
    /**
     * DELETE /api/v1/employees/:id
     * Remove or inactivate employee
     */
    static async deleteEmployee(req, res, next) {
        try {
            const { id } = req.params;
            const deleted = await Employee_js_1.EmployeeModel.findByIdAndDelete(id);
            if (!deleted) {
                return res.status(404).json({ success: false, message: 'Employee not found' });
            }
            return res.status(200).json({ success: true, message: 'Employee removed successfully' });
        }
        catch (err) {
            console.error('[EmployeeController] deleteEmployee error:', err);
            return next(err);
        }
    }
    /**
     * GET /api/v1/employees/:id/collections
     * Returns an employee's pickups split into `recentlyAssigned` (pending) and `alreadyDone` (checked/completed), newest first.
     */
    static async getEmployeeCollections(req, res, next) {
        try {
            const id = String(req.params.id || '');
            if (!mongoose_1.default.Types.ObjectId.isValid(id)) {
                return next(new types_js_1.AppError('Employee not found', 404));
            }
            const employee = await Employee_js_1.EmployeeModel.findById(id).select('+partnerPinEncrypted');
            if (!employee) {
                return next(new types_js_1.AppError('Employee not found', 404));
            }
            const staffName = String(employee.fullName || '').trim();
            const orFilters = [{ 'assignedCollector.staffId': employee._id }];
            if (staffName) {
                orFilters.push({
                    'assignedCollector.staffName': { $regex: `^\\s*${(0, regex_js_1.escapeRegex)(staffName)}\\s*$`, $options: 'i' },
                });
            }
            const [assignedRequests, checks] = await Promise.all([
                BuybackRequest_js_1.BuybackRequestModel.find({ $or: orFilters }).sort({ updatedAt: -1, createdAt: -1 }).lean(),
                DoorstepCheck_js_1.DoorstepCheckModel.find({ partnerId: employee._id }).sort({ createdAt: -1 }).lean(),
            ]);
            const PENDING_COLLECTION_STATUSES = new Set([
                'SUBMITTED',
                'UNDER_REVIEW',
                'COLLECTION_SCHEDULED',
                'ASSIGNED_FOR_COLLECTION',
            ]);
            const recentlyAssigned = [];
            const alreadyDone = [];
            const seenRequestIds = new Set();
            for (const r of assignedRequests) {
                const rid = String(r._id);
                seenRequestIds.add(rid);
                const item = {
                    requestId: rid,
                    requestNumber: String(r.requestNumber || '').replace(/^REV-/i, 'GENIE-'),
                    status: r.status,
                    device: {
                        brandName: r.deviceDetails?.brandName || '',
                        modelName: r.deviceDetails?.modelName || '',
                        storage: r.deviceDetails?.storageCapacity || '',
                    },
                    customer: {
                        fullName: r.customerDetails?.fullName || '',
                        phone: r.customerDetails?.phone || '',
                        alternatePhone: r.customerDetails?.alternatePhone || undefined,
                    },
                    pickupAddress: {
                        street: r.pickupAddress?.street || '',
                        area: r.pickupAddress?.area || '',
                        city: r.pickupAddress?.city || '',
                        pincode: r.pickupAddress?.pincode || '',
                    },
                    scheduledDate: r.assignedCollector?.scheduledDate || r.scheduledPickupDate || null,
                    timeSlot: r.assignedCollector?.timeSlot || r.preferredTimeWindow || null,
                    quotedAmount: Number(r.indicativeEstimate?.estimatedAmount) || 0,
                    finalAmount: r.doorstepCheck?.finalAmount ?? null,
                    outcome: r.doorstepCheck?.outcome ?? null,
                    checkedAt: r.doorstepCheck?.checkedAt || null,
                    createdAt: r.createdAt,
                    updatedAt: r.updatedAt,
                };
                if (!r.doorstepCheck && PENDING_COLLECTION_STATUSES.has(r.status)) {
                    recentlyAssigned.push(item);
                }
                else {
                    alreadyDone.push(item);
                }
            }
            // Include any ad-hoc checks performed by this partner even if not pre-assigned
            for (const c of checks) {
                const rid = c.requestId ? String(c.requestId) : '';
                if (rid && seenRequestIds.has(rid))
                    continue;
                alreadyDone.push({
                    requestId: rid || String(c._id),
                    requestNumber: String(c.requestNumber || '').replace(/^REV-/i, 'GENIE-'),
                    status: c.outcome === 'AGREED' ? 'RECEIVED_BY_PARTNER' : 'CANCELLED',
                    device: {
                        brandName: c.device?.brandName || '',
                        modelName: c.device?.modelName || '',
                        storage: c.device?.checkedStorage || c.device?.bookedStorage || '',
                    },
                    customer: { fullName: '', phone: '' },
                    pickupAddress: { street: '', area: '', city: '', pincode: '' },
                    scheduledDate: null,
                    timeSlot: null,
                    quotedAmount: Number(c.quotedAmount) || 0,
                    finalAmount: Number(c.finalAmount) || 0,
                    outcome: c.outcome,
                    checkedAt: c.createdAt,
                    createdAt: c.createdAt,
                    updatedAt: c.createdAt,
                });
            }
            alreadyDone.sort((a, b) => {
                const ta = new Date(b.checkedAt || b.updatedAt || b.createdAt || 0).getTime();
                const tb = new Date(a.checkedAt || a.updatedAt || a.createdAt || 0).getTime();
                return ta - tb;
            });
            recentlyAssigned.sort((a, b) => {
                const ta = new Date(b.updatedAt || b.createdAt || 0).getTime();
                const tb = new Date(a.updatedAt || a.createdAt || 0).getTime();
                return ta - tb;
            });
            return res.status(200).json({
                success: true,
                data: {
                    employee: (0, exports.serializeAdminEmployee)(employee),
                    recentlyAssigned,
                    alreadyDone,
                    counts: {
                        recentlyAssigned: recentlyAssigned.length,
                        alreadyDone: alreadyDone.length,
                    },
                },
            });
        }
        catch (err) {
            console.error('[EmployeeController] getEmployeeCollections error:', err);
            return next(err);
        }
    }
}
exports.EmployeeController = EmployeeController;
//# sourceMappingURL=EmployeeController.js.map