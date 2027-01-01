import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { BikeBrandModel } from '../../infrastructure/database/models/BikeBrand.js';
import { BikeModel } from '../../infrastructure/database/models/BikeModel.js';
import { BikeEnquiryModel } from '../../infrastructure/database/models/BikeEnquiry.js';
import { getOrCreateBikePricingConfig } from '../../infrastructure/database/models/BikePricingConfig.js';
import { calculateBikeEstimate, mergeBikePricingConfig } from '../../domain/services/BikeValuationService.js';
import { runDrivexSync } from '../../infrastructure/pricing/drivex/DrivexSyncService.js';
import { NotificationService } from '../../infrastructure/notifications/NotificationService.js';
import { config } from '../../config/index.js';
import { AppError } from '../../shared/types.js';
import { AuthenticatedAdminRequest } from '../middlewares/auth.middleware.js';

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const nextEnquiryNumber = async (): Promise<string> => {
  const year = new Date().getFullYear();
  const count = await BikeEnquiryModel.countDocuments({});
  let seq = 1001 + count;
  while (await BikeEnquiryModel.exists({ enquiryNumber: `GENIE-BIKE-${year}-${seq}` })) {
    seq++;
  }
  return `GENIE-BIKE-${year}-${seq}`;
};

export class BikeController {
  /** GET /bikes/brands */
  public static async getBrands(_req: Request, res: Response, next: NextFunction) {
    try {
      const brands = await BikeBrandModel.find({ isActive: true }).sort({ displayOrder: 1, name: 1 }).lean();
      res.status(200).json({ success: true, data: brands });
    } catch (err) {
      next(err);
    }
  }

  /** GET /bikes/brands/:brandId/models */
  public static async getModelsByBrand(req: Request, res: Response, next: NextFunction) {
    try {
      const raw = String(req.params.brandId || '').trim();
      const brand = mongoose.Types.ObjectId.isValid(raw)
        ? await BikeBrandModel.findById(raw).lean()
        : await BikeBrandModel.findOne({ slug: raw.toLowerCase() }).lean();
      if (!brand) return next(new AppError('Bike brand not found.', 404));

      const models = await BikeModel.find({ brandId: brand._id, isActive: true })
        .sort({ displayOrder: 1, name: 1 })
        .lean();
      res.status(200).json({ success: true, data: { brand, models } });
    } catch (err) {
      next(err);
    }
  }

  /** GET /bikes/models/search?q=... */
  public static async searchModels(req: Request, res: Response, next: NextFunction) {
    try {
      const q = String(req.query.q || '').trim();
      if (q.length < 2) {
        return res.status(200).json({ success: true, data: [] });
      }
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');

      const matchingBrands = await BikeBrandModel.find({ isActive: true, name: regex }).select('_id').lean();
      const brandIds = matchingBrands.map((b) => b._id);

      const models = await BikeModel.find({
        isActive: true,
        $or: [{ name: regex }, ...(brandIds.length > 0 ? [{ brandId: { $in: brandIds } }] : [])],
      })
        .populate('brandId', 'name slug logoUrl')
        .sort({ displayOrder: 1, name: 1 })
        .limit(40)
        .lean();

      res.status(200).json({ success: true, data: models });
    } catch (err) {
      next(err);
    }
  }

