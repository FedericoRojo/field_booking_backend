import { PassportStatic } from 'passport';
import { configureJwtStrategy } from './strategies/jwtStrategy';
import { configureGoogleStrategy } from './strategies/googleStrategy';

export function configurePassport(passport: PassportStatic){
    configureJwtStrategy(passport);
    configureGoogleStrategy(passport);
}