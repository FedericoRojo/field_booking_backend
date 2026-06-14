import { RequestHandler } from 'express';
import { generateJWT, genPassword, validPassword, generateResetToken, verifyResetToken } from '../../utils/jwt';
import { setAuthCookie, clearAuthCookie } from '../../utils/cookieHelper';
import { Resend } from 'resend';
import { normalizeEmail, normalizePhone } from '../../utils/identity';

function getResolvedTenantOrThrow(locals: any): string {
    const tenant = String(locals?.tenant || '').trim().toLowerCase();
    if (!tenant) {
        throw new Error('Missing resolved tenant in request context');
    }
    return tenant;
}

function isUniqueConstraintError(err: unknown): boolean {
    return typeof err === 'object' && err !== null && (err as any).code === '23505';
}

// ── Local register ───────────────────────────────────────────────────
export const register: RequestHandler = async (req, res, next) => {
    try {
        const { name, email, password, phone } = req.body;

        if (!name || !email || !password || !phone) {
            res.status(400).json({ error: 'name, email, password and phone are required' });
            return;
        }

        const normalizedEmail = normalizeEmail(email);

        let normalizedPhone = '';
        try {
            normalizedPhone = normalizePhone(phone);
        } catch {
            res.status(400).json({ error: 'Invalid phone format. Expected 8 to 20 digits.' });
            return;
        }

        const userService = res.locals.services.userService;

        const existing = await userService.getByEmail(normalizedEmail);
        if (existing) {
            res.status(409).json({ error: 'Email already registered' });
            return;
        }

        const { hash, salt } = await genPassword(password);
        const user = await userService.createWithLocalAuth(name, normalizedEmail, normalizedPhone, hash, salt);

        const tenant = getResolvedTenantOrThrow(res.locals);
        const token = generateJWT({ id: user!.id, tenant });

        setAuthCookie(res, token.token);

        res.status(201).json({
            result: user,
        });
    } catch (err) {
        if (isUniqueConstraintError(err)) {
            res.status(409).json({ error: 'Identity already registered' });
            return;
        }
        next(err);
    }
};

// ── Local login ──────────────────────────────────────────────────────
export const login: RequestHandler = async (req, res, next) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            res.status(400).json({ error: 'email and password are required' });
            return;
        }

        const userService = res.locals.services.userService;
        const normalizedEmail = normalizeEmail(email);

        const user = await userService.getByEmail(normalizedEmail);
        if (!user || !user.localAuth) {
            res.status(401).json({ error: 'Invalid email or password' });
            return;
        }

        const isValid = await validPassword(
            password,
            user.localAuth.password_hash,
            user.localAuth.password_salt
        );
        if (!isValid) {
            res.status(401).json({ error: 'Invalid email or password' });
            return;
        }

        const tenant = getResolvedTenantOrThrow(res.locals);
        const token = generateJWT({ id: user.id, tenant });

        setAuthCookie(res, token.token);

        const { localAuth, ...safeUser } = user;

        res.json({
            result: safeUser,
        });
    } catch (err) {
        next(err);
    }
};

// ── Get current authenticated user ──────────────────────────────────
export const getMe: RequestHandler = async (req, res, next) => {
    try {
        if (!req.user) {

            res.status(401).json({ error: 'Not authenticated' });
            return;
        }

        res.json({ result: req.user });
    } catch (err) {
        next(err);
    }
};

// ── Logout (clear cookie) ───────────────────────────────────────────
export const logout: RequestHandler = async (req, res, next) => {
    try {
        clearAuthCookie(res);
        res.json({ message: 'Logged out successfully' });
    } catch (err) {
        next(err);
    }
};

const resend = new Resend(process.env.RESEND_API_KEY || 're_missing_key');

