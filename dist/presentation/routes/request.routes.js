"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const BuybackRequestController_js_1 = require("../controllers/BuybackRequestController.js");
const auth_middleware_js_1 = require("../middlewares/auth.middleware.js");
const StorageService_js_1 = require("../../infrastructure/storage/StorageService.js");
const rateLimiter_middleware_js_1 = require("../middlewares/rateLimiter.middleware.js");
const types_js_1 = require("../../shared/types.js");
const evidence_routes_js_1 = require("./evidence.routes.js");
const router = (0, express_1.Router)();
// File upload (rate-limited to prevent unauthenticated storage abuse)
router.post('/upload', rateLimiter_middleware_js_1.uploadLimiter, evidence_routes_js_1.identifyEvidenceActor, StorageService_js_1.upload.single('image'), BuybackRequestController_js_1.BuybackRequestController.uploadDeviceImage);
// Customer endpoints (submit allows both logged-in customers and guest bookings; track supports public booking-code lookup)
router.post('/', auth_middleware_js_1.optionalAuthenticateCustomer, BuybackRequestController_js_1.BuybackRequestController.submitRequest);
router.get('/track/:requestNumber', auth_middleware_js_1.optionalAuthenticateCustomer, BuybackRequestController_js_1.BuybackRequestController.trackByRequestNumber);
router.get('/my', auth_middleware_js_1.authenticateCustomer, BuybackRequestController_js_1.BuybackRequestController.getMyRequests);
router.get('/my/:id', auth_middleware_js_1.authenticateCustomer, BuybackRequestController_js_1.BuybackRequestController.getMyRequestDetails);
router.post('/my/:id/decision', auth_middleware_js_1.authenticateCustomer, BuybackRequestController_js_1.BuybackRequestController.handleCustomerOfferDecision);
// Admin endpoints (least-privilege role guards matching staff responsibilities)
router.get('/admin', auth_middleware_js_1.authenticateAdmin, BuybackRequestController_js_1.BuybackRequestController.adminListRequests);
router.get('/admin/:id', auth_middleware_js_1.authenticateAdmin, BuybackRequestController_js_1.BuybackRequestController.adminGetRequestDetails);
router.post('/admin/:id/assign-collection', auth_middleware_js_1.authenticateAdmin, (0, auth_middleware_js_1.requireAdminRoles)(types_js_1.AdminRole.ADMIN, types_js_1.AdminRole.OPERATIONS), BuybackRequestController_js_1.BuybackRequestController.adminAssignCollection);
router.put('/admin/:id/collection-status', auth_middleware_js_1.authenticateAdmin, (0, auth_middleware_js_1.requireAdminRoles)(types_js_1.AdminRole.ADMIN, types_js_1.AdminRole.OPERATIONS, types_js_1.AdminRole.INSPECTOR), BuybackRequestController_js_1.BuybackRequestController.adminUpdateCollectionStatus);
router.post('/admin/:id/inspection', auth_middleware_js_1.authenticateAdmin, (0, auth_middleware_js_1.requireAdminRoles)(types_js_1.AdminRole.ADMIN, types_js_1.AdminRole.OPERATIONS, types_js_1.AdminRole.INSPECTOR), BuybackRequestController_js_1.BuybackRequestController.adminSubmitInspection);
router.post('/admin/:id/final-offer', auth_middleware_js_1.authenticateAdmin, (0, auth_middleware_js_1.requireAdminRoles)(types_js_1.AdminRole.ADMIN), BuybackRequestController_js_1.BuybackRequestController.adminGenerateFinalOffer);
router.post('/admin/:id/payments', auth_middleware_js_1.authenticateAdmin, (0, auth_middleware_js_1.requireAdminRoles)(types_js_1.AdminRole.ADMIN), (0, StorageService_js_1.persistBodyImages)('payments', ['paymentProofUrl']), BuybackRequestController_js_1.BuybackRequestController.adminRecordPayment);
router.post('/admin/:id/returns', auth_middleware_js_1.authenticateAdmin, (0, auth_middleware_js_1.requireAdminRoles)(types_js_1.AdminRole.ADMIN, types_js_1.AdminRole.OPERATIONS), BuybackRequestController_js_1.BuybackRequestController.adminInitiateReturn);
router.put('/admin/:id/complete-return', auth_middleware_js_1.authenticateAdmin, (0, auth_middleware_js_1.requireAdminRoles)(types_js_1.AdminRole.ADMIN, types_js_1.AdminRole.OPERATIONS), BuybackRequestController_js_1.BuybackRequestController.adminCompleteReturn);
exports.default = router;
//# sourceMappingURL=request.routes.js.map