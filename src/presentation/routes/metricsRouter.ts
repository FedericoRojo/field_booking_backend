import { Router } from 'express';
import { getMetrics } from '../controllers/metricsController';
import { requireAdmin } from '../../middlewares/authorize';
import passport from 'passport';

const metricsRouter = Router();

metricsRouter.get('/', passport.authenticate('jwt', { session: false }), requireAdmin, getMetrics);

export default metricsRouter;
