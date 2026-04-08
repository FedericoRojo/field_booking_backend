import { RequestHandler } from 'express';
import {pool} from '../infrastructure/db';
import { createServiceLocator } from '../infrastructure/serviceLocator';

const TENANT_NAME_REGEX = /^[a-z0-9_]{1,63}$/;

function quotePgIdentifier(identifier: string): string {
    return `"${identifier.replace(/"/g, '""')}"`;
}


export const openDbConnection: RequestHandler = async (req, res, next) => {
    const client = await pool.connect();
    try{
        const tenant = String(res.locals.tenant || '').trim().toLowerCase();
        if (!TENANT_NAME_REGEX.test(tenant)) {
            throw new Error('Invalid tenant for database schema resolution');
        }

        await client.query(`SET search_path TO ${quotePgIdentifier(tenant)}, public`);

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
        client.release();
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