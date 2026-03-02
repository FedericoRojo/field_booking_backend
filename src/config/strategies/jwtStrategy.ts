import {Strategy as JwtStrategy, ExtractJwt, StrategyOptions } from 'passport-jwt';
import {PassportStatic} from 'passport';
import fs from 'fs';
import path from 'path';

const pathToKey       = path.join(__dirname, '../../../keys/id_rsa_pub.pem');
const PUB_KEY: string = fs.readFileSync(pathToKey, 'utf8')

export function configureJwtStrategy(passport: PassportStatic){
    
    const options: StrategyOptions = {
        jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
        secretOrKey: PUB_KEY,
        algorithms: ['RS256'],
        passReqToCallback: true
    };

    passport.use(
        new JwtStrategy(options, async(req, jwt_payload, done) => {
            try{
                const userService = req.res.locals.services.userService;
                const user = await userService.getById(jwt_payload.sub)
                
                if(user) return done (null, user);
                else return done(null, false)
            }catch(err){
                return done(err, false)
            }
        })
    );
}