import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import { PassportStatic } from 'passport';

export function configureGoogleStrategy(passport: PassportStatic) {
    passport.use(
        new GoogleStrategy(
            {
                clientID: process.env.GOOGLE_CLIENT_ID!,
                clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
                callbackURL: process.env.GOOGLE_CALLBACK_URL!,
                passReqToCallback: true,
            },
            async (req, accessToken, refreshToken, profile, done) => {
                try {
                    if (!req.res) {
                        return done(new Error('No response object found on request'), false);
                    }

                    const userService = req.res.locals.services.userService;
                    const email = profile.emails?.[0]?.value;
                    const name = profile.displayName;
                    const providerUserId = profile.id; // Google's unique user ID

                    if (!email) {
                        return done(null, false);
                    }

                    const existingByProvider = await findExistingUserByProvider(userService, providerUserId);
                    if (existingByProvider) {
                        return done(null, existingByProvider);
                    }

                    const linkedUser = await linkAccountIfEmailExists(userService, email, providerUserId);
                    if (linkedUser) {
                        return done(null, linkedUser);
                    }

                    const newUser = await createNewUserFromGoogle(userService, providerUserId, name, email);
                    if (!newUser) {
                        return done(new Error('Failed to create user from Google profile'), false);
                    }

                    return done(null, newUser);
                } catch (err) {
                    return done(err as Error, false);
                }
            }
        )
    );
}

// 1. Try to find an existing user linked to this Google account
async function findExistingUserByProvider(userService: any, providerUserId: string) {
    return await userService.getByProvider('google', providerUserId);
}

// 2. Try to find an existing user by email (link their account)
async function linkAccountIfEmailExists(userService: any, email: string, providerUserId: string) {
    const existingByEmail = await userService.getByEmail(email);
    if (existingByEmail) {
        if (existingByEmail.role_id === 'ADMIN') {
            throw new Error('Cannot authenticate as admin via Google');
        }
        // Link this Google identity to the existing local account
        await userService.linkExternalAuth(existingByEmail.id, 'google', providerUserId);
        // Return the base user without local auth details
        const { localAuth, ...safeUser } = existingByEmail;
        return safeUser;
    }
    return null;
}

// 3. Brand new user — create from Google profile (no phone required)
async function createNewUserFromGoogle(userService: any, providerUserId: string, name: string, email: string) {
    return await userService.createFromGoogleProfile(providerUserId, name, email);
}