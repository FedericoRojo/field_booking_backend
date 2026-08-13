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

    // is_active tells the client whether online payments are available at all —
    // i.e. whether the tenant has any gateway active. Which gateway it is stays private.
    const [profile, businessConfig, activePaymentConfig] = await Promise.all([
      services.tenantProfileService.getProfile(),
      services.tenantBusinessConfigService.getConfig(),
      services.tenantPaymentProviderConfigService.getActiveConfig()
    ]);

    res.json({ profile, businessConfig, is_active: activePaymentConfig?.is_active ?? false });
  } catch (err) {
    next(err);
  }
};

interface UpdateTenantProfileDTO {
  name?: unknown;
  address?: unknown;
  phone?: unknown;
}

interface UpdateTenantBusinessConfigDTO {
  min_booking_anticipation_minutes?: unknown;
  max_booking_anticipation_days?: unknown;
  min_cancellation_hours?: unknown;
  deposit_percentage?: unknown;
}

/** Campo opcional de texto: acepta string o null; rechaza otros tipos. */
const isOptionalText = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

/** Normaliza un campo opcional: null y texto en blanco se guardan como null. */
const emptyToNull = (value: string | null): string | null => {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/** Entero mayor o igual a un mínimo. */
const isIntAtLeast = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min;

/**
 * PUT /tenant/profile (admin)
 * Actualiza los datos públicos editables del complejo. Sólo name/address/phone;
 * timezone, logo_url y frontend_url no se exponen por esta vía.
 */
export const updateTenantProfile = async (
  req: Request<{}, {}, UpdateTenantProfileDTO>,
  res: Response,
  next: NextFunction
) => {
  try {
    const { name, address, phone } = req.body;

    if (typeof name !== 'string' || name.trim() === '') {
      return res.status(400).json({ message: 'El nombre es obligatorio.' });
    }
    if (!isOptionalText(address)) {
      return res.status(400).json({ message: 'La dirección debe ser texto o estar vacía.' });
    }
    if (!isOptionalText(phone)) {
      return res.status(400).json({ message: 'El teléfono debe ser texto o estar vacío.' });
    }

    // updateProfile (y no upsertProfile) porque acá los valores son explícitos:
    // mandar null — o texto vacío — borra el campo.
    const services = res.locals.services as ServiceLocator;
    const updated = await services.tenantProfileService.updateProfile({
      name: name.trim(),
      address: emptyToNull(address),
      phone: emptyToNull(phone),
    });

    return res.json(updated);
  } catch (err) {
    next(err);
  }
};

/**
 * PUT /tenant/business-config (admin)
 * Actualiza las reglas de negocio que gobiernan las reservas. Valida de forma
 * estricta y exige los cuatro campos presentes (el upsert cae a defaults si
 * algún numérico llega undefined, por eso se validan como requeridos).
 */
export const updateTenantBusinessConfig = async (
  req: Request<{}, {}, UpdateTenantBusinessConfigDTO>,
  res: Response,
  next: NextFunction
) => {
  try {
    const {
      min_booking_anticipation_minutes,
      max_booking_anticipation_days,
      min_cancellation_hours,
      deposit_percentage,
    } = req.body;

    if (!isIntAtLeast(min_booking_anticipation_minutes, 0)) {
      return res.status(400).json({
        message: 'La anticipación mínima de reserva debe ser un entero mayor o igual a 0.',
      });
    }
    if (!isIntAtLeast(max_booking_anticipation_days, 1)) {
      return res.status(400).json({
        message: 'La anticipación máxima de reserva debe ser un entero mayor o igual a 1.',
      });
    }
    if (!isIntAtLeast(min_cancellation_hours, 0)) {
      return res.status(400).json({
        message: 'Las horas mínimas de cancelación deben ser un entero mayor o igual a 0.',
      });
    }
    if (
      typeof deposit_percentage !== 'number' ||
      Number.isNaN(deposit_percentage) ||
      deposit_percentage < 0 ||
      deposit_percentage > 100
    ) {
      return res.status(400).json({
        message: 'El porcentaje de seña debe ser un número entre 0 y 100.',
      });
    }

    const services = res.locals.services as ServiceLocator;
    const updated = await services.tenantBusinessConfigService.upsertConfig({
      min_booking_anticipation_minutes,
      max_booking_anticipation_days,
      min_cancellation_hours,
      deposit_percentage,
    });

    return res.json(updated);
  } catch (err) {
    next(err);
  }
};