  /** POST /bikes/inquiries */
  public static async submitEnquiry(req: Request, res: Response, next: NextFunction) {
    try {
      const {
        brandId,
        modelId,
        purchasedDate,
        ownersCount,
        vehicleNumber,
        rcNumber,
        insuranceDetails,
        kilometersDriven,
        notes,
        customerName,
        phone,
        email,
        city,
        pincode,
      } = req.body || {};

      if (!brandId || !mongoose.Types.ObjectId.isValid(String(brandId))) {
        return next(new AppError('Please select a bike brand.', 400));
      }
      if (!modelId || !mongoose.Types.ObjectId.isValid(String(modelId))) {
        return next(new AppError('Please select a bike model.', 400));
      }
      if (!purchasedDate || !String(purchasedDate).trim()) {
        return next(new AppError('Purchased date is required.', 400));
      }
      if (!ownersCount || !String(ownersCount).trim()) {
        return next(new AppError('Number of owners is required.', 400));
      }
      if (!vehicleNumber || !String(vehicleNumber).trim()) {
        return next(new AppError('Vehicle registration number is required.', 400));
      }
      if (!customerName || !String(customerName).trim()) {
        return next(new AppError('Your name is required.', 400));
      }
      const digits = String(phone || '').replace(/\D/g, '').slice(-10);
      if (!/^[6-9]\d{9}$/.test(digits)) {
        return next(new AppError('Please enter a valid 10-digit mobile number.', 400));
      }
      if (!city || !String(city).trim()) {
        return next(new AppError('City is required.', 400));
      }

      const [brand, model] = await Promise.all([
        BikeBrandModel.findById(brandId).lean(),
        BikeModel.findById(modelId).lean(),
      ]);
      if (!brand || !model) {
        return next(new AppError('Selected bike brand or model not found.', 404));
      }

      const enquiryNumber = await nextEnquiryNumber();
      const created = await BikeEnquiryModel.create({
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

      void NotificationService.emailAdmins({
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
        link: { label: 'Open Bike Inquiries in Admin', url: `${config.adminAlerts.adminUrl}/bikes` },
      });

      if (created.email) {
        void NotificationService.emailCustomer(created.email, {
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
    } catch (err) {
      next(err);
    }
  }

  /** GET /bikes/admin/inquiries */
  public static async adminListInquiries(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const filter: Record<string, any> = {};
      if (status && status !== 'ALL') filter.status = status;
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
      const items = await BikeEnquiryModel.find(filter).sort({ createdAt: -1 }).limit(200).lean();
      res.status(200).json({ success: true, data: items });
    } catch (err) {
      next(err);
    }
  }

  /** PATCH /bikes/admin/inquiries/:id */
  public static async adminUpdateEnquiry(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) return next(new AppError('Inquiry not found.', 404));
      const { status, quotedPrice, adminNotes } = req.body || {};
      const update: Record<string, any> = {};
      if (status) update.status = String(status).toUpperCase();
      if (quotedPrice !== undefined && quotedPrice !== null && quotedPrice !== '') {
        update.quotedPrice = Math.max(0, Math.round(Number(quotedPrice) || 0));
      }
      if (adminNotes !== undefined) update.adminNotes = String(adminNotes).trim();

      const updated = await BikeEnquiryModel.findByIdAndUpdate(id, { $set: update }, { new: true }).lean();
      if (!updated) return next(new AppError('Inquiry not found.', 404));
      res.status(200).json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }

  /** GET /bikes/admin/models */
  public static async adminListModels(_req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const [brands, models] = await Promise.all([
        BikeBrandModel.find({}).sort({ displayOrder: 1, name: 1 }).lean(),
        BikeModel.find({}).populate('brandId', 'name slug').sort({ displayOrder: 1, name: 1 }).lean(),
      ]);
      res.status(200).json({ success: true, data: { brands, models } });
    } catch (err) {
      next(err);
    }
  }

  /** POST /bikes/admin/brands */
  public static async adminCreateBrand(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) return next(new AppError('Brand name is required.', 400));
      const slug = slugify(req.body?.slug || name);
      if (await BikeBrandModel.exists({ slug })) {
        return next(new AppError('A bike brand with this name already exists.', 409));
      }
      const brand = await BikeBrandModel.create({
        name,
        slug,
        logoUrl: req.body?.logoUrl ? String(req.body.logoUrl).trim() : `/brands/bikes/${slug}.svg`,
        displayOrder: Number(req.body?.displayOrder) || 99,
        isActive: true,
      });
      res.status(201).json({ success: true, data: brand });
    } catch (err) {
      next(err);
    }
  }

