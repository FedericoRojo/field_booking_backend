import { Router } from 'express';
import passport from 'passport';
import { requireAdmin } from '../../middlewares/authorize';
import {
  createFieldTypeDurationPrice,
  deleteFieldTypeDurationPrice,
  listFieldTypeDurationPrices,
  updateFieldTypeDurationPrice,
} from '../controllers/fieldTypeDurationPriceController';

const router = Router();

router.get('/', passport.authenticate('jwt', { session: false }), listFieldTypeDurationPrices);
router.post('/', passport.authenticate('jwt', { session: false }), requireAdmin, createFieldTypeDurationPrice);
router.put('/:id', passport.authenticate('jwt', { session: false }), requireAdmin, updateFieldTypeDurationPrice);
router.delete('/:id', passport.authenticate('jwt', { session: false }), requireAdmin, deleteFieldTypeDurationPrice);

export default router;
