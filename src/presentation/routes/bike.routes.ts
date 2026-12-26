import { Router } from 'express';
import { BikeController } from '../controllers/BikeController.js';
import { authenticateAdmin, requireAdminRoles } from '../middlewares/auth.middleware.js';
import { AdminRole } from '../../shared/types.js';

const router = Router();
const bikeAdmin = [authenticateAdmin, requireAdminRoles(AdminRole.ADMIN)];

// Public endpoints for Web App
router.get('/brands', BikeController.getBrands);
router.get('/brands/:brandId/models', BikeController.getModelsByBrand);
router.get('/models/search', BikeController.searchModels);
router.post('/inquiries', BikeController.submitEnquiry);

// Admin endpoints
router.get('/admin/inquiries', ...bikeAdmin, BikeController.adminListInquiries);
router.patch('/admin/inquiries/:id', ...bikeAdmin, BikeController.adminUpdateEnquiry);
router.get('/admin/models', ...bikeAdmin, BikeController.adminListModels);
router.post('/admin/brands', ...bikeAdmin, BikeController.adminCreateBrand);
router.post('/admin/models', ...bikeAdmin, BikeController.adminCreateModel);
router.delete('/admin/models/:id', ...bikeAdmin, BikeController.adminDeleteModel);

export default router;
