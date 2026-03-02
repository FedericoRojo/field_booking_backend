import { Router } from 'express';
import passport from 'passport';
import {
	listAvailabilities,
	createAvailability,
	updateAvailability,
	deleteAvailability
} from '../controllers/availabilityController';

const router = Router();

router.get('/', passport.authenticate('jwt', { session: false }), listAvailabilities);
router.post('/', passport.authenticate('jwt', { session: false }), createAvailability);
router.put('/:id', passport.authenticate('jwt', { session: false }), updateAvailability);
router.delete('/:id', passport.authenticate('jwt', { session: false }), deleteAvailability);

export default router;