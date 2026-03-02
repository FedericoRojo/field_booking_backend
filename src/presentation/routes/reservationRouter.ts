import { Router } from 'express';
import passport from 'passport';
import {
  listReservations,
  createReservation,
  getAdminSchedule,
  getAdminUserByEmail,
  createFixedTurns,
  getReservation,
  updateReservation,
  deleteReservation
} from '../controllers/reservationController';

const router = Router();

router.get('/', passport.authenticate('jwt', { session: false }), listReservations);
router.get('/admin/schedule', passport.authenticate('jwt', { session: false }), getAdminSchedule);
router.get('/admin/user-by-email', passport.authenticate('jwt', { session: false }), getAdminUserByEmail);
router.post('/admin/fixed-turns', passport.authenticate('jwt', { session: false }), createFixedTurns);
router.post('/', passport.authenticate('jwt', { session: false }), createReservation);
router.get('/:id', passport.authenticate('jwt', { session: false }), getReservation);
router.put('/:id', passport.authenticate('jwt', { session: false }), updateReservation);
router.delete('/:id', passport.authenticate('jwt', { session: false }), deleteReservation);

export default router;
