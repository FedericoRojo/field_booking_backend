import { Router } from 'express';
import passport from 'passport';
import {
  listFieldTypes,
  createFieldType,
  updateFieldType,
  deleteFieldType
} from '../controllers/fieldTypeController';
import {Request, Response, NextFunction} from 'express';

const router = Router();

router.get('/', passport.authenticate('jwt', { session: false }), listFieldTypes);
router.post('/', passport.authenticate('jwt', { session: false }), createFieldType);
router.put('/:id', passport.authenticate('jwt', { session: false }), updateFieldType);
router.delete('/:id', passport.authenticate('jwt', { session: false }), deleteFieldType);

export default router;