import {User, UserWithLocalAuth} from '../../domain/models/models';
import { QueryRunner } from '../../infrastructure/db/adapter';

export const userServiceSQL = {
    
    async getById(db: QueryRunner, id: number): Promise<User | null>{
        const {rows} = await db.query('SELECT * FROM "User" WHERE id = $1');
        return rows[0] || null;
    },

    async getByEmail(db: QueryRunner, email: string): Promise<UserWithLocalAuth | null>{
         const {rows} = await db.query('SELECT * FROM "User" WHERE id = $1');
        return rows[0] || null;
    },
    async getByProvider(db: QueryRunner, provider: string, id: string): Promise<User | null>{
        const {rows} = await db.query('SELECT * FROM "User" WHERE id = $1');
        return rows[0] || null;
    },
    async createFromGoogleProfile(db: QueryRunner, googleID: string, name: string, email: string): Promise<User | null>{
        const {rows} = await db.query('SELECT * FROM "User" WHERE id = $1');
        return rows[0] || null;
    }
}
