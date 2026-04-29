import {RequestHandler} from 'express';
import {generateJWT, genPassword, validPassword} from '../../utils/jwt';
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

        const normalizedEmail = normalizeEmail(email);

        let normalizedPhone = '';
        try {
            normalizedPhone = normalizePhone(phone);
        } catch {
            res.status(400).json({ error: 'Invalid phone format. Expected 8 to 20 digits.' });
            return;
        }

        const userService = res.locals.services.userService;

        // Check for duplicate email
        const existing = await userService.getByEmail(normalizedEmail);
        if (existing) {
            res.status(409).json({ error: 'Email already registered' });
            return;
        }

        // Check for duplicate phone and claim whatsapp-created account when possible
        const userWithPhone = await userService.getByPhone(normalizedPhone);
        const { hash, salt } = await genPassword(password);
        let claimedFromPhone = false;
        let user: any = null;

        if (userWithPhone) {
            const phoneIdentityUser = await userService.getByEmail(userWithPhone.email);
            if (phoneIdentityUser?.localAuth) {
                res.status(409).json({ error: 'Phone already registered' });
                return;
            }

            user = await userService.claimUserWithLocalAuth(
                userWithPhone.id,
                name,
                normalizedEmail,
                hash,
                salt,
            );

            if (!user) {
                res.status(404).json({ error: 'Phone-linked user could not be claimed' });
                return;
            }

            claimedFromPhone = true;
        } else {
            // Create User + LocalAuth
            user = await userService.createWithLocalAuth(name, normalizedEmail, normalizedPhone, hash, salt);
        }

        // Issue JWT
        const tenant = getResolvedTenantOrThrow(res.locals);
        const token = generateJWT({ id: user!.id, tenant });

        res.status(201).json({
            result: user,
            token: token.token,
            expiresIn: token.expires,
            claimedFromPhone,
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

export const getAccountLinks: RequestHandler = async (req, res, next) => {
    try {
        const user = req.user as { id?: number; phone?: string } | undefined;
        if (!user?.id) {
            res.status(401).json({ error: 'Authentication required' });
            return;
        }

        const providers = await res.locals.services.userService.listLinkedAuthProviders(user.id);

        res.json({
            providers,
        });
    } catch (err) {
        next(err);
    }
};

export const getAccountLinkStatus: RequestHandler = async (req, res, next) => {
    try {
        const user = req.user as { id?: number; phone?: string } | undefined;
        if (!user?.id) {
            res.status(401).json({ error: 'Authentication required' });
            return;
        }

        const providers = await res.locals.services.userService.listLinkedAuthProviders(user.id);
        const whatsapp = providers.find((item: { provider: string }) => item.provider === 'whatsapp') || null;

        res.json({
            isWhatsappLinked: Boolean(whatsapp),
            whatsappIdentity: whatsapp ? whatsapp.provider_user_id : null,
            phoneMatchesWhatsappIdentity: Boolean(whatsapp && user.phone && user.phone === whatsapp.provider_user_id),
            linkedProviderCount: providers.length,
        });
    } catch (err) {
        next(err);
    }
};