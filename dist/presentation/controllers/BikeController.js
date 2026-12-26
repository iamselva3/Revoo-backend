"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BikeController = void 0;
const mongoose_1 = __importDefault(require("mongoose"));
const BikeBrand_js_1 = require("../../infrastructure/database/models/BikeBrand.js");
const BikeModel_js_1 = require("../../infrastructure/database/models/BikeModel.js");
const BikeEnquiry_js_1 = require("../../infrastructure/database/models/BikeEnquiry.js");
const NotificationService_js_1 = require("../../infrastructure/notifications/NotificationService.js");
const index_js_1 = require("../../config/index.js");
const types_js_1 = require("../../shared/types.js");
const slugify = (s) => s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
const nextEnquiryNumber = async () => {
    const year = new Date().getFullYear();
    const count = await BikeEnquiry_js_1.BikeEnquiryModel.countDocuments({});
    let seq = 1001 + count;
    while (await BikeEnquiry_js_1.BikeEnquiryModel.exists({ enquiryNumber: `GENIE-BIKE-${year}-${seq}` })) {
        seq++;
    }
    return `GENIE-BIKE-${year}-${seq}`;
};
class BikeController {
    /** GET /bikes/brands */
    static async getBrands(_req, res, next) {
        try {
            const brands = await BikeBrand_js_1.BikeBrandModel.find({ isActive: true }).sort({ displayOrder: 1, name: 1 }).lean();
            res.status(200).json({ success: true, data: brands });
        }
        catch (err) {
            next(err);
        }
    }
    /** GET /bikes/brands/:brandId/models */
    static async getModelsByBrand(req, res, next) {
        try {
            const raw = String(req.params.brandId || '').trim();
            const brand = mongoose_1.default.Types.ObjectId.isValid(raw)
                ? await BikeBrand_js_1.BikeBrandModel.findById(raw).lean()
                : await BikeBrand_js_1.BikeBrandModel.findOne({ slug: raw.toLowerCase() }).lean();
            if (!brand)
                return next(new types_js_1.AppError('Bike brand not found.', 404));
            const models = await BikeModel_js_1.BikeModel.find({ brandId: brand._id, isActive: true })
                .sort({ displayOrder: 1, name: 1 })
                .lean();
            res.status(200).json({ success: true, data: { brand, models } });
        }
        catch (err) {
            next(err);
        }
    }
    /** GET /bikes/models/search?q=... */
    static async searchModels(req, res, next) {
        try {
            const q = String(req.query.q || '').trim();
            if (q.length < 2) {
                return res.status(200).json({ success: true, data: [] });
            }
            const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(escaped, 'i');
            const matchingBrands = await BikeBrand_js_1.BikeBrandModel.find({ isActive: true, name: regex }).select('_id').lean();
            const brandIds = matchingBrands.map((b) => b._id);
            const models = await BikeModel_js_1.BikeModel.find({
                isActive: true,
                $or: [{ name: regex }, ...(brandIds.length > 0 ? [{ brandId: { $in: brandIds } }] : [])],
            })
                .populate('brandId', 'name slug logoUrl')
                .sort({ displayOrder: 1, name: 1 })
                .limit(40)
                .lean();
            res.status(200).json({ success: true, data: models });
        }
        catch (err) {
            next(err);
        }
    }
    /** POST /bikes/inquiries */
    static async submitEnquiry(req, res, next) {
        try {
            const { brandId, modelId, purchasedDate, ownersCount, vehicleNumber, rcNumber, insuranceDetails, kilometersDriven, notes, customerName, phone, email, city, pincode, } = req.body || {};
            if (!brandId || !mongoose_1.default.Types.ObjectId.isValid(String(brandId))) {
                return next(new types_js_1.AppError('Please select a bike brand.', 400));
            }
            if (!modelId || !mongoose_1.default.Types.ObjectId.isValid(String(modelId))) {
                return next(new types_js_1.AppError('Please select a bike model.', 400));
            }
            if (!purchasedDate || !String(purchasedDate).trim()) {
                return next(new types_js_1.AppError('Purchased date is required.', 400));
            }
            if (!ownersCount || !String(ownersCount).trim()) {
                return next(new types_js_1.AppError('Number of owners is required.', 400));
            }
            if (!vehicleNumber || !String(vehicleNumber).trim()) {
                return next(new types_js_1.AppError('Vehicle registration number is required.', 400));
            }
            if (!customerName || !String(customerName).trim()) {
                return next(new types_js_1.AppError('Your name is required.', 400));
            }
            const digits = String(phone || '').replace(/\D/g, '').slice(-10);
            if (!/^[6-9]\d{9}$/.test(digits)) {
                return next(new types_js_1.AppError('Please enter a valid 10-digit mobile number.', 400));
            }
            if (!city || !String(city).trim()) {
                return next(new types_js_1.AppError('City is required.', 400));
            }
            const [brand, model] = await Promise.all([
                BikeBrand_js_1.BikeBrandModel.findById(brandId).lean(),
                BikeModel_js_1.BikeModel.findById(modelId).lean(),
            ]);
            if (!brand || !model) {
                return next(new types_js_1.AppError('Selected bike brand or model not found.', 404));
            }
            const enquiryNumber = await nextEnquiryNumber();
            const created = await BikeEnquiry_js_1.BikeEnquiryModel.create({
                enquiryNumber,
                brandId: brand._id,
                brandName: brand.name,
                modelId: model._id,
                modelName: model.name,
                purchasedDate: String(purchasedDate).trim(),
                ownersCount: String(ownersCount).trim(),
                vehicleNumber: String(vehicleNumber).trim().toUpperCase(),
                rcNumber: rcNumber ? String(rcNumber).trim().toUpperCase() : undefined,
                insuranceDetails: insuranceDetails ? String(insuranceDetails).trim() : undefined,
                kilometersDriven: kilometersDriven ? String(kilometersDriven).trim() : undefined,
                notes: notes ? String(notes).trim() : undefined,
                customerName: String(customerName).trim(),
                phone: digits,
                email: email ? String(email).trim().toLowerCase() : undefined,
                city: String(city).trim(),
                pincode: pincode ? String(pincode).trim() : undefined,
                status: 'NEW',
            });
            void NotificationService_js_1.NotificationService.emailAdmins({
                badge: 'BIKE INQUIRY',
                highlight: {
                    label: 'Inquiry Number',
                    value: created.enquiryNumber,
                    accentLabel: 'Vehicle No.',
                    accentValue: created.vehicleNumber,
                },
                subject: `New Bike Inquiry ${created.enquiryNumber}: ${brand.name} ${model.name}`,
                intro: `A customer submitted a bike sell inquiry for ${brand.name} ${model.name}.`,
                fields: [
                    { label: 'Customer', value: created.customerName },
                    { label: 'Phone', value: `+91 ${created.phone}`, href: `tel:+91${created.phone}` },
                    { label: 'Email', value: created.email },
                    { label: 'City', value: created.pincode ? `${created.city} - ${created.pincode}` : created.city },
                    { label: 'Bike', value: `${brand.name} ${model.name}` },
                    { label: 'Purchased Date', value: created.purchasedDate },
                    { label: 'Owners', value: created.ownersCount },
                    { label: 'Vehicle Number', value: created.vehicleNumber },
                    { label: 'RC Number (Optional)', value: created.rcNumber },
                    { label: 'Insurance (Optional)', value: created.insuranceDetails },
                    { label: 'KM Driven', value: created.kilometersDriven },
                    { label: 'Notes', value: created.notes },
                ],
                link: { label: 'Open Bike Inquiries in Admin', url: `${index_js_1.config.adminAlerts.adminUrl}/bikes` },
            });
            if (created.email) {
                void NotificationService_js_1.NotificationService.emailCustomer(created.email, {
                    badge: 'BIKE INQUIRY RECEIVED',
                    greeting: `Hello ${created.customerName},`,
                    highlight: {
                        label: 'Inquiry Number',
                        value: created.enquiryNumber,
                        accentLabel: 'Vehicle',
                        accentValue: `${brand.name} ${model.name}`,
                    },
                    subject: `Your Genie Bike Inquiry ${created.enquiryNumber}`,
                    intro: `Thank you for submitting your ${brand.name} ${model.name} details. Our bike valuation team will contact you shortly on +91 ${created.phone}.`,
                    fields: [
                        { label: 'Vehicle Number', value: created.vehicleNumber },
                        { label: 'Purchased Date', value: created.purchasedDate },
                        { label: 'Owners', value: created.ownersCount },
                        { label: 'City', value: created.city },
                    ],
                });
            }
            res.status(201).json({ success: true, message: 'Bike inquiry submitted successfully.', data: created });
        }
        catch (err) {
            next(err);
        }
    }
    /** GET /bikes/admin/inquiries */
    static async adminListInquiries(req, res, next) {
        try {
            const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
            const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
            const filter = {};
            if (status && status !== 'ALL')
                filter.status = status;
            if (search) {
                const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
                filter.$or = [
                    { enquiryNumber: rx },
                    { customerName: rx },
                    { phone: rx },
                    { brandName: rx },
                    { modelName: rx },
                    { vehicleNumber: rx },
                    { city: rx },
                ];
            }
            const items = await BikeEnquiry_js_1.BikeEnquiryModel.find(filter).sort({ createdAt: -1 }).limit(200).lean();
            res.status(200).json({ success: true, data: items });
        }
        catch (err) {
            next(err);
        }
    }
    /** PATCH /bikes/admin/inquiries/:id */
    static async adminUpdateEnquiry(req, res, next) {
        try {
            const { id } = req.params;
            if (!mongoose_1.default.Types.ObjectId.isValid(id))
                return next(new types_js_1.AppError('Inquiry not found.', 404));
            const { status, quotedPrice, adminNotes } = req.body || {};
            const update = {};
            if (status)
                update.status = String(status).toUpperCase();
            if (quotedPrice !== undefined && quotedPrice !== null && quotedPrice !== '') {
                update.quotedPrice = Math.max(0, Math.round(Number(quotedPrice) || 0));
            }
            if (adminNotes !== undefined)
                update.adminNotes = String(adminNotes).trim();
            const updated = await BikeEnquiry_js_1.BikeEnquiryModel.findByIdAndUpdate(id, { $set: update }, { new: true }).lean();
            if (!updated)
                return next(new types_js_1.AppError('Inquiry not found.', 404));
            res.status(200).json({ success: true, data: updated });
        }
        catch (err) {
            next(err);
        }
    }
    /** GET /bikes/admin/models */
    static async adminListModels(_req, res, next) {
        try {
            const [brands, models] = await Promise.all([
                BikeBrand_js_1.BikeBrandModel.find({}).sort({ displayOrder: 1, name: 1 }).lean(),
                BikeModel_js_1.BikeModel.find({}).populate('brandId', 'name slug').sort({ displayOrder: 1, name: 1 }).lean(),
            ]);
            res.status(200).json({ success: true, data: { brands, models } });
        }
        catch (err) {
            next(err);
        }
    }
    /** POST /bikes/admin/brands */
    static async adminCreateBrand(req, res, next) {
        try {
            const name = String(req.body?.name || '').trim();
            if (!name)
                return next(new types_js_1.AppError('Brand name is required.', 400));
            const slug = slugify(req.body?.slug || name);
            if (await BikeBrand_js_1.BikeBrandModel.exists({ slug })) {
                return next(new types_js_1.AppError('A bike brand with this name already exists.', 409));
            }
            const brand = await BikeBrand_js_1.BikeBrandModel.create({
                name,
                slug,
                logoUrl: req.body?.logoUrl ? String(req.body.logoUrl).trim() : `/brands/bikes/${slug}.svg`,
                displayOrder: Number(req.body?.displayOrder) || 99,
                isActive: true,
            });
            res.status(201).json({ success: true, data: brand });
        }
        catch (err) {
            next(err);
        }
    }
    /** POST /bikes/admin/models */
    static async adminCreateModel(req, res, next) {
        try {
            const { brandId, name, releaseYear, imageUrl } = req.body || {};
            if (!brandId || !mongoose_1.default.Types.ObjectId.isValid(String(brandId))) {
                return next(new types_js_1.AppError('Valid bike brand is required.', 400));
            }
            if (!name || !String(name).trim()) {
                return next(new types_js_1.AppError('Bike model name is required.', 400));
            }
            const brand = await BikeBrand_js_1.BikeBrandModel.findById(brandId).lean();
            if (!brand)
                return next(new types_js_1.AppError('Bike brand not found.', 404));
            const cleanName = String(name).trim();
            const baseSlug = slugify(`${brand.slug}-${cleanName}`);
            let slug = baseSlug;
            let i = 2;
            while (await BikeModel_js_1.BikeModel.exists({ slug })) {
                slug = `${baseSlug}-${i++}`;
            }
            const model = await BikeModel_js_1.BikeModel.create({
                brandId: brand._id,
                name: cleanName,
                slug,
                imageUrl: imageUrl ? String(imageUrl).trim() : undefined,
                releaseYear: Number(releaseYear) || new Date().getFullYear(),
                isActive: true,
            });
            res.status(201).json({ success: true, data: model });
        }
        catch (err) {
            next(err);
        }
    }
    /** DELETE /bikes/admin/models/:id */
    static async adminDeleteModel(req, res, next) {
        try {
            const { id } = req.params;
            if (!mongoose_1.default.Types.ObjectId.isValid(id))
                return next(new types_js_1.AppError('Model not found.', 404));
            await BikeModel_js_1.BikeModel.findByIdAndDelete(id);
            res.status(200).json({ success: true, message: 'Bike model removed.' });
        }
        catch (err) {
            next(err);
        }
    }
}
exports.BikeController = BikeController;
//# sourceMappingURL=BikeController.js.map