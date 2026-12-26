"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const BikeController_js_1 = require("../controllers/BikeController.js");
const auth_middleware_js_1 = require("../middlewares/auth.middleware.js");
const types_js_1 = require("../../shared/types.js");
const router = (0, express_1.Router)();
const bikeAdmin = [auth_middleware_js_1.authenticateAdmin, (0, auth_middleware_js_1.requireAdminRoles)(types_js_1.AdminRole.ADMIN)];
// Public endpoints for Web App
router.get('/brands', BikeController_js_1.BikeController.getBrands);
router.get('/brands/:brandId/models', BikeController_js_1.BikeController.getModelsByBrand);
router.get('/models/search', BikeController_js_1.BikeController.searchModels);
router.post('/inquiries', BikeController_js_1.BikeController.submitEnquiry);
// Admin endpoints
router.get('/admin/inquiries', ...bikeAdmin, BikeController_js_1.BikeController.adminListInquiries);
router.patch('/admin/inquiries/:id', ...bikeAdmin, BikeController_js_1.BikeController.adminUpdateEnquiry);
router.get('/admin/models', ...bikeAdmin, BikeController_js_1.BikeController.adminListModels);
router.post('/admin/brands', ...bikeAdmin, BikeController_js_1.BikeController.adminCreateBrand);
router.post('/admin/models', ...bikeAdmin, BikeController_js_1.BikeController.adminCreateModel);
router.delete('/admin/models/:id', ...bikeAdmin, BikeController_js_1.BikeController.adminDeleteModel);
exports.default = router;
//# sourceMappingURL=bike.routes.js.map