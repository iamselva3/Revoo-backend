import { Router } from 'express';
import { BuybackRequestController } from '../controllers/BuybackRequestController.js';
import { authenticateCustomer, optionalAuthenticateCustomer, authenticateAdmin, requireAdminRoles } from '../middlewares/auth.middleware.js';
import { upload, persistBodyImages } from '../../infrastructure/storage/StorageService.js';
import { uploadLimiter } from '../middlewares/rateLimiter.middleware.js';
import { AdminRole } from '../../shared/types.js';

import { identifyEvidenceActor } from './evidence.routes.js';

const router = Router();

// File upload (rate-limited to prevent unauthenticated storage abuse)
router.post('/upload', uploadLimiter, identifyEvidenceActor, upload.single('image'), BuybackRequestController.uploadDeviceImage);

// Customer endpoints (submit allows both logged-in customers and guest bookings; track supports public booking-code lookup)
router.post('/', optionalAuthenticateCustomer, BuybackRequestController.submitRequest);
router.get('/track/:requestNumber', optionalAuthenticateCustomer, BuybackRequestController.trackByRequestNumber);
router.get('/my', authenticateCustomer, BuybackRequestController.getMyRequests);
router.get('/my/:id', authenticateCustomer, BuybackRequestController.getMyRequestDetails);
router.post('/my/:id/decision', authenticateCustomer, BuybackRequestController.handleCustomerOfferDecision);

// Admin endpoints (least-privilege role guards matching staff responsibilities)
router.get('/admin', authenticateAdmin, BuybackRequestController.adminListRequests);
router.get('/admin/:id', authenticateAdmin, BuybackRequestController.adminGetRequestDetails);
router.post('/admin/:id/assign-collection', authenticateAdmin, requireAdminRoles(AdminRole.ADMIN, AdminRole.OPERATIONS), BuybackRequestController.adminAssignCollection);
router.put('/admin/:id/collection-status', authenticateAdmin, requireAdminRoles(AdminRole.ADMIN, AdminRole.OPERATIONS, AdminRole.INSPECTOR), BuybackRequestController.adminUpdateCollectionStatus);
router.post('/admin/:id/inspection', authenticateAdmin, requireAdminRoles(AdminRole.ADMIN, AdminRole.OPERATIONS, AdminRole.INSPECTOR), BuybackRequestController.adminSubmitInspection);
router.post('/admin/:id/final-offer', authenticateAdmin, requireAdminRoles(AdminRole.ADMIN), BuybackRequestController.adminGenerateFinalOffer);
router.post('/admin/:id/payments', authenticateAdmin, requireAdminRoles(AdminRole.ADMIN), persistBodyImages('payments', ['paymentProofUrl']), BuybackRequestController.adminRecordPayment);
router.post('/admin/:id/returns', authenticateAdmin, requireAdminRoles(AdminRole.ADMIN, AdminRole.OPERATIONS), BuybackRequestController.adminInitiateReturn);
router.put('/admin/:id/complete-return', authenticateAdmin, requireAdminRoles(AdminRole.ADMIN, AdminRole.OPERATIONS), BuybackRequestController.adminCompleteReturn);

export default router;

