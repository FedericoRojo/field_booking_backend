import { IUserService } from './userService'
import { userServiceSQL } from './userServiceSQL'
import { QueryRunner } from '../../infrastructure/db/adapter';

export function userServiceFactory(db: QueryRunner): IUserService {
    return {
        getById(id){
            return userServiceSQL.getById(db, id);
        },
        getByEmail(email){
            return userServiceSQL.getByEmail(db, email);
        },
        getByProvider(provider, id){
            return userServiceSQL.getByProvider(db, provider, id);
        },
        createFromGoogleProfile(googleID, name, email){
            return userServiceSQL.createFromGoogleProfile(db, googleID, name, email);
        }
    }
}