import { describe, it, expect, beforeAll, afterAll, beforeEach, jest } from '@jest/globals';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import app from '../../app.js';
import { config } from '../../config/index.js';
import { BuybackRequestModel } from '../database/models/BuybackRequest.js';
import { EmailOtpLimitModel } from '../database/models/EmailOtpLimit.js';
import { UserModel } from '../database/models/User.js';
import { NotificationService } from '../notifications/NotificationService.js';
import { RequestStatus, UserStatus } from '../../shared/types.js';

describe('Google Play Reviewer Auth & Isolation', () => {
  let mongoServer: MongoMemoryServer;
  const origEmail = config.playReviewer.email;
  const origCode = config.playReviewer.code;
  const testReviewerEmail = 'reviewer@genietn.in';
  const testReviewerCode = '739104';

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    config.playReviewer.email = testReviewerEmail;
    config.playReviewer.code = testReviewerCode;
  }, 60000);

  afterAll(async () => {
    config.playReviewer.email = origEmail;
    config.playReviewer.code = origCode;
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      UserModel.deleteMany({}),
      BuybackRequestModel.deleteMany({}),
      EmailOtpLimitModel.deleteMany({}),
    ]);
  });

  it('signs in reviewer via existing OTP UI flow without sending email or leaking code, and isolates demo bookings', async () => {
    const sendSpy = jest.spyOn(NotificationService, 'sendOtp');

    const realCustomer = await UserModel.create({
      email: 'realcustomer@example.com',
      fullName: 'Real Customer',
      isVerified: true,
      status: UserStatus.ACTIVE,
    });
    await BuybackRequestModel.create({
      requestNumber: 'GENIE-REAL-1',
      userId: realCustomer._id,
      customerDetails: { fullName: 'Real Customer', phone: '9876543210', email: 'realcustomer@example.com' },
      deviceDetails: {
        brandId: new mongoose.Types.ObjectId(),
        brandName: 'Apple',
        modelId: new mongoose.Types.ObjectId(),
        modelName: 'iPhone 15',
        storageCapacity: '128 GB',
      },
      declaredCondition: {
        displayCondition: 'Flawless',
        bodyCondition: 'Flawless',
        batteryHealth: 'Excellent',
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
      },
      indicativeEstimate: {
        basePrice: 50000,
        storageAdjustment: 0,
        totalDeductions: 0,
        totalBonuses: 0,
        estimatedAmount: 50000,
        pricingRuleVersion: 1,
        breakdown: [],
      },
      photoUrls: [],
      pickupAddress: { street: 'Real St', city: 'Chennai', state: 'TN', pincode: '600001' },
      status: RequestStatus.SUBMITTED,
      timeline: [],
    });

    const reqRes = await request(app)
      .post('/api/v1/auth/customer/request-otp')
      .send({ channel: 'EMAIL', destination: testReviewerEmail });
    expect(reqRes.status).toBe(200);
    expect(reqRes.body.data?.devOtp).toBeUndefined();
    expect(JSON.stringify(reqRes.body)).not.toContain(testReviewerCode);
    expect(sendSpy).not.toHaveBeenCalled();

    const verifyRes = await request(app)
      .post('/api/v1/auth/customer/verify-otp')
      .send({ channel: 'EMAIL', destination: testReviewerEmail, otp: testReviewerCode });
    expect(verifyRes.status).toBe(200);
    const token = verifyRes.body.data.tokens.accessToken;
    expect(token).toBeTruthy();

    // Reviewer sees only sample bookings, never real customer bookings
    const myReqs = await request(app)
      .get('/api/v1/requests/my')
      .set('Authorization', `Bearer ${token}`);
    expect(myReqs.status).toBe(200);
    const numbers = (myReqs.body.data || []).map((r: any) => r.requestNumber);
    expect(numbers.length).toBeGreaterThanOrEqual(2);
    expect(numbers.every((n: string) => n.startsWith('GENIE-DEMO-'))).toBe(true);
    expect(numbers).not.toContain('GENIE-REAL-1');

    // Reviewer cannot access admin routes or admin login
    const adminRes = await request(app)
      .get('/api/v1/requests/admin')
      .set('Authorization', `Bearer ${token}`);
    expect([401, 403]).toContain(adminRes.status);

    const adminLoginRes = await request(app)
      .post('/api/v1/auth/admin/login')
      .send({ email: testReviewerEmail, password: testReviewerCode });
    expect(adminLoginRes.status).toBe(401);

    sendSpy.mockRestore();
  });

  it('enforces strict rate limiting & temporary lockout on incorrect reviewer codes', async () => {
    for (let i = 0; i < 4; i++) {
      const res = await request(app)
        .post('/api/v1/auth/customer/verify-otp')
        .send({ channel: 'EMAIL', destination: testReviewerEmail, otp: '000000' });
      expect(res.status).toBe(400);
    }

    const lockRes = await request(app)
      .post('/api/v1/auth/customer/verify-otp')
      .send({ channel: 'EMAIL', destination: testReviewerEmail, otp: '000000' });
    expect(lockRes.status).toBe(429);

    // Even valid code is blocked while locked out
    const blockedValid = await request(app)
      .post('/api/v1/auth/customer/verify-otp')
      .send({ channel: 'EMAIL', destination: testReviewerEmail, otp: testReviewerCode });
    expect(blockedValid.status).toBe(429);
  });

  it('rejects reviewer code for normal customer emails', async () => {
    const res = await request(app)
      .post('/api/v1/auth/customer/verify-otp')
      .send({ channel: 'EMAIL', destination: 'normaluser@example.com', otp: testReviewerCode });
    expect(res.status).toBe(400);
  });

  it('allows reviewer account deletion and cleanly re-provisions demo account on next sign-in', async () => {
    const login1 = await request(app)
      .post('/api/v1/auth/customer/verify-otp')
      .send({ channel: 'EMAIL', destination: testReviewerEmail, otp: testReviewerCode });
    expect(login1.status).toBe(200);
    const token1 = login1.body.data.tokens.accessToken;

    const delRes = await request(app)
      .delete('/api/v1/auth/customer/account')
      .set('Authorization', `Bearer ${token1}`);
    expect(delRes.status).toBe(200);

    const login2 = await request(app)
      .post('/api/v1/auth/customer/verify-otp')
      .send({ channel: 'EMAIL', destination: testReviewerEmail, otp: testReviewerCode });
    expect(login2.status).toBe(200);
    const token2 = login2.body.data.tokens.accessToken;

    const myReqs = await request(app)
      .get('/api/v1/requests/my')
      .set('Authorization', `Bearer ${token2}`);
    expect(myReqs.status).toBe(200);
    expect((myReqs.body.data || []).length).toBeGreaterThanOrEqual(2);
  });
});
