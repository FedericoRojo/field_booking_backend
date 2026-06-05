import { PassportStatic } from 'passport';
import { configureJwtStrategy } from './strategies/jwtStrategy';

export function configurePassport(passport: PassportStatic){
    configureJwtStrategy(passport);
}