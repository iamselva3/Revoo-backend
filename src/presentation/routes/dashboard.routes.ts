import { Router } from 'express';
import { DashboardController } from '../controllers/DashboardController.js';
import { authenticateAdmin } from '../middlewares/auth.middleware.js';

const router = Router();

router.get('/stats', authenticateAdmin, DashboardController.getOperationalStats);
router.get('/analytics', authenticateAdmin, DashboardController.getAnalytics);
router.get('/audits', authenticateAdmin, DashboardController.getAuditLogs);
router.get('/customers', authenticateAdmin, DashboardController.getCustomerLogins);
router.get('/customers/:id', authenticateAdmin, DashboardController.getCustomerDetail);
router.get('/guest-bookings', authenticateAdmin, DashboardController.getGuestBookings);

export default router;