export const forgotPassword: RequestHandler = async (req, res, next) => {
    try {
        const { email } = req.body;
        if (!email) {
            res.status(400).json({ error: 'Email is required' });
            return;
        }

        const normalizedEmail = normalizeEmail(email);
        const userService = res.locals.services.userService;

        const user = await userService.getByEmail(normalizedEmail);

        // We always return a success message to prevent email enumeration
        if (!user || !user.localAuth) {
            res.json({ message: 'If that email address is in our database, we will send you an email to reset your password.' });
            return;
        }

        const token = generateResetToken(user.id, user.email, user.localAuth.password_hash);

        const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
        const resetLink = `${frontendUrl}/reset-password?token=${token}`;
        const fromEmail = process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';

        await resend.emails.send({
            from: `F5 Turnos <${fromEmail}>`,
            to: user.email,
            subject: 'Reset your password',
            html: `
                <h2>Password Reset Request</h2>
                <p>Hello ${user.name},</p>
                <p>We received a request to reset your password. If you didn't make this request, you can safely ignore this email.</p>
                <p>Click the link below to reset your password. This link will expire in 15 minutes.</p>
                <a href="${resetLink}" style="display:inline-block;padding:10px 20px;background-color:#059669;color:white;text-decoration:none;border-radius:8px;font-weight:bold;">Reset Password</a>
                <p><br>Or copy and paste this link into your browser:</p>
                <p>${resetLink}</p>
            `
        });

        res.json({ message: 'If that email address is in our database, we will send you an email to reset your password.' });
    } catch (err) {
        next(err);
    }
};

export const resetPassword: RequestHandler = async (req, res, next) => {
    try {
        const { token, password } = req.body;

        if (!token || !password) {
            res.status(400).json({ error: 'Token and new password are required' });
            return;
        }

        // We decode the token without verifying first to get the user ID
        // Note: verifyResetToken does verify, but we need the user's current hash. 
        // We can use a trick: decode first to get user ID, then fetch user, then verify.
        // Actually jsonwebtoken.decode doesn't need the secret.
        const jwt = require('jsonwebtoken');
        const decoded = jwt.decode(token) as { sub?: number; email?: string; purpose?: string };

        if (!decoded || !decoded.sub || decoded.purpose !== 'password_reset') {
            res.status(400).json({ error: 'Invalid or expired token' });
            return;
        }

        const userService = res.locals.services.userService;
        const user = await userService.getById(decoded.sub);

        // Ensure user exists and has a local auth
        const userWithAuth = user ? await userService.getByEmail(user.email) : null;

        if (!userWithAuth || !userWithAuth.localAuth) {
            res.status(400).json({ error: 'Invalid or expired token' });
            return;
        }

        // Now verify properly with the signature checking
        const verified = verifyResetToken(token, userWithAuth.localAuth.password_hash);
        if (!verified) {
            res.status(400).json({ error: 'Invalid or expired token' });
            return;
        }

        // Token is valid and signature matches (meaning password hasn't been changed since token was generated)
        const { hash, salt } = await genPassword(password);

        await userService.updateLocalPassword(userWithAuth.id, hash, salt);

        res.json({ message: 'Password has been successfully reset' });
    } catch (err) {
        next(err);
    }
};

// ── Update profile (name and phone) ─────────────────────────────────
export const updateProfile: RequestHandler = async (req, res, next) => {
    try {
        if (!req.user) {
            res.status(401).json({ error: 'Not authenticated' });
            return;
        }

        const { name, phone } = req.body;

        if (!name || typeof name !== 'string' || !name.trim()) {
            res.status(400).json({ error: 'El nombre es requerido' });
            return;
        }

        if (!phone || typeof phone !== 'string' || !phone.trim()) {
            res.status(400).json({ error: 'El teléfono es requerido' });
            return;
        }

        let normalizedPhone = '';
        try {
            normalizedPhone = normalizePhone(phone);
        } catch {
            res.status(400).json({ error: 'Formato de teléfono inválido. Se esperan entre 8 y 20 dígitos.' });
            return;
        }

        const userService = res.locals.services.userService;
        const userId = (req.user as any).id;
        const updatedUser = await userService.updateProfile(userId, {
            name: name.trim(),
            phone: normalizedPhone,
        });

        if (!updatedUser) {
            res.status(404).json({ error: 'Usuario no encontrado' });
            return;
        }

        res.json({ result: updatedUser });
    } catch (err) {
        next(err);
    }
};