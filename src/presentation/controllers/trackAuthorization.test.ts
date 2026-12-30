import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import app from '../../app.js';
import { BuybackRequestModel } from '../../infrastructure/database/models/BuybackRequest.js';
import { UserModel } from '../../infrastructure/database/models/User.js';
import { CustomerSessionService } from '../../infrastructure/security/CustomerSessionService.js';
import { RequestStatus, UserStatus } from '../../shared/types.js';

describe('Order Tracking Ownership & Authorization', () => {
  let mongoServer: MongoMemoryServer;

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
  }, 60000);

  afterAll(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([UserModel.deleteMany({}), BuybackRequestModel.deleteMany({})]);
  });

  const makeBooking = (opts: { requestNumber: string; userId?: mongoose.Types.ObjectId; email?: string; phone?: string }) =>
    BuybackRequestModel.create({
      requestNumber: opts.requestNumber,
      ...(opts.userId ? { userId: opts.userId } : {}),
      customerDetails: {
        fullName: 'Test Customer',
        phone: opts.phone || '9876543210',
        ...(opts.email ? { email: opts.email } : {}),
      },
      deviceDetails: {
        brandId: new mongoose.Types.ObjectId(),
        brandName: 'Apple',
        modelId: new mongoose.Types.ObjectId(),
        modelName: 'iPhone 14',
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
        basePrice: 35000,
        storageAdjustment: 0,
        totalDeductions: 0,
        totalBonuses: 0,
        estimatedAmount: 35000,
        pricingRuleVersion: 1,
        breakdown: [],
      },
      photoUrls: [],
      pickupAddress: { street: '12 Sample St', city: 'Chennai', state: 'TN', pincode: '600040' },
      status: RequestStatus.SUBMITTED,
      timeline: [{ status: RequestStatus.SUBMITTED, timestamp: new Date() }],
    });

  it('allows customer to track own order (1056) and blocks tracking another customer order (1557)', async () => {
    const userA = await UserModel.create({
      email: 'customera@example.com',
      fullName: 'Customer A',
      isVerified: true,
      status: UserStatus.ACTIVE,
    });
    const userB = await UserModel.create({
      email: 'customerb@example.com',
      fullName: 'Customer B',
      isVerified: true,
      status: UserStatus.ACTIVE,
    });

    await makeBooking({ requestNumber: 'GENIE-2026-1056', userId: userA._id, email: 'customera@example.com' });
    await makeBooking({ requestNumber: 'GENIE-2026-1557', userId: userB._id, email: 'customerb@example.com' });
    await makeBooking({ requestNumber: 'GENIE-2026-1888', email: 'otherguest@example.com', phone: '9123456789' });

    const { accessToken: tokenA } = await CustomerSessionService.issue(userA, 'jest', 'EMAIL_OTP');

    // Own order -> 200
    const ownRes = await request(app)
      .get('/api/v1/requests/track/GENIE-2026-1056')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(ownRes.status).toBe(200);
    expect(ownRes.body.data.requestNumber).toBe('GENIE-2026-1056');

    // Other customer's order -> 404
    const otherRes = await request(app)
      .get('/api/v1/requests/track/GENIE-2026-1557')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(otherRes.status).toBe(404);

    // Other guest's order while logged in as A -> 404
    const otherGuestRes = await request(app)
      .get('/api/v1/requests/track/GENIE-2026-1888')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(otherGuestRes.status).toBe(404);

    // Unauthenticated user cannot track registered customer order 1557 -> 401
    const unauthUserOrder = await request(app).get('/api/v1/requests/track/GENIE-2026-1557');
    expect(unauthUserOrder.status).toBe(401);

    // Unauthenticated guest can still track guest booking 1888 -> 200
    const unauthGuestOrder = await request(app).get('/api/v1/requests/track/GENIE-2026-1888');
    expect(unauthGuestOrder.status).toBe(200);
  });
});
