import { Request, Response, NextFunction } from "express";
import { ServiceLocator } from "../../infrastructure/serviceLocator";

export const getPublicConfig = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const services = res.locals.services as ServiceLocator;
    const config = await services.tenantPaymentConfigService.getConfig();
    
    if (!config) {
      // Default to 50% if not found, to keep frontend safe
      return res.json({ deposit_percentage: 50, is_active: false });
    }

    res.json({
      deposit_percentage: config.deposit_percentage,
      is_active: config.is_active,
    });
  } catch (error) {
    next(error);
  }
};
