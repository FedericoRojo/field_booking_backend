import {Strategy as GoogleStrategy, Profile, VerifyCallback} from 'passport-google-oauth20';
import {PassportStatic} from 'passport';
import {Request} from 'express';
import { normalizeEmail } from '../../utils/identity';

export function configureGoogleStrategy(passport: PassportStatic){
    const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
    const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
    const CALLBACK_URL = process.env.GOOGLE_CALLBACK_URL;

    if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !CALLBACK_URL) {
        throw new Error(
            'Missing Google OAuth env vars: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALLBACK_URL'
        );
    }

    passport.use(
        new GoogleStrategy(
            {
                clientID: GOOGLE_CLIENT_ID,
                clientSecret: GOOGLE_CLIENT_SECRET,
                callbackURL: CALLBACK_URL,
                passReqToCallback: true
            },
            async( req: Request, accessToken: string, refreshToken: string,
                   params: any, profile: Profile, done: VerifyCallback) => {
                try{
                    const userService = (req.res as any).locals.services.userService;

                    // 1. Check if this Google account is already linked
                    let user = await userService.getByProvider('google', profile.id);
                    if (user) return done(null, user);

                    // 2. Check if a user with this email already exists
                    const email = profile.emails?.[0]?.value;
                    if (!email) return done(new Error('Google profile has no email'), false);
                    const normalizedEmail = normalizeEmail(email);

                    const existingUser = await userService.getByEmail(normalizedEmail);
                    if (existingUser) {
                        // User exists (e.g. registered via local auth) — link Google account
                        await userService.linkExternalAuth(existingUser.id, 'google', profile.id);
                        return done(null, existingUser);
                    }

                    // 3. Brand-new user — create User + ExternalAuth
                    user = await userService.createFromGoogleProfile(
                        profile.id,
                        profile.displayName,
                        normalizedEmail
                    );

                    return done(null, user!);
                    
                }catch(err){
                    return done(err, false);
                }
            }
        )
    )
}