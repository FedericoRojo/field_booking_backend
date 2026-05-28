import {Router} from 'express';
import passport from 'passport';
import {callbackGoogle, register, login, forgotPassword, resetPassword} from '../controllers/authController';

const router = Router();

// ── Local auth ───────────────────────────────────────────────────────
router.post('/register', register);
router.post('/login', login);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);

// ── Google OAuth ─────────────────────────────────────────────────────
router.get( '/google', passport.authenticate('google', {scope: ['email', 'profile'] }));
router.get( '/google/callback', 
            passport.authenticate('google', {session: false, failureRedirect: '/login'} ), 
            callbackGoogle);

export default router;