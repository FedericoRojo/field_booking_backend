import { Router } from 'express';
import passport from 'passport';
import { configurePassport } from '../../config/passport';
import { openDbConnection, closeDbConnection } from '../../middlewares/db';
import { resolveTenant } from '../../middlewares/resolveTenant';
import authRouter from './authRouter';
import availabilityRouter from './availabilityRouter';
import fieldRouter from './fieldRouter';
import fieldTypeRouter from './fieldTypeRouter';
import fieldTypeDurationPriceRouter from './fieldTypeDurationPriceRouter';
import reservationRouter from './reservationRouter';
import pricingRuleRouter from './pricingRuleRouter';
import paymentRouter from './paymentRouter';
import tenantRouter from './tenantRouter';
import metricsRouter from './metricsRouter';

// Routes mounted here go through tenant resolution (hostname-based) and get
// a DB connection scoped to that tenant's schema before reaching any controller.
const tenantResolvedRouter = Router();

tenantResolvedRouter.use(resolveTenant);
tenantResolvedRouter.use(openDbConnection);

tenantResolvedRouter.use(passport.initialize());
configurePassport(passport);

tenantResolvedRouter.use('/auth', authRouter);
tenantResolvedRouter.use('/availability', availabilityRouter);
tenantResolvedRouter.use('/field', fieldRouter);
tenantResolvedRouter.use('/field-type', fieldTypeRouter);
tenantResolvedRouter.use('/field-type-duration-price', fieldTypeDurationPriceRouter);
tenantResolvedRouter.use('/reservation', reservationRouter);
tenantResolvedRouter.use('/pricing-rule', pricingRuleRouter);
tenantResolvedRouter.use('/payment', paymentRouter);
tenantResolvedRouter.use('/tenant', tenantRouter);
tenantResolvedRouter.use('/metrics', metricsRouter);

tenantResolvedRouter.use(closeDbConnection);

export default tenantResolvedRouter;
