import {Router} from 'express';
import passport from 'passport';
import {register, login, forgotPassword, resetPassword, getMe, logout, updateProfile} from '../controllers/authController';

const router = Router();

// ── Local auth ───────────────────────────────────────────────────────
router.post('/register', register);
router.post('/login', login);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);

// ── Google OAuth ─────────────────────────────────────────────────────
// Step 1: Redirect user to Google's consent screen
// Passes the resolved tenant in the OAuth `state` parameter so it survives
// the redirect back from Google (where hostname-based resolution won't work).
router.get('/google', (req, res, next) => {
    passport.authenticate('google', {
        scope: ['profile', 'email'],
        session: false,
        state: res.locals.tenant,
    })(req, res, next);
});

// Step 2 (callback) is mounted separately in index.ts BEFORE resolveTenant,
// because Google always redirects to a fixed URL regardless of the originating tenant.

// ── Session ──────────────────────────────────────────────────────────
router.get('/me', passport.authenticate('jwt', { session: false }), getMe);
router.patch('/me', passport.authenticate('jwt', { session: false }), updateProfile);
router.post('/logout', logout);

export default router;