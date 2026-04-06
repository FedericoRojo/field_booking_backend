import { Router } from 'express';
import passport from 'passport';
import { requireAdmin } from '../../middlewares/authorize';
import {
  createPricingRule,
  deletePricingRule,
  listPricingRules,
  updatePricingRule,
} from '../controllers/pricingRuleController';

const router = Router();

router.get('/', passport.authenticate('jwt', { session: false }), listPricingRules);
router.post('/', passport.authenticate('jwt', { session: false }), requireAdmin, createPricingRule);
router.put('/:id', passport.authenticate('jwt', { session: false }), requireAdmin, updatePricingRule);
router.delete('/:id', passport.authenticate('jwt', { session: false }), requireAdmin, deletePricingRule);

export default router;
