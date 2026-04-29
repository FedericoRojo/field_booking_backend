import {Router} from 'express';
import passport from 'passport';
import {callbackGoogle, register, login, getAccountLinks, getAccountLinkStatus} from '../controllers/authController';

const router = Router();

// ── Local auth ───────────────────────────────────────────────────────
router.post('/register', register);
router.post('/login', login);
router.get('/account-links', passport.authenticate('jwt', { session: false }), getAccountLinks);
router.get('/account-link-status', passport.authenticate('jwt', { session: false }), getAccountLinkStatus);

// ── Google OAuth ─────────────────────────────────────────────────────
router.get( '/google', passport.authenticate('google', {scope: ['email', 'profile'] }));
router.get( '/google/callback', 
            passport.authenticate('google', {session: false, failureRedirect: '/login'} ), 
            callbackGoogle);

export default router;