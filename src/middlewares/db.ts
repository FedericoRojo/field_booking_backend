import { RequestHandler } from 'express';
import { pool } from '../infrastructure/db';
import { createServiceLocator } from '../infrastructure/serviceLocator';
import { TenantPaymentConfig } from '../domain/models/models';
import { decrypt } from '../utils/crypto';

const TENANT_NAME_REGEX = /^[a-z0-9_]{1,63}$/;

/** Columns in TenantPaymentConfig that are stored encrypted in the DB. */
const ENCRYPTED_COLUMNS = ['mp_access_token', 'mp_webhook_secret'] as const;

function quotePgIdentifier(identifier: string): string {
    return `"${identifier.replace(/"/g, '""')}"`;
}

/**
 * Decrypts the sensitive fields of a raw TenantPaymentConfig row read from the database.
 */
function decryptPaymentConfig(row: any): TenantPaymentConfig {
    const decrypted = { ...row };
    for (const col of ENCRYPTED_COLUMNS) {
        if (decrypted[col]) {
            decrypted[col] = decrypt(decrypted[col]);
        }
    }
    return decrypted as TenantPaymentConfig;
}


export const openDbConnection: RequestHandler = async (req, res, next) => {
    const client = await pool.connect();
    try {
        const tenant = String(res.locals.tenant || '').trim().toLowerCase();
        if (!TENANT_NAME_REGEX.test(tenant)) {
            throw new Error('Invalid tenant for database schema resolution');
        }

        await client.query(`SET search_path TO ${quotePgIdentifier(tenant)}, public`);

        let tenantPaymentConfig: TenantPaymentConfig | null = null;
        try {
            const configResult = await client.query('SELECT * FROM "TenantPaymentConfig" LIMIT 1');
            tenantPaymentConfig = configResult.rows[0]
                ? decryptPaymentConfig(configResult.rows[0])
                : null;
        } catch (configErr) {
            // Table may not exist yet — treat as no config
            console.warn(`[DB] Could not read TenantPaymentConfig for tenant "${tenant}":`, configErr);
        }

        res.locals.dbClient = client;
        res.locals.services = createServiceLocator(client, 'pg', tenantPaymentConfig, tenant);

        const releaseClient = () => {
            if (res.locals.dbReleased) return;
            res.locals.dbReleased = true;
            client.release();
        };

        res.on('finish', releaseClient);
        res.on('close', releaseClient);

        next();
    } catch (err) {
        client.release();
        next(err)
    }

}

export const closeDbConnection: RequestHandler = async (req, res, next) => {
    if (res.locals.dbClient && !res.locals.dbReleased) {
        res.locals.dbReleased = true;
        res.locals.dbClient.release();
    }
    next();
}