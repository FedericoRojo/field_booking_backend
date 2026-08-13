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

// Postgres reports the violated index/constraint name on 23505 errors, letting us
// tell a phone collision apart from an email collision on the same generic catch.
function getUniqueConstraintField(err: unknown): 'phone' | 'email' | 'unknown' {
    const constraint = typeof err === 'object' && err !== null ? (err as any).constraint : undefined;
    if (constraint === 'ux_user_phone') return 'phone';
    if (constraint === 'ux_user_email_lower' || constraint === 'User_email_key') return 'email';
    return 'unknown';
}

// ── Register helpers ──────────────────────────────────────────────────

type RegisterParams = {
    name: string;
    normalizedEmail: string;
    normalizedPhone: string;
    password: string;
    tenant: string;
};

async function rejectDuplicateLocalAuth(res: any): Promise<void> {
    res.status(409).json({ error: 'Email already registered' });
}

async function rejectDuplicatePhone(res: any): Promise<void> {
    res.status(409).json({ error: 'Phone already registered' });
}

async function createNewAccount(
    res: any,
    userService: any,
    params: RegisterParams,
): Promise<void> {
    const { name, normalizedEmail, normalizedPhone, password, tenant } = params;
    const { hash, salt } = await genPassword(password);
    const user = await userService.createWithLocalAuth(name, normalizedEmail, normalizedPhone, hash, salt);
    const token = generateJWT({ id: user!.id, tenant });
    setAuthCookie(res, token.token);
    res.status(201).json({ result: user });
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
        const tenant = getResolvedTenantOrThrow(res.locals);
        const params: RegisterParams = { name, normalizedEmail, normalizedPhone, password, tenant };

        const existing = await userService.getByEmail(normalizedEmail);

        if (existing) {
            if (existing.role_id === 'ADMIN') {
                res.status(403).json({ error: 'Cannot register using an admin email' });
                return;
            }
            await rejectDuplicateLocalAuth(res);
            return;
        }

        const existingByPhone = await userService.getByPhone(normalizedPhone);
        if (existingByPhone) {
            await rejectDuplicatePhone(res);
            return;
        }

        await createNewAccount(res, userService, params);
    } catch (err) {
        if (isUniqueConstraintError(err)) {
            const field = getUniqueConstraintField(err);
            if (field === 'phone') {
                await rejectDuplicatePhone(res);
                return;
            }
            if (field === 'email') {
                await rejectDuplicateLocalAuth(res);
                return;
            }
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

        const tenantProfile = await res.locals.services.tenantProfileService.getProfile();
        const fallbackFrontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
        const frontendUrl = tenantProfile?.frontend_url || fallbackFrontendUrl;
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

// ── Google OAuth callback (self-contained, mounted BEFORE resolveTenant) ─────
// This handler manages its own DB connection because Google always redirects
// to a fixed URL — the normal resolveTenant middleware can't determine the
// tenant from the hostname alone. Instead, the tenant is carried in the OAuth
// `state` parameter. Follows the same pattern as handleMercadoPagoWebhook.
import { Request, Response, NextFunction } from 'express';
import passport from 'passport';
import { pool } from '../../infrastructure/db';
import { UserRepositorySQL } from '../../repositories/user/UserRepositorySQL';
import { userServiceFactory } from '../../repositories/user/userServiceFactory';
import { TenantProfileRepositorySQL } from '../../repositories/tenantProfile/TenantProfileRepositorySQL';

const TENANT_NAME_REGEX = /^[a-z0-9_]{1,63}$/;

function quotePgIdentifier(identifier: string): string {
    return `"${identifier.replace(/"/g, '""')}"`;
}

export const handleGoogleCallback = async (req: Request, res: Response, next: NextFunction) => {
    const fallbackFrontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    let client: any = null;

    try {
        // 1. Extract and validate tenant from the OAuth `state` parameter
        const tenant = String(req.query.state || '').trim().toLowerCase();
        if (!tenant || !TENANT_NAME_REGEX.test(tenant)) {
            res.redirect(`${fallbackFrontendUrl}/login?error=invalid_tenant`);
            return;
        }

        // 2. Open DB connection and set tenant schema
        client = await pool.connect();
        await client.query(`SET search_path TO ${quotePgIdentifier(tenant)}, public`);

        // 3. Build services manually (same as openDbConnection middleware would)
        const userRepo = new UserRepositorySQL(client);
        const userService = userServiceFactory(userRepo);
        const tenantProfileRepo = new TenantProfileRepositorySQL(client);

        // 4. Make services available for the Google Passport strategy callback
        res.locals.tenant = tenant;
        res.locals.services = { userService };

        // 5. Run passport.authenticate('google') programmatically
        await new Promise<void>((resolve, reject) => {
            passport.authenticate('google', 
                { session: false, failureRedirect: `${fallbackFrontendUrl}/login?error=google_auth_failed` },
                (err: any, user: any) => {
                    if (err) return reject(err);
                    if (!user) {
                        res.redirect(`${fallbackFrontendUrl}/login?error=google_auth_failed`);
                        return resolve();
                    }
                    req.user = user;
                    resolve();
                }
            )(req, res, next);
        });

        // If passport already redirected (failure), stop here
        if (res.headersSent) return;

        // 6. Generate JWT and set auth cookie
        const user = req.user as any;
        const token = generateJWT({ id: user.id, tenant });
        setAuthCookie(res, token.token);

        // 7. Read frontend_url from TenantProfile for the redirect
        const tenantProfile = await tenantProfileRepo.getProfile();
        const frontendUrl = tenantProfile?.frontend_url || fallbackFrontendUrl;

        // 8. Redirect to the tenant's frontend
        res.redirect(`${frontendUrl}/auth/google/success`);
    } catch (err) {
        console.error('[Google OAuth Callback] Error:', err);
        if (!res.headersSent) {
            res.redirect(`${fallbackFrontendUrl}/login?error=google_auth_error`);
        }
    } finally {
        if (client) client.release();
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