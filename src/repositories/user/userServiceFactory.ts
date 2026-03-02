import { IUserRepository } from '../../domain/user/UserRepository';
import { UserRepositorySQL } from './UserRepositorySQL'
import { QueryRunner } from '../../infrastructure/db/adapter';

export function userServiceFactory(repo: IUserRepository) {
    return {
        getById: (id: number) => repo.getById(id),
        getByEmail: (email: string) => repo.getByEmail(email),
        getByProvider: (provider: string, providerUserId: string) => repo.getByProvider(provider, providerUserId),
        linkExternalAuth: (userId: number, provider: string, providerUserId: string) => repo.linkExternalAuth(userId, provider, providerUserId),
        createFromGoogleProfile: (gID: string, name: string, email: string) => repo.createFromGoogleProfile(gID, name, email),
        createWithLocalAuth: (name: string, email: string, phone: string, hash: string, salt: string) => repo.createWithLocalAuth(name, email, phone, hash, salt),
    }
}