import 'dotenv/config'
import express from 'express'
import cookieParser from 'cookie-parser'
import passport from 'passport'
import { configurePassport } from './config/passport'
import authRouter from './presentation/routes/authRouter';
import availabilityRouter from './presentation/routes/availabilityRouter';
import fieldRouter from './presentation/routes/fieldRouter';
import fieldTypeRouter from './presentation/routes/fieldTypeRouter';
import fieldTypeDurationPriceRouter from './presentation/routes/fieldTypeDurationPriceRouter';
import reservationRouter from './presentation/routes/reservationRouter';
import pricingRuleRouter from './presentation/routes/pricingRuleRouter';
import paymentRouter from './presentation/routes/paymentRouter';
import tenantRouter from './presentation/routes/tenantRouter';
import metricsRouter from './presentation/routes/metricsRouter';
import { openDbConnection, closeDbConnection } from './middlewares/db'
import { resolveTenant } from './middlewares/resolveTenant'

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

// MercadoPago webhook explicitly mounted BEFORE tenant resolution middlewares
import { handleMercadoPagoWebhook } from './presentation/controllers/paymentController';
app.post('/payment/webhook/:tenant', handleMercadoPagoWebhook);

// Google OAuth callback mounted BEFORE tenant resolution because Google
// redirects to a fixed URL — the tenant is carried in the OAuth `state` param.
import { handleGoogleCallback } from './presentation/controllers/authController';
app.get('/auth/google/callback', handleGoogleCallback);

// MercadoPago OAuth callback: same reasoning — MP redirects to a fixed URL,
// the tenant travels in a signed `state` param.
import { handleMercadoPagoOAuthCallback } from './presentation/controllers/mercadoPagoOAuthController';
app.get('/payment/mp/oauth/callback', handleMercadoPagoOAuthCallback);

app.use(resolveTenant);
app.use(openDbConnection);

app.use(passport.initialize());
configurePassport(passport);


app.use('/auth', authRouter);
app.use('/availability', availabilityRouter);
app.use('/field', fieldRouter);
app.use('/field-type', fieldTypeRouter);
app.use('/field-type-duration-price', fieldTypeDurationPriceRouter);
app.use('/reservation', reservationRouter);
app.use('/pricing-rule', pricingRuleRouter);
app.use('/payment', paymentRouter);
app.use('/tenant', tenantRouter);
app.use('/metrics', metricsRouter);

app.use(closeDbConnection);

export { app };
