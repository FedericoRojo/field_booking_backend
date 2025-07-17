import {Request, Response, NextFunction} from 'express';
import {pool} from '../infrastructure/db';
import { userServiceFactory } from '../repositories/user/userServiceFactory';
import { createServiceLocator, ServiceLocator } from '../infrastructure/serviceLocator';

declare module 'express' {
    interface Locals {
        tenant: string;
        dbClient: any;
        services: ServiceLocator;
    }
}

export async function openDbConnection(req: Request, res: Response, next: NextFunction) {
    try{
        const tenant = res.locals.tenant as string;
        
        const client = await pool.connect();

        await client.query(`SET search_path TO ${tenant}, public`);

        res.locals.dbClient = client;
        res.locals.userService = createServiceLocator(client);

        next();
    }catch(err){
        next(err)
    }

}

export function closeDbConnection(req: Request, res: Response, next: NextFunction){
    res.locals.dbClient.release();
    next();
}