  /** POST /bikes/admin/models */
  public static async adminCreateModel(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { brandId, name, releaseYear, imageUrl } = req.body || {};
      if (!brandId || !mongoose.Types.ObjectId.isValid(String(brandId))) {
        return next(new AppError('Valid bike brand is required.', 400));
      }
      if (!name || !String(name).trim()) {
        return next(new AppError('Bike model name is required.', 400));
      }
      const brand = await BikeBrandModel.findById(brandId).lean();
      if (!brand) return next(new AppError('Bike brand not found.', 404));

      const cleanName = String(name).trim();
      const baseSlug = slugify(`${brand.slug}-${cleanName}`);
      let slug = baseSlug;
      let i = 2;
      while (await BikeModel.exists({ slug })) {
        slug = `${baseSlug}-${i++}`;
      }
      const model = await BikeModel.create({
        brandId: brand._id,
        name: cleanName,
        slug,
        imageUrl: imageUrl ? String(imageUrl).trim() : undefined,
        releaseYear: Number(releaseYear) || new Date().getFullYear(),
        isActive: true,
      });
      res.status(201).json({ success: true, data: model });
    } catch (err) {
      next(err);
    }
  }

  /** DELETE /bikes/admin/models/:id */
  public static async adminDeleteModel(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) return next(new AppError('Model not found.', 404));
      await BikeModel.findByIdAndDelete(id);
      res.status(200).json({ success: true, message: 'Bike model removed.' });
    } catch (err) {
      next(err);
    }
  }

  /** POST /bikes/estimate */
  public static async estimatePrice(req: Request, res: Response, next: NextFunction) {
    try {
      const { modelId, manufacturingYear, kilometersDriven, ownersCount, condition } = req.body || {};
      if (!modelId || !mongoose.Types.ObjectId.isValid(String(modelId))) {
        return next(new AppError('Valid bike modelId is required.', 400));
      }
      const [model, cfg] = await Promise.all([
        BikeModel.findById(modelId).lean(),
        getOrCreateBikePricingConfig(),
      ]);
      if (!model) return next(new AppError('Bike model not found.', 404));

      const effectiveCfg = mergeBikePricingConfig(cfg, (model as any).customPricingRules);
      const result = calculateBikeEstimate(
        {
          basePrice: Number((model as any).basePrice || 0),
          manufacturingYear,
          kilometersDriven,
          ownersCount,
          condition,
        },
        effectiveCfg
      );
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  /** GET /bikes/admin/pricing-config */
  public static async adminGetPricingConfig(_req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const cfg = await getOrCreateBikePricingConfig();
      res.status(200).json({ success: true, data: cfg });
    } catch (err) {
      next(err);
    }
  }

  /** PUT /bikes/admin/pricing-config */
  public static async adminUpdatePricingConfig(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const cfg = await getOrCreateBikePricingConfig();
      const body = req.body || {};
      if (body.ageDepreciation) cfg.ageDepreciation = { ...cfg.ageDepreciation, ...body.ageDepreciation };
      if (body.kmDepreciation) cfg.kmDepreciation = { ...cfg.kmDepreciation, ...body.kmDepreciation };
      if (body.ownerDepreciation) cfg.ownerDepreciation = { ...cfg.ownerDepreciation, ...body.ownerDepreciation };
      if (body.conditionDeductions) {
        const { faults, ...rest } = body.conditionDeductions;
        cfg.conditionDeductions = {
          ...cfg.conditionDeductions,
          ...rest,
          faults: faults ? { ...cfg.conditionDeductions.faults, ...faults } : cfg.conditionDeductions.faults,
        };
      }
      if (body.minFloorPct !== undefined) cfg.minFloorPct = Math.max(5, Math.min(60, Number(body.minFloorPct) || 15));
      if (body.drivexAutoSyncEnabled !== undefined) cfg.drivexAutoSyncEnabled = Boolean(body.drivexAutoSyncEnabled);
      if (body.drivexPriceMultiplierPct !== undefined) {
        cfg.drivexPriceMultiplierPct = Math.max(40, Math.min(150, Number(body.drivexPriceMultiplierPct) || 100));
      }
      await cfg.save();
      res.status(200).json({ success: true, data: cfg });
    } catch (err) {
      next(err);
    }
  }

  /** POST /bikes/admin/drivex-scan */
  public static async adminDrivexScan(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const apply = req.body?.apply !== false;
      const importNew = Boolean(req.body?.importNew);
      const result = await runDrivexSync({ apply, importNew });
      res.status(200).json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }

  /** PATCH /bikes/admin/models/:id/price */
  public static async adminUpdateModelPrice(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) return next(new AppError('Model not found.', 404));
      const newPrice = Math.max(0, Math.round(Number(req.body?.basePrice) || 0));
      const doc = await BikeModel.findById(id);
      if (!doc) return next(new AppError('Model not found.', 404));
      const prevPrice = Number(doc.basePrice || 0);
      if (prevPrice !== newPrice) {
        doc.priceHistory.push({
          date: new Date(),
          source: 'ADMIN',
          previousPrice: prevPrice,
          newPrice,
          note: req.body?.note ? String(req.body.note).trim() : 'Manual admin update',
        });
        if (doc.priceHistory.length > 30) doc.priceHistory = doc.priceHistory.slice(-30);
        doc.basePrice = newPrice;
        await doc.save();
      }
      res.status(200).json({ success: true, data: doc });
    } catch (err) {
      next(err);
    }
  }

  /** PUT /bikes/admin/models/:id/pricing-rules */
  public static async adminUpdateModelRules(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      if (!mongoose.Types.ObjectId.isValid(id)) return next(new AppError('Model not found.', 404));
      const rules = req.body?.customPricingRules ?? null;
      const doc = await BikeModel.findByIdAndUpdate(
        id,
        rules ? { $set: { customPricingRules: rules } } : { $unset: { customPricingRules: '' } },
        { new: true }
      ).lean();
      if (!doc) return next(new AppError('Model not found.', 404));
      res.status(200).json({ success: true, data: doc });
    } catch (err) {
      next(err);
    }
  }

  /** POST /bikes/admin/bulk-adjust-price */
  public static async adminBulkAdjustPrice(req: AuthenticatedAdminRequest, res: Response, next: NextFunction) {
    try {
      const mode = req.body?.mode === 'percent' ? 'percent' : 'fixed';
      const value = Number(req.body?.value) || 0;
      if (!value) return next(new AppError('Adjustment value cannot be 0.', 400));

      const models = await BikeModel.find({ basePrice: { $gt: 0 } });
      let updated = 0;
      for (const doc of models) {
        const prev = Number(doc.basePrice || 0);
        const rawNext = mode === 'percent' ? prev * (1 + value / 100) : prev + value;
        const nextPrice = Math.max(1000, Math.round(rawNext / 100) * 100);
        if (nextPrice !== prev) {
          doc.priceHistory.push({
            date: new Date(),
            source: 'ADMIN_BULK',
            previousPrice: prev,
            newPrice: nextPrice,
            note: `Bulk ${mode === 'percent' ? `${value}%` : `₹${value}`} adjustment`,
          });
          if (doc.priceHistory.length > 30) doc.priceHistory = doc.priceHistory.slice(-30);
          doc.basePrice = nextPrice;
          await doc.save();
          updated++;
        }
      }
      res.status(200).json({ success: true, data: { updated, total: models.length } });
    } catch (err) {
      next(err);
    }
  }
}
