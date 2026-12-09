import { Router } from 'express';
import { EmployeeController } from '../controllers/EmployeeController.js';
import { authenticateAdmin, requireAdminRoles } from '../middlewares/auth.middleware.js';
import { AdminRole } from '../../shared/types.js';

const router = Router();

// Recommendation endpoint for buyback pickup staff assignment
// Staff names, phones and emails: admin only
router.get('/recommend', authenticateAdmin, EmployeeController.recommendStaff);

// Management CRUD routes
router.get('/', authenticateAdmin, EmployeeController.listEmployees);
router.get('/:id/collections', authenticateAdmin, EmployeeController.getEmployeeCollections);
router.post('/', authenticateAdmin, requireAdminRoles(AdminRole.ADMIN), EmployeeController.createEmployee);
router.put('/:id', authenticateAdmin, requireAdminRoles(AdminRole.ADMIN), EmployeeController.updateEmployee);
router.delete('/:id', authenticateAdmin, requireAdminRoles(AdminRole.ADMIN), EmployeeController.deleteEmployee);

export default router;

