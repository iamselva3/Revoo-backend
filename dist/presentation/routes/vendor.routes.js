"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const VendorController_js_1 = require("../controllers/VendorController.js");
const auth_middleware_js_1 = require("../middlewares/auth.middleware.js");
const types_js_1 = require("../../shared/types.js");
const router = (0, express_1.Router)();
router.post('/register', VendorController_js_1.VendorController.registerPublic);
router.get('/admin', auth_middleware_js_1.authenticateAdmin, VendorController_js_1.VendorController.adminList);
router.post('/admin', auth_middleware_js_1.authenticateAdmin, VendorController_js_1.VendorController.adminCreate);
router.patch('/admin/:id', auth_middleware_js_1.authenticateAdmin, VendorController_js_1.VendorController.adminUpdate);
router.delete('/admin/:id', auth_middleware_js_1.authenticateAdmin, (0, auth_middleware_js_1.requireAdminRoles)(types_js_1.AdminRole.ADMIN), VendorController_js_1.VendorController.adminDelete);
exports.default = router;
//# sourceMappingURL=vendor.routes.js.map