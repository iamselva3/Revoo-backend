import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import app from '../../app.js';
import { AdminUserModel } from '../../infrastructure/database/models/AdminUser.js';
import { BrandModel } from '../../infrastructure/database/models/Brand.js';
import { SmartphoneModel } from '../../infrastructure/database/models/SmartphoneModel.js';
import { StorageVariantModel } from '../../infrastructure/database/models/StorageVariant.js';
import { PriceSyncModel } from '../../infrastructure/database/models/PriceSync.js';
import { AuditLogModel } from '../../infrastructure/database/models/AuditLog.js';
import { TurncashReadError, TurncashSnapshot } from '../../infrastructure/pricing/turncash/turncashSource.js';
import { turncashReader, dofyReader, cashifyReader } from '../controllers/PriceSyncController.js';
import { TurncashAutoSyncService, getIstScheduledSlot, turncashProbe } from '../../infrastructure/pricing/turncash/TurncashAutoSyncService.js';
import { NotificationService } from '../../infrastructure/notifications/NotificationService.js';
import { TokenService } from '../../infrastructure/security/tokenService.js';
import { AdminRole } from '../../shared/types.js';

/** Admin "Scan Turncash": compare every phone price with turncash.in, update the chosen ones, undo. */
describe('Turncash price check (admin)', () => {
  let mongoServer: MongoMemoryServer;
  let adminToken: string;
  let opsToken: string;
  let s2fe: any;
  let v6: any;
  let v8: any;
  let v12: any;
  let reno: any;
  let renoV: any;

  const token = async (email: string, role: AdminRole) => {
    const admin = await AdminUserModel.create({ email, fullName: `${role} user`, passwordHash: await TokenService.hashPassword('AdminTest123!'), role, isActive: true });
    return TokenService.generateAdminTokenPair({ adminId: admin._id.toString(), email, role, fullName: admin.fullName, type: 'ADMIN' }).accessToken;
  };
  const asAdmin = (req: request.Test) => req.set('Authorization', `Bearer ${adminToken}`);
  const priceOf = async (variant: any) => {
    const [m, v] = await Promise.all([SmartphoneModel.findById(variant.modelId).lean(), StorageVariantModel.findById(variant._id).lean()]);
    return (m!.basePrice || 0) + (v!.priceModifier || 0);
  };

  /** What turncash.in "shows" in these tests */
  const snapshot = (s2fe6 = 22500, s2fe8 = 23500): TurncashSnapshot => ({
    fetchedAt: new Date(),
    revision: 289,
    catalogue: 'sellFlow-T.js',
    phones: [
      {
        brandSlug: 'vivo',
        brandName: 'Vivo',
        model: 'Vivo S2 FE',
        url: 'https://www.turncash.in/sell/phone/vivo/s2-fe/',
        variants: [
          { variant: '6 GB / 128 GB', price: s2fe6 },
          { variant: '8 GB / 128 GB', price: s2fe8 },
          { variant: '12 GB / 256 GB', price: 30000 }, // same as ours
        ],
      },
      { brandSlug: 'oppo', brandName: 'Oppo', model: 'Oppo Reno 15 5G', variants: [{ variant: '8 GB / 256 GB', price: 32150 }] },
      { brandSlug: 'oppo', brandName: 'Oppo', model: 'Oppo A3s', variants: [{ variant: '2 GB / 16 GB', price: 900 }] },
    ],
    hidden: [],
    noPrice: [],
    brandPages: 22,
    modelsOnPages: 1360,
  });

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    adminToken = await token('owner@genie.test', AdminRole.SUPER_ADMIN);
    opsToken = await token('ops@genie.test', AdminRole.OPERATIONS);

    const vivo = await BrandModel.create({ name: 'Vivo', slug: 'vivo', isActive: true, displayOrder: 1 });
    const oppo = await BrandModel.create({ name: 'Oppo', slug: 'oppo', isActive: true, displayOrder: 2 });
    s2fe = await SmartphoneModel.create({ brandId: vivo._id, name: 'Vivo S2 FE', slug: 'vivo-s2-fe', basePrice: 25000, isPublished: true });
    v6 = await StorageVariantModel.create({ modelId: s2fe._id, capacity: '6GB / 128GB', priceModifier: 0 });
    v8 = await StorageVariantModel.create({ modelId: s2fe._id, capacity: '8GB / 128GB', priceModifier: 2000 });
    v12 = await StorageVariantModel.create({ modelId: s2fe._id, capacity: '12GB / 256GB', priceModifier: 5000 });
    reno = await SmartphoneModel.create({ brandId: oppo._id, name: 'Oppo Reno15 5G', slug: 'oppo-reno15-5g', basePrice: 28950, isPublished: true });
    renoV = await StorageVariantModel.create({ modelId: reno._id, capacity: '8GB / 256GB', priceModifier: 0 });
    // A laptop is never compared
    await SmartphoneModel.create({ brandId: oppo._id, name: 'Oppo Book', slug: 'oppo-book', basePrice: 50000, category: 'laptop' });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(() => {
    jest.spyOn(turncashReader, 'read').mockResolvedValue(snapshot());
  });
  afterEach(() => jest.restoreAllMocks());

  test('only Admin and Super Admin can scan or update prices', async () => {
    expect((await request(app).post('/api/v1/pricing/turncash/scan')).status).toBe(401);
    expect((await request(app).post('/api/v1/pricing/turncash/scan').set('Authorization', `Bearer ${opsToken}`)).status).toBe(403);
  });

  test('if turncash.in cannot be read safely, nothing is compared or changed', async () => {
    jest.spyOn(turncashReader, 'read').mockRejectedValue(new TurncashReadError("turncash.in's site has changed."));
    const res = await asAdmin(request(app).post('/api/v1/pricing/turncash/scan'));
    expect(res.status).toBe(502);
    expect(res.body.message).toMatch(/site has changed\. Nothing was changed\./);
    expect(await PriceSyncModel.countDocuments()).toBe(0);
  });

  test('scan housekeeping retains old records that added phones or variants', async () => {
    const old = new Date(Date.now() - 45 * 86400_000);
    const created = await PriceSyncModel.collection.insertMany([
      { status: 'SCANNED', source: 'TURNCASH', scannedAt: old },
      { status: 'SCANNED', source: 'HIGHEST_ALL', scannedAt: old, autoAddedModels: [{ modelId: s2fe._id }] },
      { status: 'SCANNED', source: 'HIGHEST_ALL', scannedAt: old, autoAddedVariants: [{ modelId: s2fe._id, variantId: v6._id }] },
    ] as any);
    const scan = await asAdmin(request(app).post('/api/v1/pricing/turncash/scan'));
    expect(scan.status).toBe(201);
    expect(await PriceSyncModel.findById(created.insertedIds[0])).toBeNull();
    expect(await PriceSyncModel.findById(created.insertedIds[1])).not.toBeNull();
    expect(await PriceSyncModel.findById(created.insertedIds[2])).not.toBeNull();
    await PriceSyncModel.deleteMany({ _id: { $in: [created.insertedIds[1], created.insertedIds[2], scan.body.data._id] } });
  });

  test('scan, update the chosen prices, undo', async () => {
    // 1. Scan: lists only the prices that differ; changes nothing
    const scan = await asAdmin(request(app).post('/api/v1/pricing/turncash/scan'));
    expect(scan.status).toBe(201);
    const sync = scan.body.data;
    expect(sync.status).toBe('SCANNED');
    expect(sync.summary).toMatchObject({ compared: 4, same: 1, different: 3, turncashHigher: 1, turncashLower: 2, turncashOnlyModels: 1 });
    expect(sync.changes.map((c: any) => [c.modelName, c.variant, c.ourPrice, c.turncashPrice])).toEqual([
      ['Oppo Reno15 5G', '8GB / 256GB', 28950, 32150],
      ['Vivo S2 FE', '6GB / 128GB', 25000, 22500],
      ['Vivo S2 FE', '8GB / 128GB', 27000, 23500],
    ]);
    expect(sync.turncashOnlyModels.map((m: any) => m.model)).toEqual(['Oppo A3s']);
    expect(sync.nameDifferences).toEqual([{ ours: 'Oppo Reno15 5G', turncash: 'Oppo Reno 15 5G' }]);
    expect(await priceOf(v8)).toBe(27000);

    // History and the full scan can be opened again
    const list = await asAdmin(request(app).get('/api/v1/pricing/turncash/syncs'));
    expect(list.body.data[0]).toMatchObject({ _id: sync._id, status: 'SCANNED' });
    expect(list.body.data[0].changes).toBeUndefined();
    expect((await asAdmin(request(app).get(`/api/v1/pricing/turncash/syncs/${sync._id}`))).body.data.changes).toHaveLength(3);

    // 2. Update two of the three: S2 FE 8GB and the Reno
    const apply = await asAdmin(request(app).post(`/api/v1/pricing/turncash/syncs/${sync._id}/apply`)).send({ variantIds: [String(v8._id), String(renoV._id)] });
    expect(apply.status).toBe(200);
    expect(apply.body.message).toBe('2 prices updated.');
    expect(await priceOf(v8)).toBe(23500);
    expect(await priceOf(renoV)).toBe(32150);
    // The phone's other variants keep their exact price (6GB was not chosen)
    expect(await priceOf(v6)).toBe(25000);
    expect(await priceOf(v12)).toBe(30000);
    // Base price is the lowest variant again
    expect((await SmartphoneModel.findById(s2fe._id).lean())!.basePrice).toBe(23500);
    // The customer's quote uses the new price
    const quote = await request(app)
      .post('/api/v1/catalogue/estimate')
      .send({ modelId: String(s2fe._id), variantId: String(v8._id), declaredCondition: { basicQuestions: { isPhoneWorking: true, isTouchscreenWorking: true, isDisplayOriginal: true, hasValidWarranty: true }, hasValidBill: true, hasOriginalBox: true, hasOriginalCharger: true } });
    expect(quote.body.data.finalPrice).toBe(23500);
    expect(await AuditLogModel.countDocuments({ action: 'TURNCASH_PRICE_UPDATE' })).toBe(1);

    // The same scan can't be applied twice
    const again = await asAdmin(request(app).post(`/api/v1/pricing/turncash/syncs/${sync._id}/apply`)).send({ variantIds: [String(v6._id)] });
    expect(again.status).toBe(409);

    // 3. Undo: every price exactly as before
    const undo = await asAdmin(request(app).post(`/api/v1/pricing/turncash/syncs/${sync._id}/undo`));
    expect(undo.status).toBe(200);
    expect(undo.body.message).toBe('2 prices put back.');
    expect(await priceOf(v6)).toBe(25000);
    expect(await priceOf(v8)).toBe(27000);
    expect(await priceOf(v12)).toBe(30000);
    expect(await priceOf(renoV)).toBe(28950);
    expect((await SmartphoneModel.findById(s2fe._id).lean())!.basePrice).toBe(25000);
    expect((await asAdmin(request(app).post(`/api/v1/pricing/turncash/syncs/${sync._id}/undo`))).status).toBe(409);
  });

  test("a price edited after the scan is left alone, and so is a re-priced phone on undo", async () => {
    const sync = (await asAdmin(request(app).post('/api/v1/pricing/turncash/scan'))).body.data;
    // Someone edits the S2 FE 6GB price in the catalogue after the scan
    await StorageVariantModel.updateOne({ _id: v6._id }, { $set: { priceModifier: -1000 } }); // 24000
    const apply = await asAdmin(request(app).post(`/api/v1/pricing/turncash/syncs/${sync._id}/apply`)).send({
      variantIds: sync.changes.map((c: any) => c.variantId),
    });
    expect(apply.status).toBe(200);
    expect(apply.body.message).toBe('2 prices updated.');
    expect(apply.body.data.applied.skipped).toEqual([expect.objectContaining({ modelName: 'Vivo S2 FE', variant: '6GB / 128GB', reason: 'Price was changed after the scan' })]);
    expect(await priceOf(v6)).toBe(24000);
    expect(await priceOf(v8)).toBe(23500);

    // The Reno is re-priced by hand after the update: undo leaves it, restores the S2 FE
    await SmartphoneModel.updateOne({ _id: reno._id }, { $set: { basePrice: 31000 } });
    const undo = await asAdmin(request(app).post(`/api/v1/pricing/turncash/syncs/${sync._id}/undo`));
    expect(undo.body.data.undone.skipped).toEqual([{ modelName: 'Oppo Reno15 5G', reason: 'Prices were changed after this update' }]);
    expect(await priceOf(v8)).toBe(27000);
    expect(await priceOf(v6)).toBe(24000);
    expect(await priceOf(renoV)).toBe(31000);

    // put the fixtures back for the next test
    await StorageVariantModel.updateOne({ _id: v6._id }, { $set: { priceModifier: 0 } });
    await SmartphoneModel.updateOne({ _id: reno._id }, { $set: { basePrice: 28950 } });
  });

  test('an old scan must be redone before it can change prices', async () => {
    const sync = (await asAdmin(request(app).post('/api/v1/pricing/turncash/scan'))).body.data;
    await PriceSyncModel.updateOne({ _id: sync._id }, { $set: { scannedAt: new Date(Date.now() - 61 * 60_000) } });
    const res = await asAdmin(request(app).post(`/api/v1/pricing/turncash/syncs/${sync._id}/apply`)).send({ variantIds: [String(v8._id)] });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/Scan again/);
    expect(await priceOf(v8)).toBe(27000);

    const empty = await asAdmin(request(app).post('/api/v1/pricing/turncash/scan'));
    expect((await asAdmin(request(app).post(`/api/v1/pricing/turncash/syncs/${empty.body.data._id}/apply`)).send({ variantIds: [] })).status).toBe(400);
  });

  test('auto-sync ON scans all 3 sites, applies highest price, and emails admins; OFF skips auto runs', async () => {
    // Only Admin / Super Admin can read or toggle auto-sync
    expect((await request(app).get('/api/v1/pricing/turncash/auto-sync')).status).toBe(401);
    expect((await request(app).put('/api/v1/pricing/turncash/auto-sync').set('Authorization', `Bearer ${opsToken}`).send({ enabled: false })).status).toBe(403);

    const initial = await asAdmin(request(app).get('/api/v1/pricing/turncash/auto-sync'));
    expect(initial.status).toBe(200);
    expect(initial.body.data.enabled).toBe(true);
    expect(initial.body.data.mode).toBe('LIVE_1M');

    const ist11am = new Date('2026-12-08T05:30:00.000Z'); // 11:00 AM IST
    const ist6pm = new Date('2026-12-08T12:30:00.000Z');  // 6:00 PM IST
    const istOther = new Date('2026-12-08T09:00:00.000Z'); // 2:30 PM IST

    expect(getIstScheduledSlot(ist11am)?.slotKey).toBe('2026-12-08-11:00');
    expect(getIstScheduledSlot(ist6pm)?.slotKey).toBe('2026-12-08-18:00');
    expect(getIstScheduledSlot(istOther)).toBeNull();

    jest.spyOn(dofyReader, 'read').mockResolvedValue({
      fetchedAt: new Date(),
      revision: null,
      catalogue: 'dofy',
      phones: [],
      hidden: [],
      noPrice: [],
      brandPages: 1,
      modelsOnPages: 0,
    });
    jest.spyOn(cashifyReader, 'read').mockResolvedValue({
      fetchedAt: new Date(),
      revision: null,
      catalogue: 'cashify',
      phones: [],
      hidden: [],
      noPrice: [],
      brandPages: 1,
      modelsOnPages: 0,
    });
    const probeSpy = jest.spyOn(turncashProbe, 'check').mockResolvedValue({ revision: 289, hash: 'h1', probeKey: '289:h1' });
    const adminSpy = jest.spyOn(NotificationService, 'emailAdmins').mockResolvedValue(true);

    const liveRun1 = await TurncashAutoSyncService.checkAndRunDueSync(istOther);
    expect(liveRun1).toEqual({ ran: true, status: 'UPDATED', updatedCount: 3 });
    expect(await priceOf(v6)).toBe(22500);
    expect(await priceOf(v8)).toBe(23500);
    expect(await priceOf(renoV)).toBe(32150);
    expect(adminSpy).toHaveBeenCalledWith(expect.objectContaining({ subject: expect.stringContaining('Auto-Sync') }));

    // Next minute with identical revision/hash (and within 60 mins) skips full scan
    expect(await TurncashAutoSyncService.checkAndRunDueSync(new Date('2026-12-08T09:01:00.000Z'))).toEqual({
      ran: false,
      status: 'NO_CHANGES',
      reason: 'probe_unchanged',
    });

    // Turn Auto-Sync OFF -> skips automatic runs
    const offRes = await asAdmin(request(app).put('/api/v1/pricing/turncash/auto-sync').send({ enabled: false }));
    expect(offRes.status).toBe(200);
    expect(offRes.body.data.enabled).toBe(false);
    expect(offRes.body.data.mode).toBe('MANUAL_ONLY');
    probeSpy.mockResolvedValue({ revision: 290, hash: 'h2', probeKey: '290:h2' });

    expect(await TurncashAutoSyncService.checkAndRunDueSync(new Date('2026-12-08T09:02:00.000Z'))).toEqual({
      ran: false,
      reason: 'manual_only_disabled',
    });
  });

  test('supports Dofy and Cashify competitor scans without affecting Turncash history', async () => {
    jest.spyOn(dofyReader, 'read').mockResolvedValue({
      fetchedAt: new Date(),
      revision: null,
      catalogue: 'dofy-vivo',
      phones: [
        {
          brandSlug: 'vivo',
          brandName: 'Vivo',
          model: 'Vivo S2 FE',
          url: 'https://www.dofy.in/in-en/india/sell-old-phone/vivo/vivo-s2-fe',
          variants: [
            { variant: '6GB / 128GB', price: 21500 },
            { variant: '8GB / 128GB', price: 22500 },
          ],
        },
      ],
      hidden: [],
      noPrice: [],
      brandPages: 1,
      modelsOnPages: 1,
    });
    jest.spyOn(cashifyReader, 'read').mockResolvedValue({
      fetchedAt: new Date(),
      revision: null,
      catalogue: 'cashify-vivo',
      phones: [
        {
          brandSlug: 'vivo',
          brandName: 'Vivo',
          model: 'S2 FE',
          url: 'https://www.cashify.in/sell-old-mobile-phone/used-vivo-s2-fe',
          variants: [
            { variant: '6GB / 128GB', price: 25500 },
            { variant: '8GB / 128GB', price: 26500 },
          ],
        },
      ],
      hidden: [],
      noPrice: [],
      brandPages: 1,
      modelsOnPages: 1,
    });

    const dofyScan = await request(app)
      .post('/api/v1/pricing/turncash/scan')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ source: 'DOFY', brandSlug: 'vivo' });
    expect(dofyScan.status).toBe(201);
    expect(dofyScan.body.data.source).toBe('DOFY');
    expect(dofyScan.body.data.summary.different).toBe(2);

    const cashifyScan = await request(app)
      .post('/api/v1/pricing/turncash/scan')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ source: 'CASHIFY', brandSlug: 'vivo' });
    expect(cashifyScan.status).toBe(201);
    expect(cashifyScan.body.data.source).toBe('CASHIFY');
    expect(cashifyScan.body.data.summary.turncashHigher).toBe(2);
    expect(cashifyScan.body.data.summary.turncashLower).toBe(0);

    const dofyHistory = await request(app)
      .get('/api/v1/pricing/turncash/syncs?source=DOFY')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(dofyHistory.status).toBe(200);
    expect(dofyHistory.body.data.every((s: any) => s.source === 'DOFY')).toBe(true);

    // Cross-site HIGHEST_ALL picks the highest price per variant across Turncash, Dofy & Cashify
    jest.spyOn(turncashReader, 'read').mockResolvedValue(snapshot(22500, 23000));
    const highestScan = await request(app)
      .post('/api/v1/pricing/turncash/scan')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ source: 'HIGHEST_ALL', brandSlug: 'vivo' });
    expect(highestScan.status).toBe(201);
    expect(highestScan.body.data.source).toBe('HIGHEST_ALL');
    const c6 = highestScan.body.data.changes.find((c: any) => c.variant === '6GB / 128GB');
    expect(c6.turncashSitePrice).toBe(22500);
    expect(c6.dofyPrice).toBe(21500);
    expect(c6.cashifyPrice).toBe(25500);
    expect(c6.turncashPrice).toBe(25500);
    expect(c6.highestSource).toBe('CASHIFY');

    const statusRes = await request(app)
      .get('/api/v1/pricing/turncash/scan-status')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.running).toBe(false);

    // Auto-add new models (with default animated phone SVG) & new variants during HIGHEST_ALL scan
    jest.spyOn(dofyReader, 'read').mockResolvedValue({
      fetchedAt: new Date(),
      revision: null,
      catalogue: 'dofy-vivo',
      phones: [
        {
          brandSlug: 'vivo',
          brandName: 'Vivo',
          model: 'Vivo S2 FE',
          variants: [
            { variant: '6GB / 128GB', price: 21500 },
            { variant: '16GB / 512GB', price: 35000 },
          ],
        },
        {
          brandSlug: 'vivo',
          brandName: 'Vivo',
          model: 'Vivo X200 Pro',
          variants: [{ variant: '16GB / 512GB', price: 62000 }],
        },
      ],
      hidden: [],
      noPrice: [],
      brandPages: 1,
      modelsOnPages: 2,
    });
    jest.spyOn(cashifyReader, 'read').mockResolvedValue({
      fetchedAt: new Date(),
      revision: null,
      catalogue: 'cashify-vivo',
      phones: [
        {
          brandSlug: 'vivo',
          brandName: 'Vivo',
          model: 'Vivo X200 Pro',
          variants: [{ variant: '16GB / 512GB', price: 64500 }],
        },
      ],
      hidden: [],
      noPrice: [],
      brandPages: 1,
      modelsOnPages: 1,
    });
    const autoAddScan = await request(app)
      .post('/api/v1/pricing/turncash/scan')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ source: 'HIGHEST_ALL', brandSlug: 'vivo' });
    expect(autoAddScan.status).toBe(201);
    expect(autoAddScan.body.data.autoAddedVariants).toEqual([
      expect.objectContaining({ modelName: 'Vivo S2 FE', variant: '16GB / 512GB', price: 35000, source: 'DOFY' }),
    ]);
    expect(autoAddScan.body.data.autoAddedModels).toEqual([
      expect.objectContaining({
        brandName: 'Vivo',
        modelName: 'X200 Pro',
        basePrice: 64500,
        imageUrl: '/default-phone.svg',
        source: 'CASHIFY',
      }),
    ]);
    const addedModel = await SmartphoneModel.findOne({ name: 'X200 Pro' }).lean();
    expect(addedModel).toBeTruthy();
    expect(addedModel!.imageUrl).toBe('/default-phone.svg');
    expect(addedModel!.basePrice).toBe(64500);

    // Phone Price History returns applied updates and auto-added models/variants with winning source
    const phoneHistRes = await request(app)
      .get('/api/v1/pricing/turncash/phone-history?search=X200')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(phoneHistRes.status).toBe(200);
    expect(phoneHistRes.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          modelName: 'X200 Pro',
          action: 'AUTO_ADDED_MODEL',
          priceAfter: 64500,
          winningSource: 'CASHIFY',
        }),
      ])
    );

    // Extra amount (+200) applies on top of highest price for every selected variant on apply, and undo restores cleanly
    jest.spyOn(turncashReader, 'read').mockResolvedValue(snapshot(24200, 23000));
    const extraScan = await request(app)
      .post('/api/v1/pricing/turncash/scan')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ source: 'HIGHEST_ALL', brandSlug: 'vivo' });
    expect(extraScan.status).toBe(201);
    const v6Change = extraScan.body.data.changes.find((c: any) => String(c.variantId) === String(v6._id));
    expect(v6Change).toBeTruthy();
    const applyExtra = await request(app)
      .post(`/api/v1/pricing/turncash/syncs/${extraScan.body.data._id}/apply`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ variantIds: [String(v6._id)], extraAmount: 200 });
    expect(applyExtra.status).toBe(200);
    expect(await priceOf(v6)).toBe(v6Change.turncashPrice + 200);
    await asAdmin(request(app).post(`/api/v1/pricing/turncash/syncs/${extraScan.body.data._id}/undo`));

    // Apply extra (+200) directly across all phones via /apply-extra even when 0 scan differences exist, and verify persistence + undo
    const beforeAllV6 = await priceOf(v6);
    const applyAllRes = await request(app)
      .post('/api/v1/pricing/turncash/apply-extra')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ extraAmount: 200 });
    expect(applyAllRes.status).toBe(200);
    expect(applyAllRes.body.data.extraAmount).toBe(200);
    expect(applyAllRes.body.data.activeExtraTotal).toBe(200);
    expect(applyAllRes.body.data.updatedModels).toBeGreaterThanOrEqual(2);
    expect(applyAllRes.body.data.sync?.source).toBe('EXTRA_ALL');
    expect(await priceOf(v6)).toBe(beforeAllV6 + 200);

    // Next HIGHEST_ALL scan keeps the +200 extra on top of competitor prices (e.g. +50 competitor increase => +250 total)
    jest.spyOn(turncashReader, 'read').mockResolvedValue(snapshot(beforeAllV6 + 50, 23000));
    jest.spyOn(dofyReader, 'read').mockResolvedValue({ fetchedAt: new Date(), revision: null, catalogue: 'dofy-vivo', phones: [], hidden: [], noPrice: [], brandPages: 1, modelsOnPages: 0 });
    jest.spyOn(cashifyReader, 'read').mockResolvedValue({ fetchedAt: new Date(), revision: null, catalogue: 'cashify-vivo', phones: [], hidden: [], noPrice: [], brandPages: 1, modelsOnPages: 0 });
    const nextScan = await request(app)
      .post('/api/v1/pricing/turncash/scan')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ source: 'HIGHEST_ALL', brandSlug: 'vivo' });
    expect(nextScan.status).toBe(201);
    const nextV6 = nextScan.body.data.changes.find((c: any) => String(c.variantId) === String(v6._id));
    expect(nextV6.turncashPrice).toBe(beforeAllV6 + 50 + 200);

    const undoExtra = await asAdmin(request(app).post(`/api/v1/pricing/turncash/syncs/${applyAllRes.body.data.sync._id}/undo`));
    expect(undoExtra.status).toBe(200);
    expect(undoExtra.body.data.status).toBe('UNDONE');
    expect(await priceOf(v6)).toBe(beforeAllV6);
    expect((await TurncashAutoSyncService.getSettings()).extraAmount).toBe(0);
  });
});
