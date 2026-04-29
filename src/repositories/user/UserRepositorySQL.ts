import {User, UserWithLocalAuth} from '../../domain/models/models';
import { IUserRepository } from '../../domain/user/UserRepository';
import { QueryRunner } from '../../infrastructure/db/adapter';
import { buildWhatsAppProvisionalEmail, normalizeEmail, normalizePhone } from '../../utils/identity';

const WHATSAPP_PROVIDER = 'whatsapp';

export class UserRepositorySQL implements IUserRepository {
    constructor(private db: QueryRunner){}

    private mapUser(row: any): User {
        return {
            id: row.id,
            role_id: row.role_id,
            name: row.name,
            phone: row.phone,
            email: row.email,
            is_reliable: row.is_reliable,
            created_at: row.created_at,
        };
    }

    async getById(id: number): Promise<User | null> {
        const { rows } = await this.db.query('SELECT * FROM "User" WHERE id = $1', [id]);
        return rows[0] ? this.mapUser(rows[0]) : null;
    }

    async getByEmail(email: string): Promise<UserWithLocalAuth | null> {
        const normalizedEmail = normalizeEmail(email);
        const { rows } = await this.db.query(
            `SELECT u.*,
                    la.id AS la_id, la.user_id AS la_user_id,
                    la.password_hash AS la_password_hash,
                    la.password_salt AS la_password_salt,
                    la.created_at   AS la_created_at
             FROM "User" u
             LEFT JOIN "LocalAuth" la ON la.user_id = u.id
             WHERE LOWER(u.email) = LOWER($1)`,
            [normalizedEmail]
        );
        if (!rows[0]) return null;

        const row = rows[0];
        const user: UserWithLocalAuth = this.mapUser(row);

        if (row.la_id) {
            user.localAuth = {
                id: row.la_id,
                user_id: row.la_user_id,
                password_hash: row.la_password_hash,
                password_salt: row.la_password_salt,
                created_at: row.la_created_at,
            };
        }

        return user;
    }

    async getByPhone(phone: string): Promise<User | null> {
        const normalizedPhone = normalizePhone(phone);
        const { rows } = await this.db.query(
            'SELECT * FROM "User" WHERE phone = $1',
            [normalizedPhone],
        );

        return rows[0] ? this.mapUser(rows[0]) : null;
    }

    async getByProvider(provider: string, providerUserId: string): Promise<User | null> {
        const normalizedProvider = normalizeEmail(provider);
        const normalizedProviderUserId = normalizedProvider === WHATSAPP_PROVIDER
            ? normalizePhone(providerUserId)
            : String(providerUserId || '').trim();

        if (!normalizedProviderUserId) {
            return null;
        }

        const { rows } = await this.db.query(
            `SELECT u.* FROM "User" u
             JOIN "ExternalAuth" ea ON ea.user_id = u.id
             JOIN "AuthProvider" ap ON ap.id = ea.provider_id
             WHERE ap.name = $1 AND ea.provider_user_id = $2`,
            [normalizedProvider, normalizedProviderUserId]
        );
        return rows[0] ? this.mapUser(rows[0]) : null;
    }

    async linkExternalAuth(userId: number, provider: string, providerUserId: string): Promise<void> {
        const normalizedProvider = normalizeEmail(provider);
        const normalizedProviderUserId = normalizedProvider === WHATSAPP_PROVIDER
            ? normalizePhone(providerUserId)
            : String(providerUserId || '').trim();

        if (!normalizedProviderUserId) {
            throw new Error('Provider user id is required to link external auth.');
        }

        const providerResult = await this.db.query(
            `INSERT INTO "AuthProvider"(name) VALUES ($1)
             ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
             RETURNING id`,
            [normalizedProvider]
        );
        const providerId: number = providerResult.rows[0].id;

        const existingIdentity = await this.db.query(
            `SELECT user_id
             FROM "ExternalAuth"
             WHERE provider_id = $1 AND provider_user_id = $2
             LIMIT 1`,
            [providerId, normalizedProviderUserId],
        );

        if (existingIdentity.rowCount && existingIdentity.rows[0].user_id !== userId) {
            throw new Error('External auth identity already linked to another user.');
        }

        await this.db.query(
            `INSERT INTO "ExternalAuth"(user_id, provider_id, provider_user_id)
             VALUES ($1, $2, $3)
             ON CONFLICT (user_id, provider_id)
             DO UPDATE SET provider_user_id = EXCLUDED.provider_user_id`,
            [userId, providerId, normalizedProviderUserId]
        );
    }

