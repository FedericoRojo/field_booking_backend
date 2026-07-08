import { Strategy as JwtStrategy, StrategyOptions } from 'passport-jwt';
import { PassportStatic } from 'passport';
import fs from 'fs';
import path from 'path';

function getPublicKey(): string {
    const rootPath = path.join(process.cwd(), 'id_rsa_pub.pem');
    const etcSecretsPath = '/etc/secrets/id_rsa_pub.pem';
    const localKeysPath = path.join(__dirname, '../../../keys/id_rsa_pub.pem');

    if (fs.existsSync(rootPath)) {
        return fs.readFileSync(rootPath, 'utf8');
    }
    if (fs.existsSync(etcSecretsPath)) {
        return fs.readFileSync(etcSecretsPath, 'utf8');
    }
    return fs.readFileSync(localKeysPath, 'utf8');
}

const PUB_KEY: string = getPublicKey();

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