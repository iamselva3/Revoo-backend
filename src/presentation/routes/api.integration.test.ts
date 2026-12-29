import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import app from '../../app.js';
import { AdminUserModel } from '../../infrastructure/database/models/AdminUser.js';
import { BrandModel } from '../../infrastructure/database/models/Brand.js';
import { SmartphoneModel } from '../../infrastructure/database/models/SmartphoneModel.js';
import { StorageVariantModel } from '../../infrastructure/database/models/StorageVariant.js';
import { PricingRuleModel } from '../../infrastructure/database/models/PricingRule.js';
import { BuybackRequestModel } from '../../infrastructure/database/models/BuybackRequest.js';
import { CounterModel } from '../../infrastructure/database/models/Counter.js';
import { TokenService } from '../../infrastructure/security/tokenService.js';
import { GoogleAuthService } from '../../infrastructure/security/GoogleAuthService.js';
import { NotificationService } from '../../infrastructure/notifications/NotificationService.js';
import { OtpRecordModel } from '../../infrastructure/database/models/OtpRecord.js';
import { EmailOtpLimitModel } from '../../infrastructure/database/models/EmailOtpLimit.js';
import { AdminRole } from '../../shared/types.js';
import { StorageService } from '../../infrastructure/storage/StorageService.js';

describe('REVOO Backend Integration Tests', () => {
  let mongoServer: MongoMemoryServer;
  let adminToken: string;
  let customerToken: string;
  let sampleBrandId: string;
  let sampleModelId: string;
  let sampleVariantId: string;

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    const mongoUri = mongoServer.getUri();
    await mongoose.connect(mongoUri);

    // Create Admin User
    const passwordHash = await TokenService.hashPassword('AdminTest123!');
    const admin = await AdminUserModel.create({
      email: 'admin@revoo.test',
      fullName: 'Test Admin',
      passwordHash,
      role: AdminRole.SUPER_ADMIN,
      isActive: true,
    });

    const adminTokens = TokenService.generateAdminTokenPair({
      adminId: admin._id.toString(),
      email: admin.email,
      role: admin.role,
      fullName: admin.fullName,
      type: 'ADMIN',
    });
    adminToken = adminTokens.accessToken;

    // Create Sample Brand & Model
    const brand = await BrandModel.create({
      name: 'Apple',
      slug: 'apple',
      isActive: true,
      displayOrder: 1,
    });
    sampleBrandId = brand._id.toString();

    const model = await SmartphoneModel.create({
      brandId: brand._id,
      name: 'iPhone 15 Pro',
      slug: 'iphone-15-pro',
      releaseYear: 2023,
      basePrice: 70000,
      isPublished: true,
    });
    sampleModelId = model._id.toString();

    const variant = await StorageVariantModel.create({
      modelId: model._id,
      capacity: '256GB',
      priceModifier: 5000,
      isPublished: true,
    });
    sampleVariantId = variant._id.toString();

    await PricingRuleModel.create({
      modelId: model._id,
      variantId: variant._id,
      basePrice: 70000,
      storagePriceAdjustment: 5000,
      version: 1,
      isActive: true,
    });
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  describe('Health Check API', () => {
    test('GET /api/v1/health returns status HEALTHY', async () => {
      const res = await request(app).get('/api/v1/health');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('HEALTHY');
    });
  });

  describe('Customer Auth & OTP Flow', () => {
    const testDestination = '+919988776655';

    test('POST /api/v1/auth/customer/request-otp generates OTP', async () => {
      const res = await request(app)
        .post('/api/v1/auth/customer/request-otp')
        .send({ destination: testDestination, channel: 'WHATSAPP' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.resendCooldownSeconds).toBe(60);
    });

    test('Re-requesting immediately is throttled with 429', async () => {
      const res = await request(app)
        .post('/api/v1/auth/customer/request-otp')
        .send({ destination: testDestination, channel: 'WHATSAPP' });

      expect(res.status).toBe(429);
      expect(res.body.message).toContain('Please wait');
    });

    test('POST /api/v1/auth/customer/signup creates customer with password', async () => {
      const res = await request(app)
        .post('/api/v1/auth/customer/signup')
        .send({
          fullName: 'Ananya Sharma',
          identifier: 'ananya@revoo.test',
          password: 'SecurePassword123!',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.tokens.accessToken).toBeDefined();
      expect(res.body.data.user.email).toBe('ananya@revoo.test');
    });

    test('POST /api/v1/auth/customer/login-password authenticates customer', async () => {
      const res = await request(app)
        .post('/api/v1/auth/customer/login-password')
        .send({
          identifier: 'ananya@revoo.test',
          password: 'SecurePassword123!',
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.tokens.accessToken).toBeDefined();
    });

    test('Email OTP: request then verify signs the customer in', async () => {
      // Keep the test hermetic: never hit a real SMTP server from CI
      const sendSpy = jest
        .spyOn(NotificationService, 'sendOtp')
        .mockResolvedValue({ success: true, delivered: false, message: 'Email OTP sent (test)' });

      const email = 'otp.tester@example.com';
      const requested = await request(app)
        .post('/api/v1/auth/customer/request-otp')
        .send({ destination: email, channel: 'EMAIL' });

      expect(requested.status).toBe(200);
      expect(sendSpy).toHaveBeenCalledWith(email, 'EMAIL', expect.stringMatching(/^\d{6}$/), 5);
      const otp = requested.body.data.devOtp;
      expect(otp).toMatch(/^\d{6}$/);

      const verified = await request(app)
        .post('/api/v1/auth/customer/verify-otp')
        .send({ destination: email, channel: 'EMAIL', otp });

      expect(verified.status).toBe(200);
      expect(verified.body.data.user.email).toBe(email);
      expect(verified.body.data.tokens.accessToken).toBeDefined();
      sendSpy.mockRestore();
    });

    test('Email OTP rejects an invalid email address', async () => {
      const res = await request(app)
        .post('/api/v1/auth/customer/request-otp')
        .send({ destination: 'not-an-email', channel: 'EMAIL' });

      expect(res.status).toBe(400);
    });

    test('Email OTP locks an email for 24 hours after more than 3 sign-in code requests', async () => {
      const email = 'lockout.tester@gmail.com';
      const sendSpy = jest
        .spyOn(NotificationService, 'sendOtp')
        .mockResolvedValue({ success: true, delivered: true, message: `We've sent a 6-digit code to ${email}.` });

      for (let i = 1; i <= 3; i++) {
        // Clear 60s resend cooldown record so we test the 24h cap across >3 requests
        await OtpRecordModel.deleteMany({ destination: email, channel: 'EMAIL' });
        const okRes = await request(app)
          .post('/api/v1/auth/customer/request-otp')
          .send({ destination: email, channel: 'EMAIL' });
        expect(okRes.status).toBe(200);
      }
      expect(sendSpy).toHaveBeenCalledTimes(3);

      // 4th click (> 3 times) locks the email for 24 hours and does not call sendOtp
      await OtpRecordModel.deleteMany({ destination: email, channel: 'EMAIL' });
      const lockedRes = await request(app)
        .post('/api/v1/auth/customer/request-otp')
        .send({ destination: email, channel: 'EMAIL' });
      expect(lockedRes.status).toBe(429);
      expect(lockedRes.body.message).toContain('24 hours');
      expect(sendSpy).toHaveBeenCalledTimes(3);

      const limitDoc = await EmailOtpLimitModel.findOne({ email }).lean();
      expect(limitDoc?.lockedUntil).toBeTruthy();
      expect(new Date(limitDoc!.lockedUntil!).getTime()).toBeGreaterThan(Date.now() + 23 * 60 * 60 * 1000);

      // Subsequent attempt while locked is immediately rejected without sending email
      const retryWhileLocked = await request(app)
        .post('/api/v1/auth/customer/request-otp')
        .send({ destination: email, channel: 'EMAIL' });
      expect(retryWhileLocked.status).toBe(429);
      expect(sendSpy).toHaveBeenCalledTimes(3);
      sendSpy.mockRestore();
    });
  });

  describe('Catalogue & Pricing Valuation', () => {
    test('GET /api/v1/catalogue/brands returns active brands', async () => {
      const res = await request(app).get('/api/v1/catalogue/brands');
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeGreaterThan(0);
      expect(res.body.data[0].name).toBe('Apple');
    });

    test('GET /api/v1/catalogue/brands/:brandId/models returns models', async () => {
      const res = await request(app).get(`/api/v1/catalogue/brands/${sampleBrandId}/models`);
      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(1);
      expect(res.body.data[0].name).toBe('iPhone 15 Pro');
      // "Get up to" price = base + best variant modifier
      expect(res.body.data[0].maxPrice).toBe(75000);
    });

    test('GET /api/v1/catalogue/models/:modelId returns per-variant prices', async () => {
      const res = await request(app).get(`/api/v1/catalogue/models/${sampleModelId}`);
      expect(res.status).toBe(200);
      expect(res.body.data.variants[0].price).toBe(75000);
      expect(res.body.data.maxPrice).toBe(75000);
    });

    test('POST /api/v1/catalogue/estimate ignores a client-supplied basePrice for catalogue models', async () => {
      const res = await request(app)
        .post('/api/v1/catalogue/estimate')
        .send({
          modelId: sampleModelId,
          variantId: sampleVariantId,
          basePrice: 999999,
          basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: true },
          touchGlassCondition: 'NO_SCRATCH',
          screenDisplayCondition: 'NO_SPOT',
          backPanelCondition: 'NO_DEFECTS',
          sidePanelCondition: 'NO_DEFECTS',
          hasOriginalBox: true,
          hasOriginalCharger: true,
          hasValidBill: true,
        });

      expect(res.status).toBe(200);
      expect(res.body.data.valuation.finalCalculatedAmount).toBe(75000);
    });

    test('POST /api/v1/catalogue/estimate calculates accurate indicative estimate', async () => {
      const res = await request(app)
        .post('/api/v1/catalogue/estimate')
        .send({
          modelId: sampleModelId,
          variantId: sampleVariantId,
          displayCondition: 'FLAWLESS',
          bodyCondition: 'FLAWLESS',
          batteryHealth: 'EXCELLENT',
          functionalFaults: {
            frontCameraFaulty: false,
            backCameraFaulty: false,
            faceIdOrFingerprintFaulty: false,
            speakerOrMicFaulty: false,
            chargingPortFaulty: false,
            wirelessOrBluetoothFaulty: false,
          },
          hasOriginalBox: true,
          hasOriginalCharger: true,
          hasValidBill: true,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.valuation.finalCalculatedAmount).toBe(75000); // 70000 base + 5000 storage modifier with full accessories pool
      expect(res.body.data.disclaimer).toBeDefined();
    });

    test("POST /api/v1/catalogue/estimate takes off the admin's display-not-original %", async () => {
      const rule = await PricingRuleModel.create({
        modelId: sampleModelId,
        basePrice: 70000,
        version: 3,
        isActive: true,
        deductionPercentages: { basicQuestions: { displayNotOriginal: 20 } },
      });
      try {
        const quote = (isDisplayOriginal: boolean) =>
          request(app).post('/api/v1/catalogue/estimate').send({
            modelId: sampleModelId,
            variantId: sampleVariantId,
            basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal, hasValidWarranty: true },
            touchGlassCondition: 'NO_SCRATCH',
            screenDisplayCondition: 'NO_SPOT',
            backPanelCondition: 'NO_DEFECTS',
            sidePanelCondition: 'NO_DEFECTS',
            hasOriginalBox: true,
            hasOriginalCharger: true,
            hasValidBill: true,
          });
        const replaced = await quote(false);
        expect(replaced.status).toBe(200);
        expect(replaced.body.data.finalPrice).toBe(75000 - 15000);
        expect(replaced.body.data.valuation.breakdown.find((b: any) => b.component === 'Display not original')?.adjustment).toBe(-15000);
        expect((await quote(true)).body.data.finalPrice).toBe(75000);
      } finally {
        await PricingRuleModel.deleteOne({ _id: rule._id });
      }
    });

    test("POST /api/v1/catalogue/estimate uses the admin's % for every answer (Pricing window)", async () => {
      const rule = await PricingRuleModel.create({
        modelId: sampleModelId,
        basePrice: 70000,
        version: 4,
        isActive: true,
        deductionPercentages: {
          touchGlass: { MINOR_SCRATCHES: 10 },
          screenDisplay: { MINOR_SPOTS: 2 },
          hardwareFaults: { vibratorNotWorking: 4 },
          basicQuestions: { noWarranty: 6 },
        },
      });
      try {
        const res = await request(app)
          .post('/api/v1/catalogue/estimate')
          .send({
            modelId: sampleModelId,
            variantId: sampleVariantId,
            declaredCondition: {
              basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: false },
              touchGlassCondition: 'MINOR_SCRATCHES',
              screenDisplayCondition: 'MINOR_SPOTS',
              backPanelCondition: 'NO_DEFECTS',
              sidePanelCondition: 'NO_DEFECTS',
              hardwareFaults: { vibratorNotWorking: true },
              hasOriginalBox: true,
              hasOriginalCharger: true,
              hasValidBill: false,
            },
          });
        expect(res.status).toBe(200);
        // 75000 - 10% touch glass - 2% spots - 4% vibration - 6% no warranty
        const expected = 75000 - 7500 - 1500 - 3000 - 4500;
        expect(res.body.data.finalPrice).toBe(expected);
        expect(res.body.data.valuation.finalCalculatedAmount).toBe(expected);
        const names = res.body.data.valuation.breakdown.map((b: any) => b.component);
        expect(names).toEqual(expect.arrayContaining(['Touch glass: minor scratches', 'Screen: 1–2 minor spots', 'Vibration not working', 'No valid warranty']));
      } finally {
        await PricingRuleModel.deleteOne({ _id: rule._id });
      }
    });

    test('Pricing window: shows the engine defaults for every answer, and what it saves changes the quote', async () => {
      const auth = { Authorization: `Bearer ${adminToken}` };
      const answers = {
        basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: true },
        touchGlassCondition: 'HEAVY_SCRATCHES',
        screenDisplayCondition: 'NO_SPOT',
        backPanelCondition: 'NO_DEFECTS',
        sidePanelCondition: 'NO_DEFECTS',
        hardwareFaults: {},
        hasOriginalBox: true,
        hasOriginalCharger: true,
        hasValidBill: true,
      };
      const quote = async () =>
        (await request(app).post('/api/v1/catalogue/estimate').send({ modelId: sampleModelId, variantId: sampleVariantId, declaredCondition: answers }))
          .body.data.finalPrice;

      const before = await PricingRuleModel.find({ modelId: sampleModelId, isActive: true }).lean();
      try {
        await PricingRuleModel.updateMany({ modelId: sampleModelId }, { $set: { isActive: false } });

        // Nothing saved: the window gets the engine's defaults for every answer
        const shown = await request(app).get(`/api/v1/pricing/model/${sampleModelId}`).set(auth);
        expect(shown.status).toBe(200);
        const dp = shown.body.data.deductionPercentages;
        // The client's standard %
        expect(dp.basicQuestions).toMatchObject({ phoneNotWorking: 87.9, touchscreenNotWorking: 60, displayNotOriginal: 65, noWarranty: 25 });
        expect(dp.screenDisplay).toMatchObject({ MINOR_SPOTS: 12, MAJOR_SPOTS_OR_LINES: 28 });
        expect(dp.touchGlass).toMatchObject({ MINOR_SCRATCHES: 6, HEAVY_SCRATCHES: 12, CRACKED_GLASS: 35 });
        expect(dp.backPanel).toMatchObject({ MINOR_SCRATCHES: 3, HEAVY_SCRATCHES: 8, BACK_PANEL_BROKEN: 15 });
        expect(dp.sidePanel).toMatchObject({ MINOR_DENT_OR_SCRATCHES: 3, HEAVY_DENT: 8, BENT_OR_BROKEN: 12 });
        expect(dp.hardwareFaults).toMatchObject({ batteryHealthBelow83: 15, vibratorNotWorking: 5, proximitySensorNotWorking: 8, networkProblem: 50 });
        expect(await quote()).toBe(75000 - 9000); // heavy glass scratches 12% by default

        // The admin saves 20% for heavy glass scratches: the quote follows
        const saved = await request(app)
          .put(`/api/v1/pricing/model/${sampleModelId}`)
          .set(auth)
          .send({ basePrice: 70000, deductionPercentages: { ...dp, touchGlass: { ...dp.touchGlass, HEAVY_SCRATCHES: 20 } }, reasonForChange: 'test' });
        expect(saved.status).toBe(200);
        expect(await quote()).toBe(75000 - 15000);
        const reloaded = await request(app).get(`/api/v1/pricing/model/${sampleModelId}`).set(auth);
        expect(reloaded.body.data.deductionPercentages.touchGlass.HEAVY_SCRATCHES).toBe(20);
      } finally {
        await PricingRuleModel.deleteMany({ modelId: sampleModelId, _id: { $nin: before.map((r) => r._id) } });
        await PricingRuleModel.updateMany({ _id: { $in: before.map((r) => r._id) } }, { $set: { isActive: true } });
      }
    });

    test('phones, laptops and TVs are listed separately (stored category, not the name)', async () => {
      const laptopBrand = await BrandModel.create({ name: 'LaptopOnly', slug: 'laptoponly', isActive: true });
      const laptop = await SmartphoneModel.create({ brandId: laptopBrand._id, name: 'Some Ultrabook 14', slug: 'some-ultrabook-14', basePrice: 50000, category: 'laptop' });
      const tv = await SmartphoneModel.create({ brandId: sampleBrandId, name: 'Crystal 43 inch', slug: 'crystal-43-inch', basePrice: 20000, category: 'tv' });
      try {
        const names = async (category: string) =>
          (await request(app).get(`/api/v1/catalogue/brands/${sampleBrandId}/models`).query({ category })).body.data.map((m: any) => m.name);
        // The website says "phone", the app says "mobile" / "laptops" / "tv"
        expect(await names('phone')).not.toContain('Crystal 43 inch');
        expect(await names('mobile')).toEqual(await names('phone'));
        expect(await names('tv')).toEqual(['Crystal 43 inch']);

        const brands = async (category?: string) =>
          (await request(app).get('/api/v1/catalogue/brands').query(category ? { category } : {})).body.data.map((b: any) => b.slug);
        expect(await brands('phone')).not.toContain('laptoponly');
        expect(await brands('laptops')).toEqual(['laptoponly']);
        expect(await brands()).toContain('laptoponly'); // no category: every active brand (older apps)

        const admin = await request(app).get('/api/v1/catalogue/admin/models').query({ category: 'laptop' }).set('Authorization', `Bearer ${adminToken}`);
        expect(admin.body.data.map((m: any) => m.name)).toEqual(['Some Ultrabook 14']);
      } finally {
        await SmartphoneModel.deleteMany({ _id: { $in: [laptop._id, tv._id] } });
        await BrandModel.deleteOne({ _id: laptopBrand._id });
      }
    });

    test("POST /api/v1/catalogue/estimate takes off the admin's phone-age %", async () => {
      const rule = await PricingRuleModel.create({
        modelId: sampleModelId,
        basePrice: 70000,
        version: 2,
        isActive: true,
        deductionPercentages: { deviceAge: { BELOW_3_MONTHS: 0, ABOVE_11_MONTHS: 10 } },
      });
      try {
        const quote = (deviceAge: string) =>
          request(app).post('/api/v1/catalogue/estimate').send({
            modelId: sampleModelId,
            variantId: sampleVariantId,
            basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: true },
            touchGlassCondition: 'NO_SCRATCH',
            screenDisplayCondition: 'NO_SPOT',
            backPanelCondition: 'NO_DEFECTS',
            sidePanelCondition: 'NO_DEFECTS',
            hasOriginalBox: true,
            hasOriginalCharger: true,
            hasValidBill: true,
            deviceAge,
          });

        const old = await quote('ABOVE_11_MONTHS');
        expect(old.status).toBe(200);
        expect(old.body.data.finalPrice).toBe(75000 - 7500);
        const line = old.body.data.valuation.breakdown.find((b: any) => b.component === 'Phone age: Above 11 months');
        expect(line?.adjustment).toBe(-7500);

        const recent = await quote('BELOW_3_MONTHS');
        expect(recent.body.data.finalPrice).toBe(75000);
      } finally {
        await PricingRuleModel.deleteOne({ _id: rule._id });
      }
    });
  });

  describe('Customer Google OAuth Authentication', () => {
    const verifiedGoogleUser = {
      googleId: 'g_sub_1234567890',
      email: 'google.tester@gmail.com',
      fullName: 'Google Test User',
      isEmailVerified: true,
    };

    afterEach(() => jest.restoreAllMocks());

    test('POST /api/v1/auth/customer/google - rejects an unverified email-only request (no Google token)', async () => {
      const res = await request(app)
        .post('/api/v1/auth/customer/google')
        .send({
          email: 'victim@gmail.com',
          fullName: 'Not Really Google',
          googleId: 'g_forged',
        });

      expect(res.status).toBe(400);
      expect(res.body.data?.tokens).toBeUndefined();
    });

    test('POST /api/v1/auth/customer/google - Authenticates new Google customer from a verified ID token without sending OTP email', async () => {
      jest.spyOn(GoogleAuthService, 'verifyGoogleIdToken').mockResolvedValue(verifiedGoogleUser);
      const otpSpy = jest.spyOn(NotificationService, 'sendOtp');
      const res = await request(app).post('/api/v1/auth/customer/google').send({ idToken: 'signed.google.jwt' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user.email).toBe('google.tester@gmail.com');
      expect(res.body.data.user.authProvider).toBe('google');
      expect(res.body.data.tokens.accessToken).toBeDefined();
      expect(res.body.data.tokens.refreshToken).toBeDefined();
      expect(otpSpy).not.toHaveBeenCalled();
    });

    test('POST /api/v1/auth/customer/google - Re-authenticating existing user retains Google ID', async () => {
      jest.spyOn(GoogleAuthService, 'verifyGoogleIdToken').mockResolvedValue(verifiedGoogleUser);
      const res = await request(app).post('/api/v1/auth/customer/google').send({ idToken: 'signed.google.jwt' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user.email).toBe('google.tester@gmail.com');
    });

    test('POST /api/v1/auth/customer/google - rejects a Google account with an unverified email', async () => {
      jest
        .spyOn(GoogleAuthService, 'verifyGoogleIdToken')
        .mockResolvedValue({ ...verifiedGoogleUser, email: 'unverified@gmail.com', isEmailVerified: false });
      const res = await request(app).post('/api/v1/auth/customer/google').send({ idToken: 'signed.google.jwt' });

      expect(res.status).toBe(401);
    });
  });

  describe('Customer bookings & profile', () => {
    let tokenA: string;
    let tokenB: string;
    let requestNumber: string;

    const signup = async (email: string, fullName: string) => {
      const res = await request(app)
        .post('/api/v1/auth/customer/signup')
        .send({ fullName, identifier: email, password: 'SecurePassword123!' });
      expect(res.status).toBe(201);
      return res.body.data.tokens.accessToken as string;
    };

    // Exactly what the website's pickup form sends
    const webBooking = (overrides: Record<string, any> = {}) => ({
      device: { brand: 'Apple', modelName: 'iPhone 15 Pro', modelId: sampleModelId, variant: '256GB', variantId: sampleVariantId },
      modelId: sampleModelId,
      variantId: sampleVariantId,
      conditions: {
        basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: false },
        screenDisplayCondition: 'NO_SPOT',
        touchGlassCondition: 'MINOR_SCRATCHES',
        backPanelCondition: 'NO_DEFECTS',
        sidePanelCondition: 'NO_DEFECTS',
        hardwareFaults: { batteryHealthBelow83: true },
        hasValidBill: true,
        summary: [{ title: 'Screen', items: ['No spot', 'Minor scratches'] }],
      },
      indicativeValuation: 60000,
      pickupAddress: {
        fullName: 'Selva Ganesh',
        phone: '+91 98450 12345',
        alternatePhone: '099620 11122',
        addressLine1: 'No. 42, North Mada Street',
        addressLine2: 'Anna Nagar',
        city: 'Chennai',
        state: 'Tamil Nadu',
        pincode: '600040',
      },
      scheduledPickupDate: '2026-11-12',
      preferredTimeWindow: 'Morning (10:00 AM - 01:00 PM)',
      paymentDetails: { paymentMethod: 'UPI', upiId: 'selva@okhdfcbank' },
      ...overrides,
    });

    beforeAll(async () => {
      tokenA = await signup('booking.a@revoo.test', 'Selva Ganesh');
      tokenB = await signup('booking.b@revoo.test', 'Other Person');
    });

    test('POST /api/v1/requests accepts the website booking payload', async () => {
      const email = jest.spyOn(NotificationService, 'emailAdmins');
      const res = await request(app).post('/api/v1/requests').set('Authorization', `Bearer ${tokenA}`).send(webBooking());

      expect(res.status).toBe(201);
      const saved = res.body.data;
      requestNumber = saved.requestNumber;
      // The team gets an email about the new request
      expect(email).toHaveBeenCalledTimes(1);
      const alert = email.mock.calls[0][0];
      expect(alert.subject).toContain(saved.requestNumber);
      expect(alert.replyTo).toBe('booking.a@revoo.test');
      expect(alert.fields).toEqual(expect.arrayContaining([
        { label: 'Full name', value: 'Selva Ganesh' },
        { label: 'Phone', value: '+91 98450 12345', href: 'tel:+919845012345' },
        { label: 'Alternative phone', value: '+91 99620 11122', href: 'tel:+919962011122' },
        { label: 'Payout', value: 'UPI · selva@okhdfcbank' },
      ]));
      email.mockRestore();
      expect(saved.pickupAddress.street).toBe('No. 42, North Mada Street');
      expect(saved.pickupAddress.area).toBe('Anna Nagar');
      expect(saved.pickupAddress.pincode).toBe('600040');
      expect(saved.customerDetails.phone).toBe('9845012345');
      expect(saved.customerDetails.alternatePhone).toBe('9962011122');
      expect(saved.payoutDetails).toMatchObject({ method: 'UPI', upiId: 'selva@okhdfcbank' });
      expect(saved.deviceDetails.storageCapacity).toBe('256GB');
      expect(saved.declaredCondition.touchGlassCondition).toBe('MINOR_SCRATCHES');
      expect(saved.declaredCondition.hardwareFaults.batteryHealthBelow83).toBe(true);
      expect(saved.declaredCondition.summary[0].items).toContain('Minor scratches');
    });

    test('POST /api/v1/requests rejects an incomplete address', async () => {
      const res = await request(app)
        .post('/api/v1/requests')
        .set('Authorization', `Bearer ${tokenA}`)
        .send(webBooking({ pickupAddress: { addressLine1: 'Somewhere', city: 'Chennai', state: 'Tamil Nadu', pincode: '12' } }));
      expect(res.status).toBe(400);
    });

    test('GET /api/v1/requests/my returns pickup details with a masked bank account', async () => {
      await request(app)
        .post('/api/v1/requests')
        .set('Authorization', `Bearer ${tokenA}`)
        .send(
          webBooking({
            paymentDetails: { paymentMethod: 'BANK_TRANSFER', bankAccount: { accountNumber: '50100234566789', ifscCode: 'hdfc0001234' } },
          })
        );

      const res = await request(app).get('/api/v1/requests/my').set('Authorization', `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      const [bank, upi] = res.body.data; // newest first
      expect(bank.payoutDetails.accountNumber).toBe('•••• 6789');
      expect(bank.payoutDetails.ifscCode).toBe('HDFC0001234');
      expect(upi.customer.phone).toBe('9845012345');
      expect(upi.customer.alternatePhone).toBe('9962011122');
      expect(upi.pickupAddress.area).toBe('Anna Nagar');
      expect(upi.device.modelName).toBe('iPhone 15 Pro');
      expect(upi.device.slug).toBe('iphone-15-pro');
    });

    test('alternative phone: optional, must be a real mobile number, kept once when it is the same number', async () => {
      const send = (alternatePhone: any) =>
        request(app)
          .post('/api/v1/requests')
          .set('Authorization', `Bearer ${tokenA}`)
          .send(webBooking({ pickupAddress: { ...webBooking().pickupAddress, alternatePhone } }));

      const bad = await send('12345');
      expect(bad.status).toBe(400);
      expect(bad.body.message).toBe('Please enter a valid 10-digit alternative phone number, or leave it empty.');

      const same = await send('98450 12345');
      expect(same.status).toBe(201);
      expect(same.body.data.customerDetails.alternatePhone).toBeUndefined();

      // Older apps don't send it at all
      const none = await send(undefined);
      expect(none.status).toBe(201);
      expect(none.body.data.customerDetails.alternatePhone).toBeUndefined();
    });

    test('Same customer can book a second mobile (including with a new number), even after deleted requests / gaps', async () => {
      const year = new Date().getFullYear();
      // Create two requests and delete the first one so countDocuments() would collide if count-based
      const first = await request(app)
        .post('/api/v1/requests')
        .set('Authorization', `Bearer ${tokenB}`)
        .send(webBooking({ pickupAddress: { ...webBooking().pickupAddress, fullName: 'Customer B', phone: '9003367721' } }));
      expect(first.status).toBe(201);

      const secondSameCustomer = await request(app)
        .post('/api/v1/requests')
        .set('Authorization', `Bearer ${tokenB}`)
        .send(webBooking({ pickupAddress: { ...webBooking().pickupAddress, fullName: 'Customer B', phone: '9884012345' } }));
      expect(secondSameCustomer.status).toBe(201);
      expect(secondSameCustomer.body.data.requestNumber).not.toBe(first.body.data.requestNumber);
      expect(secondSameCustomer.body.data.customerDetails.phone).toBe('9884012345');

      // Delete the earlier request and clear the counter to simulate a legacy gap (count < max suffix)
      await BuybackRequestModel.deleteOne({ _id: first.body.data._id });
      await CounterModel.deleteOne({ _id: `buyback-request-${year}` });

      // Two concurrent submissions (new number & repeat phone) must both succeed with unique numbers
      const [c1, c2] = await Promise.all([
        request(app)
          .post('/api/v1/requests')
          .set('Authorization', `Bearer ${tokenB}`)
          .send(webBooking({ pickupAddress: { ...webBooking().pickupAddress, phone: '9003367722' } })),
        request(app)
          .post('/api/v1/requests')
          .set('Authorization', `Bearer ${tokenA}`)
          .send(webBooking({ pickupAddress: { ...webBooking().pickupAddress, phone: '9845012345' } })),
      ]);
      expect(c1.status).toBe(201);
      expect(c2.status).toBe(201);
      expect(c1.body.data.requestNumber).not.toBe(secondSameCustomer.body.data.requestNumber);
      expect(c2.body.data.requestNumber).not.toBe(c1.body.data.requestNumber);
    });

    test('GET /api/v1/requests/my/:requestNumber finds a request by its number', async () => {
      const res = await request(app).get(`/api/v1/requests/my/${requestNumber}`).set('Authorization', `Bearer ${tokenA}`);
      expect(res.status).toBe(200);
      expect(res.body.data.requestNumber).toBe(requestNumber);
    });

    test('Another customer cannot read the request', async () => {
      const res = await request(app).get(`/api/v1/requests/my/${requestNumber}`).set('Authorization', `Bearer ${tokenB}`);
      expect(res.status).toBe(404);
    });

    test('PUT /api/v1/auth/customer/profile updates name and phone but never the email', async () => {
      const res = await request(app)
        .put('/api/v1/auth/customer/profile')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ fullName: '  Selva   G  ', phone: '+91 98450 12345', email: 'attacker@example.com' });

      expect(res.status).toBe(200);
      expect(res.body.data.fullName).toBe('Selva G');
      expect(res.body.data.phone).toBe('9845012345');
      expect(res.body.data.email).toBe('booking.a@revoo.test');
    });

    test('PUT /api/v1/auth/customer/profile rejects an invalid mobile number', async () => {
      const res = await request(app)
        .put('/api/v1/auth/customer/profile')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ phone: '12345' });
      expect(res.status).toBe(400);
    });

    test('PUT /api/v1/auth/customer/profile refuses a number linked to another account', async () => {
      const res = await request(app)
        .put('/api/v1/auth/customer/profile')
        .set('Authorization', `Bearer ${tokenB}`)
        .send({ phone: '9845012345' });
      expect(res.status).toBe(409);
    });

    test('DELETE /api/v1/auth/customer/account deletes the user, scrubs PII and cancels pending pickups', async () => {
      const signupRes = await request(app)
        .post('/api/v1/auth/customer/signup')
        .send({ fullName: 'Delete Me', identifier: 'deleteme@genietn.in', password: 'SecurePassword123!' });
      expect(signupRes.status).toBe(201);
      const token = signupRes.body.data.tokens.accessToken as string;
      const userId = signupRes.body.data.user.id as string;

      const bookingRes = await request(app)
        .post('/api/v1/requests')
        .set('Authorization', `Bearer ${token}`)
        .send(webBooking({ pickupAddress: { fullName: 'Delete Me', phone: '9845099887', addressLine1: '10 Main Rd', city: 'Chennai', state: 'Tamil Nadu', pincode: '600040' } }));
      expect(bookingRes.status).toBe(201);
      const reqId = bookingRes.body.data._id;
      const image = await request(app).post('/api/v1/requests/upload')
        .set('Authorization', `Bearer ${token}`).attach('image', Buffer.from('synthetic photo'), 'test.png');
      expect(image.status).toBe(201);
      const imageUrl = image.body.data.imageUrl;
      expect((await request(app).get(imageUrl).set('Authorization', `Bearer ${token}`)).status).toBe(200);
      const { BuybackRequestModel } = await import('../../infrastructure/database/models/BuybackRequest.js');
      await BuybackRequestModel.updateOne({ _id: reqId }, { $set: {
        'deviceDetails.imeiOrSerial': 'synthetic-serial', 'payoutDetails.method': 'UPI',
        'payoutDetails.upiId': 'synthetic@upi', 'declaredCondition.additionalNotes': 'sensitive note',
        photoUrls: ['/uploads/requests/synthetic-legacy.png'],
      } });

      const custody = await request(app).post('/api/v1/requests').set('Authorization', `Bearer ${token}`)
        .send(webBooking({ pickupAddress: { fullName: 'Delete Me', phone: '9845099887', addressLine1: '11 Main Rd', city: 'Chennai', state: 'Tamil Nadu', pincode: '600040' } }));
      expect(custody.status).toBe(201);
      const custodyId = custody.body.data._id;
      await BuybackRequestModel.updateOne({ _id: custodyId }, { $set: { status: 'RETURN_INITIATED' } });
      const delRes = await request(app)
        .delete('/api/v1/auth/customer/account')
        .set('Authorization', `Bearer ${token}`);
      expect(delRes.status).toBe(200);
      expect(delRes.body.success).toBe(true);

      const { UserModel } = await import('../../infrastructure/database/models/User.js');
      const deletedUser = await UserModel.findById(userId);
      expect(deletedUser).toBeNull();

      const updatedReq = await BuybackRequestModel.findById(reqId);
      expect(updatedReq?.status).toBe('CANCELLED');
      expect(updatedReq?.customerDetails.fullName).toBe('Deleted User');
      expect(updatedReq?.customerDetails.phone).toBe('DELETED');
      expect(updatedReq?.pickupAddress.street).toBe('Deleted');
      expect(updatedReq?.payoutDetails?.upiId).toBeUndefined();
      expect(updatedReq?.deviceDetails.imeiOrSerial).toBeUndefined();
      expect(updatedReq?.userId).toBeUndefined();
      expect(updatedReq?.photoUrls).toEqual([]);
      const { StorageService } = await import('../../infrastructure/storage/StorageService.js');
      await expect(StorageService.readEvidence('requests', imageUrl.split('/').pop(), false)).rejects.toMatchObject({ code: 'ENOENT' });
      const { AccountRetentionTaskModel } = await import('../../infrastructure/database/models/AccountRetentionTask.js');
      expect(await AccountRetentionTaskModel.findById('media:' + reqId).lean()).toMatchObject({
        reason: 'EVIDENCE', evidence: ['/uploads/requests/synthetic-legacy.png'],
      });
      expect((await BuybackRequestModel.findById(custodyId))?.pickupAddress.street).toBe('11 Main Rd');
      expect(await AccountRetentionTaskModel.findById('booking:' + custodyId).lean()).toMatchObject({ reason: 'FULFILLMENT' });
      await BuybackRequestModel.updateOne({ _id: custodyId }, { $set: { status: 'RETURNED' } });
      const { finalizeClosedAccountBookings } = await import('../../infrastructure/security/eraseCustomerAccount.js');
      expect(await finalizeClosedAccountBookings(false)).toMatchObject({ eligible: 1, applied: false });
      expect(await finalizeClosedAccountBookings(true)).toMatchObject({ eligible: 1, applied: true });
      expect((await BuybackRequestModel.findById(custodyId))?.pickupAddress.street).toBe('Deleted');
      expect(await AccountRetentionTaskModel.findById('booking:' + custodyId)).toBeNull();
    });
  });

  describe('Team emails for enquiries and Buy orders', () => {
    test('a new enquiry emails the team', async () => {
      const email = jest.spyOn(NotificationService, 'emailAdmins');
      const res = await request(app).post('/api/v1/enquiries').send({ name: 'Selva', email: 'Selva@Example.com', phone: '9845012345', subject: 'Pickup time', message: 'After 5 pm please' });
      expect(res.status).toBe(201);
      expect(email).toHaveBeenCalledTimes(1);
      expect(email.mock.calls[0][0]).toMatchObject({ subject: `New enquiry ${res.body.data.ticketNumber}: Pickup time`, replyTo: 'selva@example.com' });
      email.mockRestore();
    });

    test('a new Buy order from the app emails the team', async () => {
      const email = jest.spyOn(NotificationService, 'emailAdmins');
      const res = await request(app).post('/api/v1/catalogue/orders').send({
        customerName: 'Priya', customerPhone: '9962067890', customerEmail: 'priya@example.com', shippingAddress: '15, 2nd Avenue, Chennai - 600040',
        productName: 'Galaxy S24 Ultra', brand: 'Samsung', unitPrice: 84999, totalAmount: 84999,
      });
      expect(res.status).toBe(201);
      expect(email).toHaveBeenCalledTimes(1);
      expect(email.mock.calls[0][0].subject).toBe(`New Buy order ${res.body.data.orderNumber}: Galaxy S24 Ultra · ₹84,999`);
      email.mockRestore();
    });
  });

  describe('Customer sessions (stay signed in)', () => {
    const login = async () => {
      const res = await request(app)
        .post('/api/v1/auth/customer/login-password')
        .send({ identifier: 'sessions@revoo.test', password: 'SecurePassword123!' });
      expect(res.status).toBe(200);
      return res.body.data.tokens as { accessToken: string; refreshToken: string };
    };
    const refresh = (refreshToken: string) =>
      request(app).post('/api/v1/auth/customer/refresh-token').send({ refreshToken });

    beforeAll(async () => {
      await request(app)
        .post('/api/v1/auth/customer/signup')
        .send({ fullName: 'Session Tester', identifier: 'sessions@revoo.test', password: 'SecurePassword123!' });
    });

    test('Refreshing returns a working new token pair', async () => {
      const first = await login();
      const res = await refresh(first.refreshToken);
      expect(res.status).toBe(200);
      const profile = await request(app)
        .get('/api/v1/auth/customer/profile')
        .set('Authorization', `Bearer ${res.body.data.accessToken}`);
      expect(profile.status).toBe(200);
    });

    test('Signing in on a second device does not log out the first', async () => {
      const deviceA = await login();
      const deviceB = await login();
      expect((await refresh(deviceA.refreshToken)).status).toBe(200);
      expect((await refresh(deviceB.refreshToken)).status).toBe(200);
    });

    test('Two refreshes at the same moment (two tabs) both succeed', async () => {
      const session = await login();
      const [one, two] = await Promise.all([refresh(session.refreshToken), refresh(session.refreshToken)]);
      expect(one.status).toBe(200);
      expect(two.status).toBe(200);
    });

    test('Reusing an old refresh token ends that session only', async () => {
      const victim = await login();
      const other = await login();
      const second = (await refresh(victim.refreshToken)).body.data.refreshToken;
      const third = (await refresh(second)).body.data.refreshToken;

      expect((await refresh(victim.refreshToken)).status).toBe(401); // stale token replayed
      expect((await refresh(third)).status).toBe(401); // that session is now closed
      expect((await refresh(other.refreshToken)).status).toBe(200); // other device unaffected
    });

    test('Logout ends this device only and works without a valid access token', async () => {
      const deviceA = await login();
      const deviceB = await login();
      const res = await request(app).post('/api/v1/auth/customer/logout').send({ refreshToken: deviceA.refreshToken });
      expect(res.status).toBe(200);
      expect((await refresh(deviceA.refreshToken)).status).toBe(401);
      expect((await refresh(deviceB.refreshToken)).status).toBe(200);
    });

    test('Garbage refresh tokens are rejected with 401', async () => {
      expect((await refresh('not-a-jwt-token')).status).toBe(401);
    });
  });

  describe('Admin sessions (no surprise logouts)', () => {
    const login = async () => {
      const res = await request(app)
        .post('/api/v1/auth/admin/login')
        .send({ email: 'admin@revoo.test', password: 'AdminTest123!' });
      expect(res.status).toBe(200);
      return res.body.data.tokens as { accessToken: string; refreshToken: string };
    };
    const refresh = (refreshToken: string) =>
      request(app).post('/api/v1/auth/admin/refresh-token').send({ refreshToken });

    test('Refreshing returns a working new token pair', async () => {
      const res = await refresh((await login()).refreshToken);
      expect(res.status).toBe(200);
      const profile = await request(app)
        .get('/api/v1/auth/admin/profile')
        .set('Authorization', `Bearer ${res.body.data.accessToken}`);
      expect(profile.status).toBe(200);
    });

    test('Several requests refreshing at the same moment all succeed', async () => {
      const session = await login();
      const results = await Promise.all([1, 2, 3, 4, 5].map(() => refresh(session.refreshToken)));
      results.forEach((r) => expect(r.status).toBe(200));
      // Everyone got the same successor, so whichever one the browser keeps is valid
      expect(new Set(results.map((r) => r.body.data.refreshToken)).size).toBe(1);
      expect((await refresh(results[4].body.data.refreshToken)).status).toBe(200);
    });

    test('Two computers signed in to the same admin account both stay signed in', async () => {
      const pcA = await login();
      const pcB = await login();
      expect((await refresh(pcA.refreshToken)).status).toBe(200);
      expect((await refresh(pcB.refreshToken)).status).toBe(200);
    });

    test('Reusing an old refresh token ends that session only', async () => {
      const victim = await login();
      const other = await login();
      const second = (await refresh(victim.refreshToken)).body.data.refreshToken;
      const third = (await refresh(second)).body.data.refreshToken;
      expect((await refresh(victim.refreshToken)).status).toBe(401);
      expect((await refresh(third)).status).toBe(401);
      expect((await refresh(other.refreshToken)).status).toBe(200);
    });

    test('Logout ends this computer only and works without an access token', async () => {
      const pcA = await login();
      const pcB = await login();
      expect((await request(app).post('/api/v1/auth/admin/logout').send({ refreshToken: pcA.refreshToken })).status).toBe(200);
      expect((await refresh(pcA.refreshToken)).status).toBe(401);
      expect((await refresh(pcB.refreshToken)).status).toBe(200);
    });

    test('A token issued before sessions existed is accepted once and moved into a session', async () => {
      const admin = await AdminUserModel.findOne({ email: 'admin@revoo.test' });
      const legacy = TokenService.generateAdminTokenPair({
        adminId: admin!._id.toString(),
        email: admin!.email,
        role: admin!.role,
        fullName: admin!.fullName,
        type: 'ADMIN',
      });
      await AdminUserModel.updateOne({ _id: admin!._id }, { $set: { refreshTokenHash: legacy.refreshTokenHash } });
      const res = await refresh(legacy.refreshToken);
      expect(res.status).toBe(200);
      expect((await refresh(res.body.data.refreshToken)).status).toBe(200);
    });
  });

  describe('Admin photo uploads', () => {
    // 1x1 PNG
    const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const created: string[] = [];
    const fs = require('fs') as typeof import('fs');
    const path = require('path') as typeof import('path');

    beforeAll(() => {
      // Tests never touch the real bucket: store on local disk and clean up afterwards
      jest.spyOn(StorageService, 'isR2Enabled').mockReturnValue(false);
    });
    afterAll(() => {
      created.forEach((url) => fs.rmSync(path.resolve(process.cwd(), url.replace(/^\//, '')), { force: true }));
      jest.restoreAllMocks();
    });

    test('POST /catalogue/admin/media stores the photo and returns its URL', async () => {
      const res = await request(app)
        .post('/api/v1/catalogue/admin/media')
        .set('Authorization', `Bearer ${adminToken}`)
        .field('folder', 'devices')
        .field('name', 'Test Phone 9')
        .attach('image', Buffer.from(PNG_BASE64, 'base64'), { filename: 'photo.png', contentType: 'image/png' });
      expect(res.status).toBe(201);
      expect(res.body.data.url).toMatch(/^\/uploads\/devices\/test-phone-9-[0-9a-f]{12}\.png$/);
      created.push(res.body.data.url);
    });

    test('Photo upload needs an admin login', async () => {
      const res = await request(app)
        .post('/api/v1/catalogue/admin/media')
        .attach('image', Buffer.from(PNG_BASE64, 'base64'), { filename: 'photo.png', contentType: 'image/png' });
      expect(res.status).toBe(401);
    });

    test('Non-image files are rejected', async () => {
      const res = await request(app)
        .post('/api/v1/catalogue/admin/media')
        .set('Authorization', `Bearer ${adminToken}`)
        .attach('image', Buffer.from('hello'), { filename: 'note.txt', contentType: 'text/plain' });
      expect(res.status).toBe(400);
    });

    test('A base64 photo sent with a brand is stored as a file, never kept in the database', async () => {
      const res = await request(app)
        .put(`/api/v1/catalogue/admin/brands/${sampleBrandId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ logoUrl: `data:image/png;base64,${PNG_BASE64}` });
      expect(res.status).toBe(200);
      const brand = await BrandModel.findById(sampleBrandId);
      expect(brand!.logoUrl).toMatch(/^\/uploads\/brands\/[a-z0-9-]+-[0-9a-f]{12}\.png$/);
      created.push(brand!.logoUrl as string);
    });
  });

  describe('Admin Operations & RBAC', () => {
    test('Unauthenticated request to admin route returns 401', async () => {
      const res = await request(app).get('/api/v1/dashboard/stats');
      expect(res.status).toBe(401);
    });

    test('Authenticated admin gets operational stats', async () => {
      const res = await request(app)
        .get('/api/v1/dashboard/stats')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.metrics).toBeDefined();
    });
  });

  describe('Phone age % set on the model', () => {
    const quote = () =>
      request(app).post('/api/v1/catalogue/estimate').send({
        modelId: sampleModelId,
        variantId: sampleVariantId,
        basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: true },
        touchGlassCondition: 'NO_SCRATCH',
        screenDisplayCondition: 'NO_SPOT',
        backPanelCondition: 'NO_DEFECTS',
        sidePanelCondition: 'NO_DEFECTS',
        hasOriginalBox: true,
        hasOriginalCharger: true,
        hasValidBill: true,
        deviceAge: 'ABOVE_11_MONTHS',
      });

    afterAll(async () => {
      await SmartphoneModel.updateOne({ _id: sampleModelId }, { $unset: { deviceAgeDeductions: 1 } });
    });

    test('Saving the model editor stores the % (cleaned up) and the quote uses it', async () => {
      const res = await request(app)
        .put(`/api/v1/catalogue/admin/models/${sampleModelId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ deviceAgeDeductions: { BELOW_3_MONTHS: 150, '6_TO_11_MONTHS': 'abc', ABOVE_11_MONTHS: 12 } });
      expect(res.status).toBe(200);
      expect(res.body.data.deviceAgeDeductions).toEqual({ BELOW_3_MONTHS: 90, ABOVE_11_MONTHS: 12 });

      const q = await quote();
      expect(q.body.data.finalPrice).toBe(75000 - 9000); // 12% of 75000

      const rule = await request(app).get(`/api/v1/pricing/model/${sampleModelId}`).set('Authorization', `Bearer ${adminToken}`);
      expect(rule.body.data.deductionPercentages.deviceAge.ABOVE_11_MONTHS).toBe(12);
    });

    test('Saving on the Pricing Engine page updates the same numbers', async () => {
      const res = await request(app)
        .put(`/api/v1/pricing/model/${sampleModelId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ basePrice: 70000, deductionPercentages: { deviceAge: { BELOW_3_MONTHS: 0, '3_TO_6_MONTHS': 2, '6_TO_11_MONTHS': 4, ABOVE_11_MONTHS: 5 } } });
      expect(res.status).toBe(200);

      const model: any = await SmartphoneModel.findById(sampleModelId).lean();
      expect(model.deviceAgeDeductions.ABOVE_11_MONTHS).toBe(5);
      expect((await quote()).body.data.finalPrice).toBe(75000 - 3750); // 5% of 75000
    });
  });

  describe('Security, Workflow & Pricing Bug-Hunter Regressions', () => {
    test('Signup refuses overwriting an existing OTP customer account lacking a password', async () => {
      const { UserModel } = await import('../../infrastructure/database/models/User.js');
      const { UserStatus } = await import('../../shared/types.js');
      await UserModel.create({
        email: 'otp.only@revoo.test',
        fullName: 'Existing OTP User',
        isVerified: true,
        status: UserStatus.ACTIVE,
      });

      const res = await request(app).post('/api/v1/auth/customer/signup').send({
        fullName: 'Attacker Name',
        identifier: 'otp.only@revoo.test',
        password: 'AttackerPassword123!',
      });
      expect(res.status).toBe(400);
    });

    test('Least-privilege role guards block INSPECTOR from pricing, final-offer, payments, and partner-access mutations', async () => {
      const inspector = await AdminUserModel.create({
        email: 'inspector.test@revoo.test',
        fullName: 'Inspector User',
        passwordHash: await TokenService.hashPassword('Inspector123!'),
        role: AdminRole.INSPECTOR,
        isActive: true,
      });
      const inspectorToken = TokenService.generateAdminTokenPair({
        adminId: String(inspector._id),
        email: inspector.email,
        role: inspector.role,
        fullName: inspector.fullName,
        type: 'ADMIN',
      }).accessToken;

      const [r1, r2, r3, r4] = await Promise.all([
        request(app)
          .put(`/api/v1/pricing/model/${sampleModelId}`)
          .set('Authorization', `Bearer ${inspectorToken}`)
          .send({ basePrice: 1 }),
        request(app)
          .post(`/api/v1/requests/admin/${sampleModelId}/final-offer`)
          .set('Authorization', `Bearer ${inspectorToken}`)
          .send({ finalOfferedAmount: 1000 }),
        request(app)
          .post(`/api/v1/requests/admin/${sampleModelId}/payments`)
          .set('Authorization', `Bearer ${inspectorToken}`)
          .send({ amount: 1000, paymentMethod: 'UPI', paymentReference: 'REF' }),
        request(app)
          .put(`/api/v1/partner/admin/employees/${sampleModelId}/access`)
          .set('Authorization', `Bearer ${inspectorToken}`)
          .send({ enabled: true, pin: '123456' }),
      ]);

      expect(r1.status).toBe(403);
      expect(r2.status).toBe(403);
      expect(r3.status).toBe(403);
      expect(r4.status).toBe(403);
    });

    test('Regex metacharacters in search/lookup params never throw HTTP 500', async () => {
      const [brandsRes, geoRes, adminReqRes] = await Promise.all([
        request(app).get('/api/v1/catalogue/brands/' + encodeURIComponent('(test[') + '/models'),
        request(app).get('/api/v1/geo/states').query({ q: '(test[' }),
        request(app)
          .get('/api/v1/requests/admin')
          .query({ search: '(test[', page: '0', limit: '-5' })
          .set('Authorization', `Bearer ${adminToken}`),
      ]);
      expect(brandsRes.status).toBe(200);
      expect(geoRes.status).toBe(200);
      expect(adminReqRes.status).toBe(200);
    });

    test('Estimate preserves explicit hasValidBill:false and legacy declaredCondition.displayCondition', async () => {
      const noBillRes = await request(app).post('/api/v1/catalogue/estimate').send({
        modelId: sampleModelId,
        variantId: sampleVariantId,
        hasValidBill: false,
        basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: true },
        screenDisplayCondition: 'NO_SPOT',
        touchGlassCondition: 'NO_SCRATCH',
        backPanelCondition: 'NO_DEFECTS',
        sidePanelCondition: 'NO_DEFECTS',
        hasOriginalBox: true,
        hasOriginalCharger: true,
      });
      const withBillRes = await request(app).post('/api/v1/catalogue/estimate').send({
        modelId: sampleModelId,
        variantId: sampleVariantId,
        hasValidBill: true,
        basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: true },
        screenDisplayCondition: 'NO_SPOT',
        touchGlassCondition: 'NO_SCRATCH',
        backPanelCondition: 'NO_DEFECTS',
        sidePanelCondition: 'NO_DEFECTS',
        hasOriginalBox: true,
        hasOriginalCharger: true,
        deviceAge: 'BELOW_3_MONTHS',
      });
      expect(noBillRes.status).toBe(200);
      expect(withBillRes.status).toBe(200);
      expect(noBillRes.body.data.finalPrice).toBeLessThan(withBillRes.body.data.finalPrice);

      const damagedLegacy = await request(app).post('/api/v1/catalogue/estimate').send({
        modelId: sampleModelId,
        variantId: sampleVariantId,
        declaredCondition: {
          basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: false },
          displayCondition: 'BROKEN_OR_DEAD_PIXELS',
          bodyCondition: 'FLAWLESS',
          batteryHealth: 'ABOVE_85',
          functionalFaults: {},
        },
      });
      const flawlessLegacy = await request(app).post('/api/v1/catalogue/estimate').send({
        modelId: sampleModelId,
        variantId: sampleVariantId,
        declaredCondition: {
          basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: false },
          displayCondition: 'FLAWLESS',
          bodyCondition: 'FLAWLESS',
          batteryHealth: 'ABOVE_85',
          functionalFaults: {},
        },
      });
      expect(damagedLegacy.status).toBe(200);
      expect(damagedLegacy.body.data.finalPrice).toBeLessThan(flawlessLegacy.body.data.finalPrice);
    });

    test('Public Buy order with productId enforces server catalogue price and CONFIRMED status', async () => {
      const { RefurbishedProductModel, DeviceGrade } = await import('../../infrastructure/database/models/RefurbishedProduct.js');
      const prod = await RefurbishedProductModel.create({
        name: 'Verified Pixel 8',
        brand: 'Google',
        storage: '128GB',
        color: 'Obsidian',
        grade: DeviceGrade.PRISTINE,
        batteryHealth: 99,
        originalPrice: 75000,
        salePrice: 42000,
        imageUrl: '/uploads/devices/pixel-8.png',
        inStock: true,
      });

      const orderRes = await request(app).post('/api/v1/catalogue/orders').send({
        customerName: 'Buyer One',
        customerPhone: '9845011122',
        customerEmail: 'buyer1@revoo.test',
        shippingAddress: 'Anna Nagar, Chennai - 600040',
        productId: String(prod._id),
        quantity: 2,
        unitPrice: 1,
        totalAmount: 1,
        status: 'PAID',
      });

      expect(orderRes.status).toBe(201);
      expect(orderRes.body.data.unitPrice).toBe(42000);
      expect(orderRes.body.data.totalAmount).toBe(84000);
      expect(orderRes.body.data.status).toBe('CONFIRMED');
    });
  });

  describe('Admin Customer Logins Directory', () => {
    test('GET /api/v1/dashboard/customers requires admin auth and lists customers with login methods without exposing secrets', async () => {
      const noAuth = await request(app).get('/api/v1/dashboard/customers');
      expect(noAuth.status).toBe(401);

      const custLogin = await request(app)
        .post('/api/v1/auth/customer/login-password')
        .send({ identifier: 'ananya@revoo.test', password: 'SecurePassword123!' });
      const custToken = custLogin.body.data.tokens.accessToken;

      const custDenied = await request(app)
        .get('/api/v1/dashboard/customers')
        .set('Authorization', `Bearer ${custToken}`);
      expect(custDenied.status).toBe(403);

      const res = await request(app)
        .get('/api/v1/dashboard/customers')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.summary.totalUsers).toBeGreaterThanOrEqual(3);
      expect(res.body.summary.byMethod.GOOGLE).toBeGreaterThanOrEqual(1);
      expect(res.body.summary.byMethod.EMAIL_OTP).toBeGreaterThanOrEqual(1);
      expect(res.body.summary.byMethod.PASSWORD).toBeGreaterThanOrEqual(1);
      expect(res.body.summary.currentlySignedIn).toBeGreaterThanOrEqual(1);

      const serialized = JSON.stringify(res.body.data);
      expect(serialized).not.toContain('passwordHash');
      expect(serialized).not.toContain('refreshTokenHash');
      expect(serialized).not.toContain('prevHash');

      // Filter strictly by GOOGLE OAuth logins
      const googleRes = await request(app)
        .get('/api/v1/dashboard/customers?method=GOOGLE')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(googleRes.status).toBe(200);
      expect(googleRes.body.data.length).toBeGreaterThanOrEqual(1);
      expect(googleRes.body.data.every((u: any) => u.authMethod === 'GOOGLE')).toBe(true);

      // Filter strictly by EMAIL_OTP logins + search
      const emailRes = await request(app)
        .get('/api/v1/dashboard/customers?method=EMAIL_OTP&search=otp.tester')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(emailRes.status).toBe(200);
      expect(emailRes.body.data.length).toBe(1);
      expect(emailRes.body.data[0].authMethod).toBe('EMAIL_OTP');
      expect(emailRes.body.data[0].email).toBe('otp.tester@example.com');
    });

    test('GET /api/v1/dashboard/customers/:id returns customer details + bookings and GET /guest-bookings isolates without-login bookings', async () => {
      // Create a without-login guest doorstep booking
      const guestCreate = await request(app)
        .post('/api/v1/requests')
        .send({
          device: { brand: 'Apple', modelName: 'iPhone 15 Pro', modelId: sampleModelId, variant: '256GB', variantId: sampleVariantId },
          modelId: sampleModelId,
          variantId: sampleVariantId,
          conditions: {
            basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: false },
            screenDisplayCondition: 'NO_SPOT',
            touchGlassCondition: 'NO_SCRATCHES',
            backPanelCondition: 'NO_DEFECTS',
            sidePanelCondition: 'NO_DEFECTS',
          },
          pickupAddress: {
            fullName: 'Guest Walkin',
            email: 'guest.doorstep@example.com',
            phone: '9777766665',
            alternatePhone: '9888877776',
            addressLine1: '18 Gandhi Nagar Main Rd',
            addressLine2: 'Adyar',
            city: 'Chennai',
            state: 'Tamil Nadu',
            pincode: '600020',
          },
          scheduledPickupDate: '2026-12-10',
          preferredTimeWindow: 'Evening (04:00 PM - 07:00 PM)',
          paymentDetails: { paymentMethod: 'INSTANT_CASH' },
        });
      expect(guestCreate.status).toBe(201);
      const guestReqNumber = guestCreate.body.data.requestNumber;

      // Logged-in customer lookup + detail drawer endpoint
      const listRes = await request(app)
        .get('/api/v1/dashboard/customers?search=booking.a@revoo.test')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.summary.guestBookingsCount).toBeGreaterThanOrEqual(1);
      const selva = listRes.body.data[0];
      expect(selva.email).toBe('booking.a@revoo.test');

      const detailRes = await request(app)
        .get(`/api/v1/dashboard/customers/${selva._id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.data.customer.email).toBe('booking.a@revoo.test');
      expect(Array.isArray(detailRes.body.data.customer.sessions)).toBe(true);
      expect(detailRes.body.data.bookings.length).toBeGreaterThanOrEqual(2);
      expect(detailRes.body.data.bookings.every((b: any) => b.isGuest === false)).toBe(true);
      expect(detailRes.body.data.bookings.some((b: any) => b.requestNumber === guestReqNumber)).toBe(false);
      const detailSerialized = JSON.stringify(detailRes.body.data);
      expect(detailSerialized).not.toContain('passwordHash');
      expect(detailSerialized).not.toContain('prevHash');

      const invalidIdRes = await request(app)
        .get('/api/v1/dashboard/customers/not-an-id')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(invalidIdRes.status).toBe(404);

      // Without-login guest bookings endpoint stays separate & requires admin auth
      const unauthGuestRes = await request(app).get('/api/v1/dashboard/guest-bookings');
      expect(unauthGuestRes.status).toBe(401);

      const guestListRes = await request(app)
        .get(`/api/v1/dashboard/guest-bookings?search=${encodeURIComponent(guestReqNumber)}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(guestListRes.status).toBe(200);
      expect(guestListRes.body.data.length).toBe(1);
      const g = guestListRes.body.data[0];
      expect(g.requestNumber).toBe(guestReqNumber);
      expect(g.isGuest).toBe(true);
      expect(g.customerDetails.fullName).toBe('Guest Walkin');
      expect(g.customerDetails.email).toBe('guest.doorstep@example.com');
      expect(g.customerDetails.phone).toBe('9777766665');
      expect(g.customerDetails.alternatePhone).toBe('9888877776');
      expect(g.pickupAddress.area).toBe('Adyar');
    });
  });
});

