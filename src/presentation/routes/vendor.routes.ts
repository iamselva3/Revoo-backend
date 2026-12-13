import { Router } from 'express';
import { VendorController } from '../controllers/VendorController.js';
import { authenticateAdmin, requireAdminRoles } from '../middlewares/auth.middleware.js';
import { AdminRole } from '../../shared/types.js';

const router = Router();

router.post('/register', VendorController.registerPublic);

router.get('/admin', authenticateAdmin, VendorController.adminList);
router.post('/admin', authenticateAdmin, VendorController.adminCreate);
router.patch('/admin/:id', authenticateAdmin, VendorController.adminUpdate);
router.delete('/admin/:id', authenticateAdmin, requireAdminRoles(AdminRole.ADMIN), VendorController.adminDelete);

export default router;
