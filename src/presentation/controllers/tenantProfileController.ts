import { Request, Response, NextFunction } from 'express';
import { ServiceLocator } from '../../infrastructure/serviceLocator';

/**
 * GET /tenant/profile
 * Endpoint público (sin auth) que devuelve el perfil del tenant activo
 * y su configuración de negocio. No expone credenciales.
 */
export const getTenantProfile = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const services = res.locals.services as ServiceLocator;

    const [profile, businessConfig, paymentConfig] = await Promise.all([
      services.tenantProfileService.getProfile(),
      services.tenantBusinessConfigService.getConfig(),
      services.tenantPaymentConfigService.getConfig()
    ]);

    res.json({ profile, businessConfig, is_active: paymentConfig?.is_active ?? false });
  } catch (err) {
    next(err);
  }
};
