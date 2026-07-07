import {User, UserWithLocalAuth} from '../models/models';

export type LinkedAuthProvider = {
    provider: string;
    provider_user_id: string;
};

export interface IUserRepository {
    getById(id: number): Promise<User | null>;
    getByEmail(email: string): Promise<UserWithLocalAuth | null>;
    getByPhone(phone: string): Promise<User | null>;
    getByProvider(provider: string, providerUserId: string): Promise<User | null>;
    linkExternalAuth(userId: number, provider: string, providerUserId: string): Promise<void>;
    claimUserWithLocalAuth(userId: number, name: string, email: string, phone: string, passwordHash: string, passwordSalt: string): Promise<User | null>;
    listLinkedAuthProviders(userId: number): Promise<LinkedAuthProvider[]>;
    createFromGoogleProfile(googleID: string, name: string, email: string): Promise<User | null>;
    createWithLocalAuth(name: string, email: string, phone: string, passwordHash: string, passwordSalt: string): Promise<User | null>;
    updateLocalPassword(userId: number, passwordHash: string, passwordSalt: string): Promise<void>;
    updateProfile(userId: number, data: { name: string; phone: string }): Promise<User | null>;
}