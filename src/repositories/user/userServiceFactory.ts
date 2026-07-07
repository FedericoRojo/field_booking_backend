import { IUserRepository } from '../../domain/user/UserRepository';
import { UserRepositorySQL } from './UserRepositorySQL'
import { QueryRunner } from '../../infrastructure/db/adapter';

export function userServiceFactory(repo: IUserRepository) {
    return {
        getById: (id: number) => repo.getById(id),
        getByEmail: (email: string) => repo.getByEmail(email),
        getByPhone: (phone: string) => repo.getByPhone(phone),
        getByProvider: (provider: string, providerUserId: string) => repo.getByProvider(provider, providerUserId),
        linkExternalAuth: (userId: number, provider: string, providerUserId: string) => repo.linkExternalAuth(userId, provider, providerUserId),
        claimUserWithLocalAuth: (userId: number, name: string, email: string, phone: string, hash: string, salt: string) =>
            repo.claimUserWithLocalAuth(userId, name, email, phone, hash, salt),
        listLinkedAuthProviders: (userId: number) => repo.listLinkedAuthProviders(userId),
        createFromGoogleProfile: (gID: string, name: string, email: string) => repo.createFromGoogleProfile(gID, name, email),
        createWithLocalAuth: (name: string, email: string, phone: string, hash: string, salt: string) => repo.createWithLocalAuth(name, email, phone, hash, salt),
        updateLocalPassword: (userId: number, hash: string, salt: string) => repo.updateLocalPassword(userId, hash, salt),
        updateProfile: (userId: number, data: { name: string; phone: string }) => repo.updateProfile(userId, data),
    }
}