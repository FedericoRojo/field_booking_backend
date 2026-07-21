import 'dotenv/config'
import express from 'express'
import cookieParser from 'cookie-parser'
import noTenantResolvedRouter from './presentation/routes/noTenantResolvedRouter';
import tenantResolvedRouter from './presentation/routes/tenantResolvedRouter';

const app = express();

const allowedOrigins = process.env.CORS_ORIGIN
	? process.env.CORS_ORIGIN.split(',').map(origin => origin.trim()).filter(Boolean)
	: ['http://localhost:3000', 'http://localhost:5173'];


app.use((req, res, next) => {
	const origin = req.headers.origin;

	if (origin && allowedOrigins.includes(origin)) {
		res.header('Access-Control-Allow-Origin', origin);
	}

	res.header('Vary', 'Origin');
	res.header('Access-Control-Allow-Credentials', 'true');
	res.header('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
	res.header('Access-Control-Allow-Headers', 'Content-Type, X-Tenant-Id');

	if (req.method === 'OPTIONS') {
		res.sendStatus(204);
		return;
	}

	next();
});

app.use(cookieParser());

app.use(express.json({
	verify: (req, _res, buf) => {
		(req as any).rawBody = Buffer.from(buf);
	},
}));

// Routes that must be reachable without hostname-based tenant resolution
// (webhook + OAuth callbacks — see noTenantResolvedRouter.ts for why).
app.use(noTenantResolvedRouter);

// All other routes: resolved by tenant hostname, scoped DB connection, auth.
app.use(tenantResolvedRouter);

export { app };
