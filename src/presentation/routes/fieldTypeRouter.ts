import { Router } from 'express';
import passport from 'passport';
import { requireAdmin } from '../../middlewares/authorize';
import {
  listFieldTypes,
  createFieldType,
  updateFieldType,
  deleteFieldType
} from '../controllers/fieldTypeController';

const router = Router();

router.get('/', passport.authenticate('jwt', { session: false }), listFieldTypes);
router.post('/', passport.authenticate('jwt', { session: false }), requireAdmin, createFieldType);
router.put('/:id', passport.authenticate('jwt', { session: false }), requireAdmin, updateFieldType);
router.delete('/:id', passport.authenticate('jwt', { session: false }), requireAdmin, deleteFieldType);

export default router;