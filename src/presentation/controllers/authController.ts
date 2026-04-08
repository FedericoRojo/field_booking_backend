import {RequestHandler} from 'express';
import {generateJWT, genPassword, validPassword} from '../../utils/jwt';

function getResolvedTenantOrThrow(locals: any): string {
    const tenant = String(locals?.tenant || '').trim().toLowerCase();
    if (!tenant) {
        throw new Error('Missing resolved tenant in request context');
    }
    return tenant;
}

export const callbackGoogle: RequestHandler = async (req, res, next) => {
    try {
        const tenant = getResolvedTenantOrThrow(res.locals);
        const token = generateJWT({ id: (req.user as any).id, tenant });
        res.json({
            result: req.user,
            token: token.token,
            expiresIn: token.expires,
        });
    } catch (err) {
        next(err);
    }
}

// ── Local register ───────────────────────────────────────────────────
export const register: RequestHandler = async (req, res, next) => {
    try {
        const { name, email, password, phone } = req.body;

        console.log("Registering user:", { name, email, phone });

        if (!name || !email || !password || !phone) {
            res.status(400).json({ error: 'name, email, password and phone are required' });
            return;
        }

        const userService = res.locals.services.userService;

        // Check for duplicate email
        const existing = await userService.getByEmail(email);
        if (existing) {
            res.status(409).json({ error: 'Email already registered' });
            return;
        }

        // Hash password
        const { hash, salt } = await genPassword(password);

        // Create User + LocalAuth
        const user = await userService.createWithLocalAuth(name, email, phone, hash, salt);

        // Issue JWT
        const tenant = getResolvedTenantOrThrow(res.locals);
        const token = generateJWT({ id: user!.id, tenant });

        res.status(201).json({
            result: user,
            token: token.token,
            expiresIn: token.expires,
        });
    } catch (err) {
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

        const user = await userService.getByEmail(email);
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

        // Issue JWT
        const tenant = getResolvedTenantOrThrow(res.locals);
        const token = generateJWT({ id: user.id, tenant });

        // Strip sensitive auth data from response
        const { localAuth, ...safeUser } = user;

        res.json({
            result: safeUser,
            token: token.token,
            expiresIn: token.expires,
        });
    } catch (err) {
        next(err);
    }
};