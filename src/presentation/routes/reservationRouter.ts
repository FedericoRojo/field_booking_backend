import { Router } from 'express';
import passport from 'passport';
import { requireAdmin } from '../../middlewares/authorize';
import {
  listReservations,
  createReservation,
  getBookedIntervalsByFieldAndRange,
  getAdminSchedule,
  getAdminUserByEmail,
  createFixedTurns,
  getReservation,
  updateReservation,
  deleteReservation,
  retryPayment,
  createAdminReservation,
  createFixedAdminReservation
} from '../controllers/reservationController';

const router = Router();

router.get('/', passport.authenticate('jwt', { session: false }), listReservations);
router.get('/booked-intervals', passport.authenticate('jwt', { session: false }), getBookedIntervalsByFieldAndRange);
router.get('/admin/schedule', passport.authenticate('jwt', { session: false }), requireAdmin, getAdminSchedule);
router.get('/admin/user-by-email', passport.authenticate('jwt', { session: false }), requireAdmin, getAdminUserByEmail);
router.post('/admin/fixed-turns', passport.authenticate('jwt', { session: false }), requireAdmin, createFixedTurns);
router.post('/admin/reservation', passport.authenticate('jwt', { session: false }), requireAdmin, createAdminReservation);
router.post('/admin/fixed', passport.authenticate('jwt', { session: false }), requireAdmin, createFixedAdminReservation);
router.post('/', passport.authenticate('jwt', { session: false }), createReservation);
router.get('/:id', passport.authenticate('jwt', { session: false }), getReservation);
router.post('/:id/retry-payment', passport.authenticate('jwt', { session: false }), retryPayment);
router.put('/:id', passport.authenticate('jwt', { session: false }), updateReservation);
router.delete('/:id', passport.authenticate('jwt', { session: false }), deleteReservation);

export default router;
