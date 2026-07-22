import { Router } from 'express';
import passport from 'passport';
import { requireAdmin } from '../../middlewares/authorize';
import {
  getTenantProfile,
  updateTenantProfile,
  updateTenantBusinessConfig,
} from '../controllers/tenantProfileController';

const router = Router();

router.get('/profile', getTenantProfile);
router.put(
  '/profile',
  passport.authenticate('jwt', { session: false }),
  requireAdmin,
  updateTenantProfile
);
router.put(
  '/business-config',
  passport.authenticate('jwt', { session: false }),
  requireAdmin,
  updateTenantBusinessConfig
);

export default router;
