import { Router } from 'express';
import { PricingController } from '../controllers/PricingController.js';
import { PriceSyncController } from '../controllers/PriceSyncController.js';
import { authenticateAdmin, requireAdminRoles } from '../middlewares/auth.middleware.js';
import { AdminRole } from '../../shared/types.js';

const router = Router();

router.get('/model/:modelId', authenticateAdmin, PricingController.getPricingRuleForModel);
router.put('/model/:modelId', authenticateAdmin, requireAdminRoles(AdminRole.ADMIN), PricingController.updatePricingRule);
router.get('/history/:modelId', authenticateAdmin, PricingController.getPricingHistory);

// Turncash price check: scan turncash.in now, compare every phone price, update the chosen ones
const priceAdmin = [authenticateAdmin, requireAdminRoles(AdminRole.ADMIN)];
router.get('/turncash/auto-sync', ...priceAdmin, PriceSyncController.getAutoSync);
router.put('/turncash/auto-sync', ...priceAdmin, PriceSyncController.setAutoSync);
router.get('/turncash/scan-status', ...priceAdmin, PriceSyncController.scanStatus);
router.get('/turncash/phone-history', ...priceAdmin, PriceSyncController.phoneHistory);
router.get('/turncash/phones/:modelId/history', ...priceAdmin, PriceSyncController.phoneTimeline);
router.post('/turncash/apply-extra', ...priceAdmin, PriceSyncController.applyExtraToAll);
router.post('/turncash/scan', ...priceAdmin, PriceSyncController.scan);
router.get('/turncash/syncs', ...priceAdmin, PriceSyncController.list);
router.get('/turncash/syncs/:id', ...priceAdmin, PriceSyncController.get);
router.post('/turncash/syncs/:id/apply', ...priceAdmin, PriceSyncController.apply);
router.post('/turncash/syncs/:id/undo', ...priceAdmin, PriceSyncController.undo);

export default router;

