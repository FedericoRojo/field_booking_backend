import {Request, Response, NextFunction, RequestHandler} from 'express';
import {pool} from '../infrastructure/db';
import { userServiceFactory } from '../repositories/user/userServiceFactory';
import { createServiceLocator, ServiceLocator } from '../infrastructure/serviceLocator';


export const openDbConnection: RequestHandler = async (req, res, next) => {
    try{
        const tenant = res.locals.tenant;
        
        const client = await pool.connect();

        await client.query(`SET search_path TO ${tenant}, public`);

        res.locals.dbClient = client;
        res.locals.services = createServiceLocator(client, 'pg');

        const releaseClient = () => {
            if (res.locals.dbReleased) return;
            res.locals.dbReleased = true;
            client.release();
        };

        res.on('finish', releaseClient);
        res.on('close', releaseClient);

        next();
    }catch(err){
        next(err)
    }

}

export const closeDbConnection: RequestHandler = async(req, res, next) => {
    if (res.locals.dbClient && !res.locals.dbReleased) {
        res.locals.dbReleased = true;
        res.locals.dbClient.release();
    }
    next();
}