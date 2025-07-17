import {User, UserWithLocalAuth} from '../../domain/models/models';

export interface IUserService {
    getById(id: number): Promise<User | null>;
    getByEmail(email: string): Promise<UserWithLocalAuth | null>;
    getByProvider(provider: string, id: string): Promise<User | null>;
    createFromGoogleProfile(googleID: string, name: string, email: string): Promise<User | null>;
}