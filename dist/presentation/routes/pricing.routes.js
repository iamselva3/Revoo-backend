"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const PricingController_js_1 = require("../controllers/PricingController.js");
const PriceSyncController_js_1 = require("../controllers/PriceSyncController.js");
const auth_middleware_js_1 = require("../middlewares/auth.middleware.js");
const types_js_1 = require("../../shared/types.js");
const router = (0, express_1.Router)();
router.get('/model/:modelId', auth_middleware_js_1.authenticateAdmin, PricingController_js_1.PricingController.getPricingRuleForModel);
router.put('/model/:modelId', auth_middleware_js_1.authenticateAdmin, (0, auth_middleware_js_1.requireAdminRoles)(types_js_1.AdminRole.ADMIN), PricingController_js_1.PricingController.updatePricingRule);
router.get('/history/:modelId', auth_middleware_js_1.authenticateAdmin, PricingController_js_1.PricingController.getPricingHistory);
// Turncash price check: scan turncash.in now, compare every phone price, update the chosen ones
const priceAdmin = [auth_middleware_js_1.authenticateAdmin, (0, auth_middleware_js_1.requireAdminRoles)(types_js_1.AdminRole.ADMIN)];
router.get('/turncash/auto-sync', ...priceAdmin, PriceSyncController_js_1.PriceSyncController.getAutoSync);
router.put('/turncash/auto-sync', ...priceAdmin, PriceSyncController_js_1.PriceSyncController.setAutoSync);
router.get('/turncash/scan-status', ...priceAdmin, PriceSyncController_js_1.PriceSyncController.scanStatus);
router.get('/turncash/phone-history', ...priceAdmin, PriceSyncController_js_1.PriceSyncController.phoneHistory);
router.get('/turncash/phones/:modelId/history', ...priceAdmin, PriceSyncController_js_1.PriceSyncController.phoneTimeline);
router.post('/turncash/apply-extra', ...priceAdmin, PriceSyncController_js_1.PriceSyncController.applyExtraToAll);
router.post('/turncash/scan', ...priceAdmin, PriceSyncController_js_1.PriceSyncController.scan);
router.get('/turncash/syncs', ...priceAdmin, PriceSyncController_js_1.PriceSyncController.list);
router.get('/turncash/syncs/:id', ...priceAdmin, PriceSyncController_js_1.PriceSyncController.get);
router.post('/turncash/syncs/:id/apply', ...priceAdmin, PriceSyncController_js_1.PriceSyncController.apply);
router.post('/turncash/syncs/:id/undo', ...priceAdmin, PriceSyncController_js_1.PriceSyncController.undo);
exports.default = router;
//# sourceMappingURL=pricing.routes.js.map