    async getOrCreateByWhatsAppIdentity(phone: string, displayName?: string): Promise<User> {
        const normalizedPhone = normalizePhone(phone);

        const linkedUser = await this.getByProvider(WHATSAPP_PROVIDER, normalizedPhone);
        if (linkedUser) {
            return linkedUser;
        }

        const userByPhone = await this.getByPhone(normalizedPhone);
        if (userByPhone) {
            await this.linkExternalAuth(userByPhone.id, WHATSAPP_PROVIDER, normalizedPhone);
            return userByPhone;
        }

        const userName = String(displayName || '').trim() || `WhatsApp ${normalizedPhone}`;
        const provisionalEmail = buildWhatsAppProvisionalEmail(normalizedPhone);
        const createdUserResult = await this.db.query(
            `INSERT INTO "User"(role_id, name, email, phone)
             VALUES ('BASIC', $1, $2, $3)
             ON CONFLICT (phone)
             DO UPDATE SET name = "User".name
             RETURNING *`,
            [userName, provisionalEmail, normalizedPhone],
        );

        const createdOrExistingUser = this.mapUser(createdUserResult.rows[0]);

        try {
            await this.linkExternalAuth(createdOrExistingUser.id, WHATSAPP_PROVIDER, normalizedPhone);
        } catch (err) {
            const recovered = await this.getByProvider(WHATSAPP_PROVIDER, normalizedPhone);
            if (recovered) {
                return recovered;
            }
            throw err;
        }

        return createdOrExistingUser;
    }

    async claimUserWithLocalAuth(
        userId: number,
        name: string,
        email: string,
        passwordHash: string,
        passwordSalt: string,
    ): Promise<User | null> {
        const normalizedEmail = normalizeEmail(email);

        try {
            await this.db.query('BEGIN');

            const userResult = await this.db.query(
                `SELECT *
                 FROM "User"
                 WHERE id = $1
                 FOR UPDATE`,
                [userId],
            );

            if (!userResult.rowCount) {
                await this.db.query('ROLLBACK');
                return null;
            }

            const localAuthResult = await this.db.query(
                `SELECT 1
                 FROM "LocalAuth"
                 WHERE user_id = $1
                 LIMIT 1`,
                [userId],
            );

            if (localAuthResult.rowCount) {
                await this.db.query('ROLLBACK');
                throw new Error('User already has local auth.');
            }

            await this.db.query(
                `UPDATE "User"
                 SET name = $1,
                     email = $2
                 WHERE id = $3`,
                [name, normalizedEmail, userId],
            );

            await this.db.query(
                `INSERT INTO "LocalAuth"(user_id, password_hash, password_salt)
                 VALUES ($1, $2, $3)`,
                [userId, passwordHash, passwordSalt],
            );

            await this.db.query('COMMIT');
        } catch (err) {
            await this.db.query('ROLLBACK');
            throw err;
        }

        return this.getById(userId);
    }

    async listLinkedAuthProviders(userId: number): Promise<Array<{ provider: string; provider_user_id: string }>> {
        const { rows } = await this.db.query(
            `SELECT ap.name AS provider,
                    ea.provider_user_id
             FROM "ExternalAuth" ea
             JOIN "AuthProvider" ap ON ap.id = ea.provider_id
             WHERE ea.user_id = $1
             ORDER BY ap.name ASC`,
            [userId],
        );

        return rows;
    }

    async createFromGoogleProfile(googleID: string, name: string, email: string): Promise<User | null> {
        const normalizedEmail = normalizeEmail(email);
        // 1. Create the base user (default role BASIC)
        const userResult = await this.db.query(
            `INSERT INTO "User"(role_id, name, email) VALUES ('BASIC', $1, $2) RETURNING *`,
            [name, normalizedEmail]
        );
        const user: User = this.mapUser(userResult.rows[0]);

        // 2. Upsert the 'google' auth provider and get its id
        const providerResult = await this.db.query(
            `INSERT INTO "AuthProvider"(name) VALUES ('google')
             ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
             RETURNING id`
        );
        const providerId: number = providerResult.rows[0].id;

        // 3. Create the ExternalAuth record
        await this.db.query(
            `INSERT INTO "ExternalAuth"(user_id, provider_id, provider_user_id)
             VALUES ($1, $2, $3)`,
            [user.id, providerId, googleID]
        );

        return user;
    }

    async createWithLocalAuth(
        name: string,
        email: string,
        phone: string,
        passwordHash: string,
        passwordSalt: string
    ): Promise<User | null> {
        const normalizedEmail = normalizeEmail(email);
        const normalizedPhone = normalizePhone(phone);

        // 1. Create the base user (default role BASIC)
        const userResult = await this.db.query(
            `INSERT INTO "User"(role_id, name, email, phone) VALUES ('BASIC', $1, $2, $3) RETURNING *`,
            [name, normalizedEmail, normalizedPhone]
        );
        const user: User = this.mapUser(userResult.rows[0]);

        // 2. Create the LocalAuth record
        await this.db.query(
            `INSERT INTO "LocalAuth"(user_id, password_hash, password_salt)
             VALUES ($1, $2, $3)`,
            [user.id, passwordHash, passwordSalt]
        );

        return user;
    }
}
