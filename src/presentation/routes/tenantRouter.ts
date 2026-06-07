import { Router } from 'express';
import { getTenantProfile } from '../controllers/tenantProfileController';

const router = Router();

router.get('/profile', getTenantProfile);

export default router;
