import { Router } from 'express';
import passport from 'passport';
import {
  listFields,
  createField,
  updateField,
  deleteField
} from '../controllers/fieldController';

const router = Router();

router.get('/', passport.authenticate('jwt', { session: false }), listFields);
router.post('/', passport.authenticate('jwt', { session: false }), createField);
router.put('/:id', passport.authenticate('jwt', { session: false }), updateField);
router.delete('/:id', passport.authenticate('jwt', { session: false }), deleteField);

export default router;
