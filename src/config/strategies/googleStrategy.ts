import {Strategy as GoogleStrategy, Profile, VerifyCallback} from 'passport-google-oauth20';
import {PassportStatic} from 'passport';
import {Request, Response} from 'express';


const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID!;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET!;
const CALLBACK_URL = process.env.GOOGLE_CALLBACK_URL!;

export function configureGoogleStrategy(passport: PassportStatic){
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
                    const userService = (req.res as any).locals.userService;
                    let user = await userService.getByProvider('google', profile.id);

                    if(!user){
                        user = await userService.createFromGoogleProfile(
                            profile.id,
                            profile.displayName,
                            profile.emails?.[0].value!
                        );
                    }

                    return done(null, user!);
                    
                }catch(err){
                    return done(err, false);
                }
            }
        )
    )
}