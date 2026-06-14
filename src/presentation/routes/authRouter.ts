import {Router} from 'express';
import passport from 'passport';
import {register, login, forgotPassword, resetPassword, getMe, logout, updateProfile} from '../controllers/authController';

const router = Router();

// ── Local auth ───────────────────────────────────────────────────────
router.post('/register', register);
router.post('/login', login);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);

// ── Session ──────────────────────────────────────────────────────────
router.get('/me', passport.authenticate('jwt', { session: false }), getMe);
router.patch('/me', passport.authenticate('jwt', { session: false }), updateProfile);
router.post('/logout', logout);

export default router;