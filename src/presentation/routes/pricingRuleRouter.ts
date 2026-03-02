import { Router } from 'express';
import passport from 'passport';
import {
  createPricingRule,
  deletePricingRule,
  listPricingRules,
  updatePricingRule,
} from '../controllers/pricingRuleController';

const router = Router();

router.get('/', passport.authenticate('jwt', { session: false }), listPricingRules);
router.post('/', passport.authenticate('jwt', { session: false }), createPricingRule);
router.put('/:id', passport.authenticate('jwt', { session: false }), updatePricingRule);
router.delete('/:id', passport.authenticate('jwt', { session: false }), deletePricingRule);

export default router;
