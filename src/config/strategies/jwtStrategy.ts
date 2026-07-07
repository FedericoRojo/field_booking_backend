import { Strategy as JwtStrategy, StrategyOptions } from 'passport-jwt';
import { PassportStatic } from 'passport';
import fs from 'fs';
import path from 'path';

const pathToKey = path.join(__dirname, '../../../keys/id_rsa_pub.pem');
const PUB_KEY: string = fs.readFileSync(pathToKey, 'utf8')

function normalizeTenant(input: unknown): string {
    return String(input || '').trim().toLowerCase().replace(/-/g, '_');
}

function cookieExtractor(req: any): string | null {
    return req?.cookies?.auth_token ?? null;
}




export function configureJwtStrategy(passport: PassportStatic) {

    const options: StrategyOptions = {
        jwtFromRequest: cookieExtractor,
        secretOrKey: PUB_KEY,
        algorithms: ['RS256'],
        passReqToCallback: true
    };

    passport.use(
        new JwtStrategy(options, async (req, jwt_payload, done) => {
            try {
                const requestTenant = normalizeTenant(req.res?.locals?.tenant);
                const tokenTenant = normalizeTenant(jwt_payload?.tenant);

                if (!requestTenant || !tokenTenant || tokenTenant !== requestTenant) {
                    return done(null, false);
                }

                if (!req.res) {
                    return done(new Error('No response object found on request'), false);
                }
                const userService = req.res.locals.services.userService;
                const user = await userService.getById(jwt_payload.sub)

                if (user) return done(null, user);
                else return done(null, false)
            } catch (err) {
                return done(err, false)
            }
        })
    );

}