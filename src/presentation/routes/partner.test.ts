import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import app from '../../app.js';
import { AdminUserModel } from '../../infrastructure/database/models/AdminUser.js';
import { BrandModel } from '../../infrastructure/database/models/Brand.js';
import { SmartphoneModel } from '../../infrastructure/database/models/SmartphoneModel.js';
import { StorageVariantModel } from '../../infrastructure/database/models/StorageVariant.js';
import { PricingRuleModel } from '../../infrastructure/database/models/PricingRule.js';
import { EmployeeModel } from '../../infrastructure/database/models/Employee.js';
import { BuybackRequestModel } from '../../infrastructure/database/models/BuybackRequest.js';
import { DoorstepCheckModel } from '../../infrastructure/database/models/DoorstepCheck.js';
import { NotificationService } from '../../infrastructure/notifications/NotificationService.js';
import { TokenService } from '../../infrastructure/security/tokenService.js';
import { AdminRole, RequestStatus } from '../../shared/types.js';

/** Pickup partner app: sign in with a PIN, check the device at the door, admin sees every change. */
describe('Pickup partner app', () => {
  let mongoServer: MongoMemoryServer;
  let adminToken: string;
  let customerToken: string;
  let modelId: string;
  let variant256: string;
  let variant128: string;
  let employeeId: string;
  let partnerToken: string;
  let requestNumber: string;
  let requestId: string;

  const customerAnswers = {
    basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: false },
    screenDisplayCondition: 'NO_SPOT',
    touchGlassCondition: 'MINOR_SCRATCHES',
    backPanelCondition: 'NO_DEFECTS',
    sidePanelCondition: 'NO_DEFECTS',
    hardwareFaults: {},
    hasOriginalCharger: true,
    hasOriginalBox: true,
  };

  const asPartner = (req: request.Test) => req.set('Authorization', `Bearer ${partnerToken}`);
  const asAdmin = (req: request.Test) => req.set('Authorization', `Bearer ${adminToken}`);

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());

    const admin = await AdminUserModel.create({
      email: 'ops@genie.test',
      fullName: 'Ops Admin',
      passwordHash: await TokenService.hashPassword('AdminTest123!'),
      role: AdminRole.SUPER_ADMIN,
      isActive: true,
    });
    adminToken = TokenService.generateAdminTokenPair({
      adminId: admin._id.toString(),
      email: admin.email,
      role: admin.role,
      fullName: admin.fullName,
      type: 'ADMIN',
    }).accessToken;

    const brand = await BrandModel.create({ name: 'Apple', slug: 'apple', isActive: true, displayOrder: 1 });
    const model = await SmartphoneModel.create({
      brandId: brand._id,
      name: 'iPhone 15 Pro',
      slug: 'iphone-15-pro',
      releaseYear: 2023,
      basePrice: 70000,
      isPublished: true,
    });
    modelId = model._id.toString();
    const v256 = await StorageVariantModel.create({ modelId: model._id, capacity: '256GB', priceModifier: 5000, isPublished: true });
    const v128 = await StorageVariantModel.create({ modelId: model._id, capacity: '128GB', priceModifier: 0, isPublished: true });
    variant256 = v256._id.toString();
    variant128 = v128._id.toString();
    await PricingRuleModel.create({ modelId: model._id, variantId: v256._id, basePrice: 70000, storagePriceAdjustment: 5000, version: 1, isActive: true });

    const employee = await EmployeeModel.create({
      fullName: 'Karthik R',
      employeeCode: 'GP-101',
      phone: '+91 98765 43210',
      email: 'karthik@genie.test',
      district: 'Chennai',
    });
    employeeId = employee._id.toString();

    const signup = await request(app)
      .post('/api/v1/auth/customer/signup')
      .send({ fullName: 'Selva Ganesh', identifier: 'selva@genie.test', password: 'SecurePassword123!' });
    customerToken = signup.body.data.tokens.accessToken;

    const booking = await request(app)
      .post('/api/v1/requests')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        device: { brand: 'Apple', modelName: 'iPhone 15 Pro', modelId, variant: '256GB', variantId: variant256 },
        modelId,
        variantId: variant256,
        conditions: customerAnswers,
        pickupAddress: {
          fullName: 'Selva Ganesh',
          phone: '9845012345',
          addressLine1: 'No. 42, North Mada Street',
          city: 'Chennai',
          state: 'Tamil Nadu',
          pincode: '600040',
        },
      });
    expect(booking.status).toBe(201);
    requestNumber = booking.body.data.requestNumber;
    requestId = booking.body.data._id;
  }, 60000);

  afterAll(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  }, 30000);

  describe('Signing in', () => {
    test('no access until the admin sets a PIN', async () => {
      const res = await request(app).post('/api/v1/partner/login').send({ phone: '9876543210', pin: '123456' });
      expect(res.status).toBe(401);
    });

    test('the admin needs a 6-digit PIN to switch access on', async () => {
      const noPin = await asAdmin(request(app).put(`/api/v1/partner/admin/employees/${employeeId}/access`)).send({ enabled: true });
      expect(noPin.status).toBe(400);
      const shortPin = await asAdmin(request(app).put(`/api/v1/partner/admin/employees/${employeeId}/access`)).send({ enabled: true, pin: '12a4' });
      expect(shortPin.status).toBe(400);
    });

    test('admin sets a PIN; the PIN is never returned', async () => {
      const res = await asAdmin(request(app).put(`/api/v1/partner/admin/employees/${employeeId}/access`)).send({ enabled: true, pin: '482913' });
      expect(res.status).toBe(200);
      expect(res.body.data.partnerAccessEnabled).toBe(true);
      expect(res.body.data.partnerPinHash).toBeUndefined();
      const list = await asAdmin(request(app).get('/api/v1/employees'));
      expect(JSON.stringify(list.body)).not.toContain('partnerPinHash');
    });

    test('signs in with the phone number in any format, or the employee code', async () => {
      const byPhone = await request(app).post('/api/v1/partner/login').send({ phone: '+91 98765 43210', pin: '482913' });
      expect(byPhone.status).toBe(200);
      expect(byPhone.body.data.partner.fullName).toBe('Karthik R');
      partnerToken = byPhone.body.data.token;
      const byCode = await request(app).post('/api/v1/partner/login').send({ identifier: 'gp-101', pin: '482913' });
      expect(byCode.status).toBe(200);
    });

    test('wrong PINs count down, then lock the account for 15 minutes; the admin can reset it', async () => {
      for (let i = 4; i >= 1; i--) {
        const res = await request(app).post('/api/v1/partner/login').send({ phone: '9876543210', pin: '000000' });
        expect(res.status).toBe(401);
        expect(res.body.message).toContain(`${i} tr`);
      }
      const locked = await request(app).post('/api/v1/partner/login').send({ phone: '9876543210', pin: '000000' });
      expect(locked.status).toBe(429);
      // Even the right PIN waits while locked
      const right = await request(app).post('/api/v1/partner/login').send({ phone: '9876543210', pin: '482913' });
      expect(right.status).toBe(429);
      // A new PIN from the admin unlocks
      await asAdmin(request(app).put(`/api/v1/partner/admin/employees/${employeeId}/access`)).send({ enabled: true, pin: '482913' });
      const after = await request(app).post('/api/v1/partner/login').send({ phone: '9876543210', pin: '482913' });
      expect(after.status).toBe(200);
      partnerToken = after.body.data.token;
    });

    test('a partner token opens nothing in admin, and a customer token opens nothing in the partner app', async () => {
      const adminList = await asPartner(request(app).get('/api/v1/requests/admin'));
      expect(adminList.status).toBe(403);
      const partnerAdmin = await asPartner(request(app).get('/api/v1/partner/admin/checks'));
      expect(partnerAdmin.status).toBe(403);
      const customer = await request(app).get(`/api/v1/partner/requests/${requestNumber}`).set('Authorization', `Bearer ${customerToken}`);
      expect(customer.status).toBe(403);
      const none = await request(app).get(`/api/v1/partner/requests/${requestNumber}`);
      expect(none.status).toBe(401);
    });
  });

  describe('Checking the device at the door', () => {
    test('assigned pickups from Admin appear on GET /partner/assignments for that partner only', async () => {
      // Assign by name even without sending staffId to also test name->Employee resolution
      const assignRes = await asAdmin(request(app).post(`/api/v1/requests/admin/${requestId}/assign-collection`)).send({
        collectorStaffName: 'Karthik R',
        scheduledDate: '2026-12-10',
        timeSlot: 'Morning (10:00 AM - 01:00 PM)',
      });
      expect(assignRes.status).toBe(200);

      const mine = await asPartner(request(app).get('/api/v1/partner/assignments'));
      expect(mine.status).toBe(200);
      expect(mine.body.data.some((a: any) => a.requestNumber === requestNumber)).toBe(true);

      const otherEmp = await EmployeeModel.create({
        fullName: 'Other Executive',
        employeeCode: 'GP-999',
        phone: '+91 98765 00000',
        email: 'other@genie.test',
        district: 'Madurai',
        partnerAccessEnabled: true,
      });
      const otherToken = TokenService.generatePartnerToken({
        employeeId: String(otherEmp._id),
        fullName: otherEmp.fullName,
        employeeCode: otherEmp.employeeCode,
        type: 'PARTNER',
      });
      const otherRes = await request(app)
        .get('/api/v1/partner/assignments')
        .set('Authorization', `Bearer ${otherToken}`);
      expect(otherRes.status).toBe(200);
      expect(otherRes.body.data).toEqual([]);

      // Safeguard: unassigned partner cannot open, price, or submit check for this booking
      const unassignedGet = await request(app)
        .get(`/api/v1/partner/requests/${requestNumber}`)
        .set('Authorization', `Bearer ${otherToken}`);
      expect(unassignedGet.status).toBe(403);
      expect(unassignedGet.body.message).toMatch(/not assigned for you/i);

      const unassignedPrice = await request(app)
        .post(`/api/v1/partner/requests/${requestNumber}/price`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ condition: customerAnswers });
      expect(unassignedPrice.status).toBe(403);
      expect(unassignedPrice.body.message).toMatch(/not assigned for you/i);

      const unassignedCheck = await request(app)
        .post(`/api/v1/partner/requests/${requestNumber}/checks`)
        .set('Authorization', `Bearer ${otherToken}`)
        .send({ condition: customerAnswers, outcome: 'AGREED' });
      expect(unassignedCheck.status).toBe(403);
      expect(unassignedCheck.body.message).toMatch(/not assigned for you/i);
    });

    test('typing or scanning the booking number shows the customer, the device, their answers and the quote', async () => {
      // The QR holds a link; a typed number may have spaces
      for (const ref of [requestNumber, requestNumber.toLowerCase().replace(/-/g, ' '), `https://genietn.in/partner?r=${requestNumber}`]) {
        const res = await asPartner(request(app).get(`/api/v1/partner/requests/${encodeURIComponent(ref)}`));
        expect(res.status).toBe(200);
        expect(res.body.data.requestNumber).toBe(requestNumber);
      }
      const res = await asPartner(request(app).get(`/api/v1/partner/requests/${requestNumber}`));
      const d = res.body.data;
      expect(d.customer).toMatchObject({ fullName: 'Selva Ganesh', phone: '9845012345' });
      expect(d.device).toMatchObject({ modelName: 'iPhone 15 Pro', storage: '256GB', variantId: variant256 });
      expect(d.variants.map((v: any) => v.capacity)).toEqual(['128GB', '256GB']);
      expect(d.customerCondition.touchGlassCondition).toBe('MINOR_SCRATCHES');
      expect(d.quotedAmount).toBeGreaterThan(0);
      // Nothing checked yet: the customer's own answers give exactly the quote
      expect(d.pricing.finalAmount).toBe(d.quotedAmount);
      expect(d.pricing.changes).toEqual([]);
      // Admin's best and worst prices for this device
      expect(d.pricing.bestAmount).toBeGreaterThanOrEqual(d.quotedAmount);
      expect(d.pricing.worstAmount).toBeLessThan(d.quotedAmount);
      expect(d.pricing.worstAmount).toBeGreaterThan(0);
    });

    test('an unknown number says so', async () => {
      const res = await asPartner(request(app).get('/api/v1/partner/requests/GENIE-2026-9999'));
      expect(res.status).toBe(404);
    });

    test('same answers at the door: the customer gets exactly the quoted price', async () => {
      const res = await asPartner(request(app).post(`/api/v1/partner/requests/${requestNumber}/price`)).send({ condition: customerAnswers });
      expect(res.status).toBe(200);
      expect(res.body.data.difference).toBe(0);
      expect(res.body.data.finalAmount).toBe(res.body.data.quotedAmount);
    });

    test('a cracked glass found at the door takes off what the admin set for it, and says why', async () => {
      const res = await asPartner(request(app).post(`/api/v1/partner/requests/${requestNumber}/price`)).send({
        condition: { ...customerAnswers, touchGlassCondition: 'CRACKED_GLASS' },
      });
      const p = res.body.data;
      expect(p.finalAmount).toBeLessThan(p.quotedAmount);
      expect(p.difference).toBe(p.finalAmount - p.quotedAmount);
      expect(p.finalAmount).toBeGreaterThanOrEqual(p.worstAmount);
      const total = p.changes.reduce((s: number, c: any) => s + c.difference, 0);
      expect(total).toBe(p.difference);
      expect(p.changes.some((c: any) => c.difference < 0 && /crack/i.test(c.component))).toBe(true);
      expect(p.changes.some((c: any) => c.difference > 0 && /scratch/i.test(c.component))).toBe(true);
    });

    test('a phone that does not switch on drops to the worst price, never below', async () => {
      const res = await asPartner(request(app).post(`/api/v1/partner/requests/${requestNumber}/price`)).send({
        condition: { basicQuestions: { isPhoneWorking: false } },
      });
      expect(res.body.data.finalAmount).toBe(res.body.data.worstAmount);
    });

    test('a smaller storage than booked is priced as that storage', async () => {
      const res = await asPartner(request(app).post(`/api/v1/partner/requests/${requestNumber}/price`)).send({
        variantId: variant128,
        condition: customerAnswers,
      });
      const p = res.body.data;
      expect(p.checkedStorage).toBe('128GB');
      expect(p.finalAmount).toBeLessThan(p.quotedAmount);
      expect(p.changes[0].component).toBe('Storage: 256GB → 128GB');
      expect(p.changes[0].difference).toBeLessThan(0);
    });

    test('unknown answers are ignored (they cannot change the price)', async () => {
      const res = await asPartner(request(app).post(`/api/v1/partner/requests/${requestNumber}/price`)).send({
        condition: { ...customerAnswers, customDeductions: { anything: 99999 }, basePrice: 1, touchGlassCondition: 'MADE_UP' },
      });
      // Unknown glass answer = no scratch, so the price goes up from the customer's "minor scratches", never down
      expect(res.body.data.difference).toBeGreaterThanOrEqual(0);
    });

    test('valid warranty without a bill drops stale deviceAge so phone age is not stacked', async () => {
      const withoutAge = await asPartner(request(app).post(`/api/v1/partner/requests/${requestNumber}/price`)).send({
        condition: {
          ...customerAnswers,
          basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: true },
          hasValidBill: false,
        },
      });
      const withStaleAge = await asPartner(request(app).post(`/api/v1/partner/requests/${requestNumber}/price`)).send({
        condition: {
          ...customerAnswers,
          basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: true },
          hasValidBill: false,
          deviceAge: '6_TO_11_MONTHS',
        },
      });
      expect(withStaleAge.status).toBe(200);
      expect(withStaleAge.body.data.checkedCondition.deviceAge).toBeUndefined();
      expect(withStaleAge.body.data.finalAmount).toBe(withoutAge.body.data.finalAmount);
    });

    test('"cannot buy" needs a reason; a bad IMEI is refused', async () => {
      const noReason = await asPartner(request(app).post(`/api/v1/partner/requests/${requestNumber}/checks`)).send({
        condition: customerAnswers,
        outcome: 'NOT_BUYABLE',
      });
      expect(noReason.status).toBe(400);
      const badImei = await asPartner(request(app).post(`/api/v1/partner/requests/${requestNumber}/checks`)).send({
        condition: customerAnswers,
        outcome: 'AGREED',
        imei: '12345',
      });
      expect(badImei.status).toBe(400);
    });

    test('saving a lower price: moves booking to RECEIVED_BY_PARTNER on AGREED while keeping the original quote intact', async () => {
      const before = await BuybackRequestModel.findById(requestId).lean();
      const upload = await asPartner(request(app).post('/api/v1/requests/upload'))
        .attach('image', Buffer.from('synthetic test image'), 'check.png');
      expect(upload.status).toBe(201);
      const photo = upload.body.data.imageUrl;
      expect((await request(app).get(photo)).status).toBe(401);
      expect((await asPartner(request(app).get(photo))).status).toBe(200);
      expect((await request(app).get(photo).set('Authorization', `Bearer ${customerToken}`)).status).toBe(404);
      expect((await request(app).get(photo).set('Authorization', `Bearer ${adminToken}`)).status).toBe(200);
      const res = await asPartner(request(app).post(`/api/v1/partner/requests/${requestNumber}/checks`)).send({
        condition: { ...customerAnswers, touchGlassCondition: 'CRACKED_GLASS' },
        outcome: 'AGREED',
        imei: '35 209 876 543 210 9',
        photoUrls: [photo],
        notes: 'Crack on the top left corner',
      });
      expect(res.status).toBe(201);
      const check = res.body.data;
      expect(check.partnerName).toBe('Karthik R');
      expect(check.partnerCode).toBe('GP-101');
      expect(check.difference).toBeLessThan(0);
      expect(check.imei).toBe('352098765432109');
      expect(check.photoUrls).toEqual([photo]);

      const after = await BuybackRequestModel.findById(requestId).lean();
      expect(after!.status).toBe(RequestStatus.RECEIVED_BY_PARTNER);
      expect(after!.indicativeEstimate.estimatedAmount).toBe(before!.indicativeEstimate.estimatedAmount);
      expect(after!.timeline.length).toBe(before!.timeline.length + 1);
      expect(after!.doorstepCheck).toMatchObject({ partnerName: 'Karthik R', outcome: 'AGREED', difference: check.difference });
    });

    test('the partner sees their own checks', async () => {
      const res = await asPartner(request(app).get('/api/v1/partner/checks'));
      expect(res.status).toBe(200);
      expect(res.body.data[0].requestNumber).toBe(requestNumber);
    });
  });

  describe('Admin', () => {
    test('sees every price reduced at the door, with the total', async () => {
      // Confirming doorstep check notifies both team and customer (with all verification details + PDF),
      // and Admin marking Collected sends the final collection invoice as well.
      const teamSpy = jest.spyOn(NotificationService, 'emailAdmins').mockResolvedValue(true);
      const sellerSpy = jest.spyOn(NotificationService, 'emailCustomer').mockResolvedValue(true);
      await asPartner(request(app).post(`/api/v1/partner/requests/${requestNumber}/checks`)).send({ condition: customerAnswers, outcome: 'AGREED' });
      expect(teamSpy).toHaveBeenCalledTimes(1);
      expect(teamSpy.mock.calls[0][0].subject).toContain('Deal closed by partner');
      expect(sellerSpy).toHaveBeenCalledWith(
        'selva@genie.test',
        expect.objectContaining({
          subject: expect.stringContaining('Doorstep verification confirmed'),
          attachments: expect.arrayContaining([expect.objectContaining({ filename: expect.stringContaining('GENIE-INV-') })]),
        })
      );

      // Admin verifies and clicks Mark as Collected -> transitions to COLLECTED and emails customer invoice
      const collectedRes = await asAdmin(request(app).put(`/api/v1/requests/admin/${requestId}/collection-status`)).send({ status: 'COLLECTED' });
      expect(collectedRes.status).toBe(200);
      expect(collectedRes.body.data.status).toBe(RequestStatus.COLLECTED);
      expect(collectedRes.body.invoiceSentTo).toBe('selva@genie.test');
      expect(collectedRes.body.invoiceNumber).toContain('GENIE-INV-');
      expect(sellerSpy).toHaveBeenCalledWith('selva@genie.test', expect.objectContaining({ subject: expect.stringContaining('Your Genie invoice') }));
      teamSpy.mockRestore();
      sellerSpy.mockRestore();

      const reduced = await asAdmin(request(app).get('/api/v1/partner/admin/checks?change=reduced'));
      expect(reduced.status).toBe(200);
      expect(reduced.body.data).toHaveLength(1);
      expect(reduced.body.data[0]).toMatchObject({ requestNumber, partnerName: 'Karthik R' });
      expect(reduced.body.meta.reducedCount).toBe(1);
      expect(reduced.body.meta.reducedAmount).toBe(-reduced.body.data[0].difference);

      const all = await asAdmin(request(app).get('/api/v1/partner/admin/checks'));
      expect(all.body.meta.total).toBe(2);
    });

    test('sees all checks of one request, newest first, with what changed', async () => {
      const res = await asAdmin(request(app).get(`/api/v1/partner/admin/requests/${requestId}/checks`));
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data[0].difference).toBe(0);
      expect(res.body.data[1].changes.length).toBeGreaterThan(0);
      expect(res.body.data[1].checkedCondition.touchGlassCondition).toBe('CRACKED_GLASS');
    });

    test('a closed booking can be opened but not checked again', async () => {
      await BuybackRequestModel.updateOne({ _id: requestId }, { $set: { status: RequestStatus.PAYMENT_COMPLETED } });
      const view = await asPartner(request(app).get(`/api/v1/partner/requests/${requestNumber}`));
      expect(view.body.data.closed).toBe(true);
      const res = await asPartner(request(app).post(`/api/v1/partner/requests/${requestNumber}/checks`)).send({ condition: customerAnswers, outcome: 'AGREED' });
      expect(res.status).toBe(409);
      expect(await DoorstepCheckModel.countDocuments({ requestId })).toBe(2);
    });

    test('assigning a collection emails the employee with booking details and partner check codes', async () => {
      const created = await request(app)
        .post('/api/v1/requests')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          device: { brand: 'Apple', modelName: 'iPhone 15 Pro', modelId, variant: '256GB', variantId: variant256 },
          modelId,
          variantId: variant256,
          conditions: customerAnswers,
          pickupAddress: {
            fullName: 'Selva Ganesh',
            phone: '9845012345',
            addressLine1: 'No. 42, North Mada Street',
            city: 'Chennai',
            state: 'Tamil Nadu',
            pincode: '600040',
          },
        });
      expect(created.status).toBe(201);
      const newReqId = created.body.data._id;
      const newReqNum = created.body.data.requestNumber;

      const partnerSpy = jest.spyOn(NotificationService, 'emailPartner').mockResolvedValue(true);
      const assignRes = await asAdmin(request(app).post(`/api/v1/requests/admin/${newReqId}/assign-collection`)).send({
        collectorStaffId: employeeId,
        collectorStaffName: 'Karthik R',
        scheduledDate: '2026-11-27',
        timeSlot: 'Morning (10 AM - 1 PM)',
        notes: 'Check Face ID',
      });
      expect(assignRes.status).toBe(200);
      expect(partnerSpy).toHaveBeenCalledTimes(1);
      const [toEmail, payload] = partnerSpy.mock.calls[0];
      expect(toEmail).toBe('karthik@genie.test');
      expect(payload.subject).toContain(newReqNum);
      expect(payload.fields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ label: 'Partner check code', value: newReqNum }),
          expect.objectContaining({ label: 'Partner ID', value: 'GP-101' }),
          expect.objectContaining({ label: 'Customer name', value: 'Selva Ganesh' }),
          expect.objectContaining({ label: 'Admin notes', value: 'Check Face ID' }),
        ])
      );
      expect(payload.link?.url).toContain(`/partner?r=${encodeURIComponent(newReqNum)}`);
      partnerSpy.mockRestore();
    });

    test('creating an employee emails the 6-digit PIN, lets admin view it anytime, and reset emails the new PIN', async () => {
      const partnerSpy = jest.spyOn(NotificationService, 'emailPartner').mockResolvedValue(true);
      const createRes = await asAdmin(request(app).post('/api/v1/employees')).send({
        fullName: 'Meena Devi',
        phone: '9884012345',
        email: 'meena@genietn.in',
        district: 'Madurai',
      });
      expect(createRes.status).toBe(201);
      const createdEmp = createRes.body.data;
      expect(createdEmp.employeeCode).toMatch(/^GENIE-TN-\d+$/);
      expect(createdEmp.partnerAccessEnabled).toBe(true);
      expect(createdEmp.partnerPin).toMatch(/^\d{6}$/);
      expect(createdEmp.partnerPinHash).toBeUndefined();
      expect(createdEmp.partnerPinEncrypted).toBeUndefined();
      expect(partnerSpy).toHaveBeenCalledTimes(1);
      expect(partnerSpy.mock.calls[0][0]).toBe('meena@genietn.in');
      expect(partnerSpy.mock.calls[0][1].fields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ label: '6-digit PIN', value: createdEmp.partnerPin }),
          expect.objectContaining({ label: 'Partner ID', value: createdEmp.employeeCode }),
        ])
      );

      // Admin can view the current passcode anytime in /employees without hashes/ciphertext leaking
      const listRes = await asAdmin(request(app).get('/api/v1/employees?q=Meena'));
      expect(listRes.status).toBe(200);
      expect(listRes.body.data[0].partnerPin).toBe(createdEmp.partnerPin);
      expect(JSON.stringify(listRes.body)).not.toContain('partnerPinEncrypted');

      // Employee can log in with the auto-generated PIN
      const loginOk = await request(app).post('/api/v1/partner/login').send({
        phone: '9884012345',
        pin: createdEmp.partnerPin,
      });
      expect(loginOk.status).toBe(200);

      // Admin resets the passcode: emails new PIN and updates viewable PIN
      const resetRes = await asAdmin(
        request(app).put(`/api/v1/partner/admin/employees/${createdEmp._id}/access`)
      ).send({ enabled: true, pin: '739205' });
      expect(resetRes.status).toBe(200);
      expect(resetRes.body.data.partnerPin).toBe('739205');
      expect(partnerSpy).toHaveBeenCalledTimes(2);
      expect(partnerSpy.mock.calls[1][1].subject).toContain('reset');
      expect(partnerSpy.mock.calls[1][1].fields).toEqual(
        expect.arrayContaining([expect.objectContaining({ label: '6-digit PIN', value: '739205' })])
      );

      const listAfterReset = await asAdmin(request(app).get('/api/v1/employees?q=Meena'));
      expect(listAfterReset.body.data[0].partnerPin).toBe('739205');

      // Resetting the PIN immediately invalidates previous partner session tokens
      const staleCheck = await request(app)
        .get('/api/v1/partner/me')
        .set('Authorization', `Bearer ${loginOk.body.data.token}`);
      expect(staleCheck.status).toBe(401);

      const newLogin = await request(app).post('/api/v1/partner/login').send({
        phone: '9884012345',
        pin: '739205',
      });
      expect(newLogin.status).toBe(200);
      const freshCheck = await request(app)
        .get('/api/v1/partner/me')
        .set('Authorization', `Bearer ${newLogin.body.data.token}`);
      expect(freshCheck.status).toBe(200);
      partnerSpy.mockRestore();
    });

    test('partner DECLINED/NOT_BUYABLE updates request status to rejected/cancelled and admin can edit status or record doorstep payout', async () => {
      const mkBooking = async () => {
        const b = await request(app)
          .post('/api/v1/requests')
          .set('Authorization', `Bearer ${customerToken}`)
          .send({
            device: { brand: 'Apple', modelName: 'iPhone 15 Pro', modelId, variant: '256GB', variantId: variant256 },
            modelId,
            variantId: variant256,
            conditions: customerAnswers,
            pickupAddress: {
              fullName: 'Selva Ganesh',
              phone: '9845012345',
              addressLine1: 'No. 42, North Mada Street',
              city: 'Chennai',
              state: 'Tamil Nadu',
              pincode: '600040',
            },
          });
        await asAdmin(request(app).post(`/api/v1/requests/admin/${b.body.data._id}/assign-collection`)).send({
          collectorStaffId: employeeId,
          collectorStaffName: 'Karthik R',
          scheduledDate: '2026-12-10',
          timeSlot: 'Morning (10:00 AM - 01:00 PM)',
        });
        return b;
      };

      const bDeclined = await mkBooking();
      const decRes = await asPartner(
        request(app).post(`/api/v1/partner/requests/${bDeclined.body.data.requestNumber}/checks`)
      ).send({ condition: customerAnswers, outcome: 'DECLINED' });
      expect(decRes.status).toBe(201);
      const afterDec = await BuybackRequestModel.findById(bDeclined.body.data._id).lean();
      expect(afterDec!.status).toBe(RequestStatus.OFFER_REJECTED);

      // Admin can change status to COLLECTED / ASSIGNED / UNDER_INSPECTION
      const editRes = await asAdmin(
        request(app).put(`/api/v1/requests/admin/${bDeclined.body.data._id}/collection-status`)
      ).send({ status: RequestStatus.COLLECTED, notes: 'Customer agreed after follow-up call' });
      expect(editRes.status).toBe(200);
      expect(editRes.body.data.status).toBe(RequestStatus.COLLECTED);

      const bNotBuyable = await mkBooking();
      const nbRes = await asPartner(
        request(app).post(`/api/v1/partner/requests/${bNotBuyable.body.data.requestNumber}/checks`)
      ).send({ condition: customerAnswers, outcome: 'NOT_BUYABLE', notBuyableReason: 'Phone locked' });
      expect(nbRes.status).toBe(201);
      const afterNb = await BuybackRequestModel.findById(bNotBuyable.body.data._id).lean();
      expect(afterNb!.status).toBe(RequestStatus.CANCELLED);

      // Admin marks partner-closed deal RECEIVED_BY_PARTNER -> COLLECTED and emails customer invoice PDF
      const bAgreed = await mkBooking();
      await asPartner(request(app).post(`/api/v1/partner/requests/${bAgreed.body.data.requestNumber}/checks`)).send({
        condition: customerAnswers,
        outcome: 'AGREED',
      });
      const custSpy = jest.spyOn(NotificationService, 'emailCustomer').mockResolvedValue(true);
      const markColRes = await asAdmin(
        request(app).put(`/api/v1/requests/admin/${bAgreed.body.data._id}/collection-status`)
      ).send({ status: RequestStatus.COLLECTED });
      expect(markColRes.status).toBe(200);
      expect(custSpy).toHaveBeenCalledTimes(1);
      const [custTo, custMail] = custSpy.mock.calls[0];
      expect(custTo).toBe('selva@genie.test');
      expect(custMail.intro).toContain('Thank you for selling');
      expect(custMail.attachments).toHaveLength(1);
      expect(custMail.attachments![0].filename).toMatch(/^GENIE-INV-.*\.pdf$/);
      expect(custMail.attachments![0].contentType).toBe('application/pdf');
      expect(custMail.attachments![0].content.subarray(0, 5).toString('utf8')).toBe('%PDF-');
      custSpy.mockRestore();
      const payRes = await asAdmin(request(app).post(`/api/v1/requests/admin/${bAgreed.body.data._id}/payments`)).send({
        amount: bAgreed.body.data.indicativeEstimate.estimatedAmount,
        paymentMethod: 'UPI',
        paymentReference: 'UPI/TEST/1001',
      });
      expect(payRes.status).toBe(201);
      const afterPay = await BuybackRequestModel.findById(bAgreed.body.data._id).lean();
      expect(afterPay!.status).toBe(RequestStatus.PAYMENT_COMPLETED);
    });

    test('guest sell booking without login requires all contact + address fields, emails code, shares partner confirmation details, and supports tracking', async () => {
      const custSpy = jest.spyOn(NotificationService, 'emailCustomer').mockResolvedValue(true);

      // Missing email / alternate phone / area rejected cleanly for guest submissions
      const missingEmail = await request(app).post('/api/v1/requests').send({
        device: { brand: 'Apple', modelName: 'iPhone 15 Pro', modelId, variant: '256GB', variantId: variant256 },
        modelId,
        variantId: variant256,
        conditions: customerAnswers,
        pickupAddress: {
          fullName: 'Guest Seller',
          phone: '9845012345',
          alternatePhone: '9962011122',
          addressLine1: 'No. 42, North Mada Street',
          addressLine2: 'Anna Nagar',
          city: 'Chennai',
          state: 'Tamil Nadu',
          pincode: '600040',
        },
        scheduledPickupDate: '2026-12-10',
        preferredTimeWindow: 'Morning (10:00 AM - 01:00 PM)',
      });
      expect(missingEmail.status).toBe(400);

      const missingAltOrArea = await request(app).post('/api/v1/requests').send({
        device: { brand: 'Apple', modelName: 'iPhone 15 Pro', modelId, variant: '256GB', variantId: variant256 },
        modelId,
        variantId: variant256,
        conditions: customerAnswers,
        pickupAddress: {
          fullName: 'Guest Seller',
          phone: '9845012345',
          email: 'guest.seller@genie.test',
          addressLine1: 'No. 42, North Mada Street',
          city: 'Chennai',
          state: 'Tamil Nadu',
          pincode: '600040',
        },
        scheduledPickupDate: '2026-12-10',
        preferredTimeWindow: 'Morning (10:00 AM - 01:00 PM)',
      });
      expect(missingAltOrArea.status).toBe(400);

      // Valid guest booking succeeds without login and emails booking code to contact email
      const created = await request(app).post('/api/v1/requests').send({
        device: { brand: 'Apple', modelName: 'iPhone 15 Pro', modelId, variant: '256GB', variantId: variant256 },
        modelId,
        variantId: variant256,
        conditions: customerAnswers,
        pickupAddress: {
          fullName: 'Guest Seller',
          phone: '9845012345',
          alternatePhone: '9962011122',
          email: 'guest.seller@genie.test',
          addressLine1: 'No. 42, North Mada Street',
          addressLine2: 'Anna Nagar',
          city: 'Chennai',
          state: 'Tamil Nadu',
          pincode: '600040',
        },
        scheduledPickupDate: '2026-12-10',
        preferredTimeWindow: 'Morning (10:00 AM - 01:00 PM)',
      });
      expect(created.status).toBe(201);
      const guestReqNum = created.body.data.requestNumber;
      expect(created.body.data.userId).toBeUndefined();
      expect(created.body.confirmationEmail).toBe('guest.seller@genie.test');
      expect(custSpy).toHaveBeenCalledWith(
        'guest.seller@genie.test',
        expect.objectContaining({ subject: expect.stringContaining(guestReqNum) })
      );
      custSpy.mockClear();

      // Safeguard: partner cannot check guest booking until Admin assigns it to them
      const blockedBeforeAssign = await asPartner(request(app).post(`/api/v1/partner/requests/${guestReqNum}/checks`)).send({
        condition: { ...customerAnswers, touchGlassCondition: 'CRACKED_GLASS' },
        outcome: 'AGREED',
      });
      expect(blockedBeforeAssign.status).toBe(403);
      expect(blockedBeforeAssign.body.message).toMatch(/not assigned for you/i);

      // Admin allocates the guest booking to Karthik R
      const assignGuestRes = await asAdmin(
        request(app).post(`/api/v1/requests/admin/${created.body.data._id}/assign-collection`)
      ).send({
        collectorStaffId: employeeId,
        collectorStaffName: 'Karthik R',
        scheduledDate: '2026-12-10',
        timeSlot: 'Morning (10:00 AM - 01:00 PM)',
      });
      expect(assignGuestRes.status).toBe(200);

      // Delivery partner confirms doorstep check -> all details emailed to guest contact email
      const checkRes = await asPartner(request(app).post(`/api/v1/partner/requests/${guestReqNum}/checks`)).send({
        condition: { ...customerAnswers, touchGlassCondition: 'CRACKED_GLASS' },
        outcome: 'AGREED',
        imei: '352098765432109',
        notes: 'Guest device verified at doorstep',
      });
      expect(checkRes.status).toBe(201);
      expect(custSpy).toHaveBeenCalledWith(
        'guest.seller@genie.test',
        expect.objectContaining({
          subject: expect.stringContaining(`Doorstep verification confirmed ${guestReqNum}`),
          attachments: expect.arrayContaining([expect.objectContaining({ filename: expect.stringContaining('GENIE-INV-') })]),
        })
      );
      const guestDoorstepFields = custSpy.mock.calls[0][1].fields;
      expect(guestDoorstepFields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ label: 'Request number', value: guestReqNum }),
          expect.objectContaining({ label: 'Pickup partner', value: expect.stringContaining('Karthik R') }),
          expect.objectContaining({ label: 'IMEI / serial', value: '352098765432109' }),
          expect.objectContaining({ label: 'Quoted price' }),
          expect.objectContaining({ label: 'Price adjustment' }),
          expect.objectContaining({ label: 'Partner changes' }),
          expect.objectContaining({ label: 'Finalized amount' }),
        ])
      );
      expect(guestDoorstepFields.some((f: any) => f.label === 'Checked price breakdown' || f.label === 'Checked condition')).toBe(false);
      custSpy.mockRestore();

      // Guest can track booking status via public booking number without exposing PII
      const trackRes = await request(app).get(`/api/v1/requests/track/${guestReqNum}`);
      expect(trackRes.status).toBe(200);
      expect(trackRes.body.data.requestNumber).toBe(guestReqNum);
      expect(trackRes.body.data.customer).toBeUndefined();
      expect(trackRes.body.data.customerDetails).toBeUndefined();
      expect(Object.keys(trackRes.body.data).sort()).toEqual([
        'createdAt', 'device', 'preferredTimeWindow', 'publicTracking', 'requestNumber',
        'scheduledPickupDate', 'status', 'timeline',
      ].filter(key => !['scheduledPickupDate', 'preferredTimeWindow'].includes(key) || key in trackRes.body.data).sort());
      for (const entry of trackRes.body.data.timeline) expect(Object.keys(entry).sort()).toEqual(['status', 'timestamp']);
    });

    test('switching access off signs the partner out at once', async () => {
      await asAdmin(request(app).put(`/api/v1/partner/admin/employees/${employeeId}/access`)).send({ enabled: false });
      const res = await asPartner(request(app).get('/api/v1/partner/me'));
      expect(res.status).toBe(401);
      const login = await request(app).post('/api/v1/partner/login').send({ phone: '9876543210', pin: '482913' });
      expect(login.status).toBe(401);
    });

    test('GET /api/v1/employees/:id/collections separates recently assigned vs already done pickups newest-first', async () => {
      const colRes = await asAdmin(request(app).get(`/api/v1/employees/${employeeId}/collections`));
      expect(colRes.status).toBe(200);
      expect(colRes.body.success).toBe(true);
      expect(Array.isArray(colRes.body.data.recentlyAssigned)).toBe(true);
      expect(Array.isArray(colRes.body.data.alreadyDone)).toBe(true);
      expect(colRes.body.data.alreadyDone.length).toBeGreaterThanOrEqual(1);
      expect(colRes.body.data.counts).toEqual({
        recentlyAssigned: colRes.body.data.recentlyAssigned.length,
        alreadyDone: colRes.body.data.alreadyDone.length,
      });

      const notFound = await asAdmin(request(app).get('/api/v1/employees/not-an-id/collections'));
      expect(notFound.status).toBe(404);
    });
  });

  describe('Vendor & Franchise Registration', () => {
    test('public registration validates fields, stores entry, and Admin can list/add/update/delete vendors', async () => {
      const invalidRes = await request(app).post('/api/v1/vendors/register').send({
        name: 'Sri Murugan Mobiles',
        phone: '123',
        address: '12 Bazaar St',
        city: 'Coimbatore',
        district: 'Coimbatore',
        state: 'Tamil Nadu',
      });
      expect(invalidRes.status).toBe(400);

      const pubRes = await request(app).post('/api/v1/vendors/register').send({
        name: 'Sri Murugan Mobiles',
        phone: '+91 98422 55443',
        address: '12 Cross Cut Road, Gandhipuram',
        city: 'Coimbatore',
        district: 'Coimbatore',
        state: 'Tamil Nadu',
      });
      expect(pubRes.status).toBe(201);
      expect(pubRes.body.data.phone).toBe('9842255443');
      expect(pubRes.body.data.source).toBe('WEBSITE');
      expect(pubRes.body.data.status).toBe('NEW');

      const unauthAdmin = await request(app).get('/api/v1/vendors/admin');
      expect(unauthAdmin.status).toBe(401);

      const listRes = await asAdmin(request(app).get('/api/v1/vendors/admin?search=Gandhipuram'));
      expect(listRes.status).toBe(200);
      expect(listRes.body.data.length).toBe(1);
      expect(listRes.body.summary.newCount).toBeGreaterThanOrEqual(1);

      const adminAdd = await asAdmin(request(app).post('/api/v1/vendors/admin')).send({
        name: 'Kovai Franchise Hub',
        phone: '9843011223',
        address: '88 DB Road, RS Puram',
        city: 'Coimbatore',
        district: 'Coimbatore',
        state: 'Tamil Nadu',
        status: 'APPROVED',
      });
      expect(adminAdd.status).toBe(201);
      expect(adminAdd.body.data.source).toBe('ADMIN');
      expect(adminAdd.body.data.status).toBe('APPROVED');

      const updRes = await asAdmin(
        request(app).patch(`/api/v1/vendors/admin/${pubRes.body.data._id}`)
      ).send({ status: 'CONTACTED', notes: 'Called owner' });
      expect(updRes.status).toBe(200);
      expect(updRes.body.data.status).toBe('CONTACTED');

      const delRes = await asAdmin(request(app).delete(`/api/v1/vendors/admin/${adminAdd.body.data._id}`));
      expect(delRes.status).toBe(200);
    });
  });
});
