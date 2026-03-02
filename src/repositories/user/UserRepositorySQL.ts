import {User, UserWithLocalAuth} from '../../domain/models/models';
import { IUserRepository } from '../../domain/user/UserRepository';
import { QueryRunner } from '../../infrastructure/db/adapter';

export class UserRepositorySQL implements IUserRepository {
    constructor(private db: QueryRunner){}

    async getById(id: number): Promise<User | null> {
        const { rows } = await this.db.query('SELECT * FROM "User" WHERE id = $1', [id]);
        return rows[0] ?? null;
    }

    async getByEmail(email: string): Promise<UserWithLocalAuth | null> {
        const { rows } = await this.db.query(
            `SELECT u.*,
                    la.id AS la_id, la.user_id AS la_user_id,
                    la.password_hash AS la_password_hash,
                    la.password_salt AS la_password_salt,
                    la.created_at   AS la_created_at
             FROM "User" u
             LEFT JOIN "LocalAuth" la ON la.user_id = u.id
             WHERE u.email = $1`,
            [email]
        );
        if (!rows[0]) return null;

        const row = rows[0];
        const user: UserWithLocalAuth = {
            id: row.id,
            role_id: row.role_id,
            name: row.name,
            phone: row.phone,
            email: row.email,
            is_reliable: row.is_reliable,
            created_at: row.created_at,
        };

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

    async getByProvider(provider: string, providerUserId: string): Promise<User | null> {
        const { rows } = await this.db.query(
            `SELECT u.* FROM "User" u
             JOIN "ExternalAuth" ea ON ea.user_id = u.id
             JOIN "AuthProvider" ap ON ap.id = ea.provider_id
             WHERE ap.name = $1 AND ea.provider_user_id = $2`,
            [provider, providerUserId]
        );
        return rows[0] ?? null;
    }

    async linkExternalAuth(userId: number, provider: string, providerUserId: string): Promise<void> {
        const providerResult = await this.db.query(
            `INSERT INTO "AuthProvider"(name) VALUES ($1)
             ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
             RETURNING id`,
            [provider]
        );
        const providerId: number = providerResult.rows[0].id;

        await this.db.query(
            `INSERT INTO "ExternalAuth"(user_id, provider_id, provider_user_id)
             VALUES ($1, $2, $3)
             ON CONFLICT (user_id, provider_id)
             DO UPDATE SET provider_user_id = EXCLUDED.provider_user_id`,
            [userId, providerId, providerUserId]
        );
    }

    async createFromGoogleProfile(googleID: string, name: string, email: string): Promise<User | null> {
        // 1. Create the base user (default role BASIC)
        const userResult = await this.db.query(
            `INSERT INTO "User"(role_id, name, email) VALUES ('BASIC', $1, $2) RETURNING *`,
            [name, email]
        );
        const user: User = userResult.rows[0];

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
        // 1. Create the base user (default role BASIC)
        const userResult = await this.db.query(
            `INSERT INTO "User"(role_id, name, email, phone) VALUES ('BASIC', $1, $2, $3) RETURNING *`,
            [name, email, phone]
        );
        const user: User = userResult.rows[0];

        // 2. Create the LocalAuth record
        await this.db.query(
            `INSERT INTO "LocalAuth"(user_id, password_hash, password_salt)
             VALUES ($1, $2, $3)`,
            [user.id, passwordHash, passwordSalt]
        );

        return user;
    }
}
