import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import app from '../../app.js';
import { AdminUserModel } from '../../infrastructure/database/models/AdminUser.js';
import { BuybackRequestModel } from '../../infrastructure/database/models/BuybackRequest.js';
import { PaymentModel } from '../../infrastructure/database/models/Payment.js';
import { InvoiceModel } from '../../infrastructure/database/models/Invoice.js';
import { PriceSyncModel } from '../../infrastructure/database/models/PriceSync.js';
import { TokenService } from '../../infrastructure/security/tokenService.js';
import { AdminRole } from '../../shared/types.js';
import { analyticsPeriods } from '../../application/dashboardAnalytics.js';

describe('read-only reporting APIs', () => {
  let mongo: MongoMemoryServer;
  let token: string;
  const sum = (buckets: any[], field: string) => buckets.reduce((total, bucket) => total + bucket[field], 0);

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    const admin = await AdminUserModel.create({ email: 'analytics@example.test', fullName: 'Analytics Admin', passwordHash: 'fixture-only', role: AdminRole.SUPER_ADMIN, isActive: true });
    token = TokenService.generateAdminTokenPair({ adminId: admin._id.toString(), email: admin.email, fullName: admin.fullName, role: admin.role, type: 'ADMIN' }).accessToken;
  });
  afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); });
  beforeEach(async () => {
    await Promise.all([BuybackRequestModel.deleteMany({}), PaymentModel.deleteMany({}), InvoiceModel.deleteMany({}), PriceSyncModel.deleteMany({})]);
  });

  test('requires admin authentication and does not create sample invoices on an empty database', async () => {
    expect((await request(app).get('/api/v1/dashboard/analytics')).status).toBe(401);
    const res = await request(app).get('/api/v1/dashboard/analytics').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.weekly).toHaveLength(8);
    expect(res.body.data.monthly).toHaveLength(6);
    expect(sum(res.body.data.monthly, 'storeSales')).toBe(0);
    expect(await InvoiceModel.countDocuments()).toBe(0);
  });

  test('aggregates real records, excludes uncompleted payouts and cancelled invoice value, and bounds dates', async () => {
    const now = new Date();
    const today = new Date(now.getTime() - 1000);
    const old = new Date(analyticsPeriods(now).from.getTime() - 86400_000);
    const future = new Date(now.getTime() + 86400_000);
    // Native inserts isolate report behavior from unrelated booking validation/workflows.
    await BuybackRequestModel.collection.insertMany([
      { requestNumber: 'REQ-1', createdAt: today }, { requestNumber: 'REQ-2', createdAt: today },
      { requestNumber: 'REQ-3', createdAt: old }, { requestNumber: 'REQ-4', createdAt: future },
    ] as any);
    await PaymentModel.collection.insertMany([
      { paidAt: today, amount: 1234.5, status: 'COMPLETED' },
      { paidAt: today, amount: 999, status: 'PENDING' },
      { paidAt: today, amount: 999, status: 'FAILED' },
      { paidAt: old, amount: 999, status: 'COMPLETED' },
      { paidAt: future, amount: 999, status: 'COMPLETED' },
    ] as any);
    await InvoiceModel.collection.insertMany([
      { invoiceNumber: 'INV-1', orderNumber: 'ORD-1', orderDate: today, totalAmount: 3500.25, status: 'CONFIRMED' },
      { invoiceNumber: 'INV-2', orderNumber: 'ORD-2', orderDate: today, totalAmount: 999, status: 'CANCELLED' },
      { invoiceNumber: 'INV-3', orderNumber: 'ORD-3', orderDate: today, totalAmount: 999, status: 'REFUNDED' },
      { invoiceNumber: 'INV-4', orderNumber: 'ORD-4', orderDate: old, totalAmount: 999, status: 'CONFIRMED' },
      { invoiceNumber: 'INV-5', orderNumber: 'ORD-5', orderDate: future, totalAmount: 999, status: 'CONFIRMED' },
    ] as any);
    const res = await request(app).get('/api/v1/dashboard/analytics').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ timezone: 'Asia/Kolkata', currency: 'INR' });
    for (const buckets of [res.body.data.weekly, res.body.data.monthly]) {
      expect(sum(buckets, 'buybackRequests')).toBe(2);
      expect(sum(buckets, 'storeOrders')).toBe(3);
      expect(sum(buckets, 'storeSales')).toBe(3500.25);
      expect(sum(buckets, 'buybackPayouts')).toBe(1234.5);
    }
    expect(res.body.data.monthly[5]).toMatchObject({ storeSales: 3500.25, buybackPayouts: 1234.5 });
    expect(await PaymentModel.countDocuments()).toBe(5);
    expect(await InvoiceModel.countDocuments()).toBe(5);
  });

  test('phone history includes older scans, real reversals and creation events with stable-ID pagination', async () => {
    const modelId = new mongoose.Types.ObjectId();
    const variantId = new mongoose.Types.ObjectId();
    const model = { modelId, modelName: 'Phone Old Name', basePriceBefore: 100, basePriceAfter: 200, variants: [{ variantId, capacity: '128GB', priceBefore: 100, priceAfter: 200 }] };
    const records: any[] = Array.from({ length: 85 }, (_, index) => ({
      source: 'HIGHEST_ALL', status: 'APPLIED', scannedAt: new Date(Date.UTC(2024, 0, index + 1)),
      applied: { at: new Date(Date.UTC(2024, 0, index + 1)), by: { name: 'Admin' }, models: [model] },
      changes: [{ modelId, variantId, brandName: 'Brand', highestSource: 'DOFY', dofyPrice: 200 }],
    }));
    records.push({ source: 'EXTRA_ALL', status: 'UNDONE', scannedAt: new Date('2025-01-01Z'), applied: { at: new Date('2025-01-02Z'), by: { name: 'Updater' }, models: [model] }, undone: { at: new Date('2026-01-02Z'), by: { name: 'Restorer' }, skipped: [] } });
    records.push({ source: 'EXTRA_ALL', status: 'UNDONE', scannedAt: new Date('2025-02-01Z'), applied: { at: new Date('2025-02-02Z'), models: [model] }, undone: { at: new Date('2026-02-02Z'), skipped: [{ modelName: model.modelName, reason: 'Changed later' }] } });
    records.push({ source: 'HIGHEST_ALL', status: 'SCANNED', scannedAt: new Date('2023-01-01Z'), autoAddedModels: [{ modelId, modelName: model.modelName, brandName: 'Brand', basePrice: 50, variants: [{ variant: '128GB', price: 50 }, { variant: '256GB', price: 75 }] }] });
    records.push({ source: 'HIGHEST_ALL', status: 'SCANNED', scannedAt: new Date('2023-02-01Z'), autoAddedVariants: [{ modelId, variantId, modelName: model.modelName, brandName: 'Brand', variant: '512GB', price: 90 }] });
    records.push({ source: 'HIGHEST_ALL', status: 'APPLIED', scannedAt: new Date('2026-01-01Z'), applied: { at: new Date('2026-01-01Z'), models: [{ ...model, modelId: new mongoose.Types.ObjectId() }] } });
    await PriceSyncModel.collection.insertMany(records);
    const endpoint = `/api/v1/pricing/turncash/phones/${modelId}/history`;
    expect((await request(app).get(endpoint)).status).toBe(401);
    const first = await request(app).get(`${endpoint}?page=1&limit=25`).set('Authorization', `Bearer ${token}`);
    expect(first.status).toBe(200);
    expect(first.body.meta).toMatchObject({ total: 91, totalPages: 4, scope: 'all-recorded-history' });
    expect(first.body.data[0]).toMatchObject({ action: 'UNDONE', date: '2026-01-02T00:00:00.000Z', priceBefore: 200, priceAfter: 100, updatedBy: 'Restorer' });
    expect(first.body.data.filter((row: any) => row.action === 'UNDONE')).toHaveLength(1);
    const last = await request(app).get(`${endpoint}?page=4&limit=25`).set('Authorization', `Bearer ${token}`);
    expect(last.status).toBe(200);
    expect(last.body.data).toHaveLength(16);
    expect(last.body.data.slice(-2)).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: 'AUTO_ADDED_MODEL', variant: '128GB', priceBefore: null, priceAfter: 50 }),
      expect.objectContaining({ action: 'AUTO_ADDED_MODEL', variant: '256GB', priceBefore: null, priceAfter: 75 }),
    ]));
    expect(last.body.data.every((row: any) => row.modelId === modelId.toString())).toBe(true);
    expect((await request(app).get(`${endpoint}?page=-1`).set('Authorization', `Bearer ${token}`)).status).toBe(400);
    expect((await request(app).get('/api/v1/pricing/turncash/phones/invalid/history').set('Authorization', `Bearer ${token}`)).status).toBe(400);
  });
});
