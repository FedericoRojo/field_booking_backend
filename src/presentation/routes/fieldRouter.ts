import { Router } from 'express';
import passport from 'passport';
import { requireAdmin } from '../../middlewares/authorize';
import {
  listFields,
  createField,
  updateField,
  deleteField
} from '../controllers/fieldController';

const router = Router();

router.get('/', passport.authenticate('jwt', { session: false }), listFields);
router.post('/', passport.authenticate('jwt', { session: false }), requireAdmin, createField);
router.put('/:id', passport.authenticate('jwt', { session: false }), requireAdmin, updateField);
router.delete('/:id', passport.authenticate('jwt', { session: false }), requireAdmin, deleteField);

export default router;
