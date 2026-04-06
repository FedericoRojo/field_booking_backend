import { Router } from 'express';
import passport from 'passport';
import { requireAdmin } from '../../middlewares/authorize';
import {
	listAvailabilities,
	createAvailability,
	updateAvailability,
	deleteAvailability
} from '../controllers/availabilityController';

const router = Router();

router.get('/', passport.authenticate('jwt', { session: false }), listAvailabilities);
router.post('/', passport.authenticate('jwt', { session: false }), requireAdmin, createAvailability);
router.put('/:id', passport.authenticate('jwt', { session: false }), requireAdmin, updateAvailability);
router.delete('/:id', passport.authenticate('jwt', { session: false }), requireAdmin, deleteAvailability);

export default router;