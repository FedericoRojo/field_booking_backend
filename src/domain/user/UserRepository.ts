import {User, UserWithLocalAuth} from '../models/models';

export interface IUserRepository {
    getById(id: number): Promise<User | null>;
    getByEmail(email: string): Promise<UserWithLocalAuth | null>;
    getByProvider(provider: string, providerUserId: string): Promise<User | null>;
    linkExternalAuth(userId: number, provider: string, providerUserId: string): Promise<void>;
    createFromGoogleProfile(googleID: string, name: string, email: string): Promise<User | null>;
    createWithLocalAuth(name: string, email: string, phone: string, passwordHash: string, passwordSalt: string): Promise<User | null>;
}