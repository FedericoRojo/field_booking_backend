import {Request, Response, NextFunction} from 'express';
import {generateJWT} from '../../utils/jwt';

export async function callbackGoogle (req: Request, res: Response) {
    const token = generateJWT({ id: (req.user as any).id })
    res.json({
        result: req.user,
        token: token.token,
        expiresIn: token.expires,
    })
}