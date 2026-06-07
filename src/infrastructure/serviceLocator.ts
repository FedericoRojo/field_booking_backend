import { userServiceFactory } from "../repositories/user/userServiceFactory";
import { UserRepositorySQL } from "../repositories/user/UserRepositorySQL";
import { IFieldTypeRepository } from "../domain/field/FieldTypeRepository";
import { fieldTypeServiceFactory } from "../repositories/field/fieldTypeServiceFactory";
import { IFieldTypeDurationPriceRepository } from "../domain/field/FieldTypeDurationPriceRepository";
import { fieldTypeDurationPriceServiceFactory } from "../repositories/field/fieldTypeDurationPriceServiceFactory";
import { IUserRepository } from "../domain/user/UserRepository";
import { FieldTypeRepositorySQL } from "../repositories/field/FieldTypeRepositorySQL";
import { FieldTypeDurationPriceRepositorySQL } from "../repositories/field/FieldTypeDurationPriceRepositorySQL";
import { IFieldRepository } from "../domain/field/FieldRepository";
import { FieldRepositorySQL } from "../repositories/field/FieldRepositorySQL";
import { fieldServiceFactory } from "../repositories/field/fieldServiceFactory";
import { IAvailabilityRepository } from "../domain/availability/AvailabilityRepository";
import { AvailabilityRepositorySQL } from "../repositories/availability/AvailabilityRepositorySQL";
import { availabilityServiceFactory } from "../repositories/availability/availabilityServiceFactory";
import { ReservationRepositorySQL } from "../repositories/reservation/ReservationRepositorySQL";
import { reservationServiceFactory } from "../repositories/reservation/reservationServiceFactory";
import { IReservationRepository } from "../domain/reservation/ReservationRepository";
import { IPricingRuleRepository } from "../domain/pricingRule/PricingRuleRepository";
import { PricingRuleRepositorySQL } from "../repositories/pricingRule/PricingRuleRepositorySQL";
import { pricingRuleServiceFactory } from "../repositories/pricingRule/pricingRuleServiceFactory";
import { PaymentService, paymentServiceFactory } from "../repositories/payment/paymentServiceFactory";
import { PaymentRepositorySQL } from "../repositories/payment/PaymentRepositorySQL";
import { MercadoPagoProvider } from "./payment/MercadoPagoProvider";
import { ITenantPaymentConfigRepository } from "../domain/tenantPaymentConfig/ITenantPaymentConfigRepository";
import { TenantPaymentConfigRepositorySQL } from "../repositories/tenantPaymentConfig/TenantPaymentConfigRepositorySQL";
import { tenantPaymentConfigServiceFactory } from "../repositories/tenantPaymentConfig/tenantPaymentConfigServiceFactory";
import { TenantPaymentConfig } from "../domain/models/models";
import { IMetricsRepository } from "../domain/metrics/IMetricsRepository";
import { MetricsRepositorySQL } from "../repositories/metrics/MetricsRepositorySQL";
import { metricsServiceFactory } from "../repositories/metrics/metricsServiceFactory";
import { ITenantProfileRepository } from "../domain/tenantProfile/ITenantProfileRepository";
import { TenantProfileRepositorySQL } from "../repositories/tenantProfile/TenantProfileRepositorySQL";
import { tenantProfileServiceFactory } from "../repositories/tenantProfile/tenantProfileServiceFactory";
import { ITenantBusinessConfigRepository } from "../domain/tenantBusinessConfig/ITenantBusinessConfigRepository";
import { TenantBusinessConfigRepositorySQL } from "../repositories/tenantBusinessConfig/TenantBusinessConfigRepositorySQL";
import { tenantBusinessConfigServiceFactory } from "../repositories/tenantBusinessConfig/tenantBusinessConfigServiceFactory";

export type ServiceLocator = {
    userService: IUserRepository
    fieldTypeService: IFieldTypeRepository
    fieldTypeDurationPriceService: IFieldTypeDurationPriceRepository
    fieldService: IFieldRepository
    availabilityService: IAvailabilityRepository
    reservationService: IReservationRepository
    pricingRuleService: IPricingRuleRepository
    paymentService: PaymentService
    tenantPaymentConfigService: ITenantPaymentConfigRepository
    tenantProfileService: ITenantProfileRepository
    tenantBusinessConfigService: ITenantBusinessConfigRepository
    metricsService: IMetricsRepository
}

export function createServiceLocator(
  dbClient: any,
  kind: 'pg' | 'mongo',
  tenantPaymentConfig: TenantPaymentConfig | null,
  tenant: string,
): ServiceLocator {
  if (kind === 'pg') {
    const userRepo = new UserRepositorySQL(dbClient);
    const fieldTypeRepo = new FieldTypeRepositorySQL(dbClient)
    const fieldTypeDurationPriceRepo = new FieldTypeDurationPriceRepositorySQL(dbClient);
    const fieldRepo = new FieldRepositorySQL(dbClient);
    const availabilityRepo = new AvailabilityRepositorySQL(dbClient);
    const reservationRepo = new ReservationRepositorySQL(dbClient);
    const pricingRuleRepo = new PricingRuleRepositorySQL(dbClient);
    const paymentRepo = new PaymentRepositorySQL(dbClient);
    const tenantPaymentConfigRepo = new TenantPaymentConfigRepositorySQL(dbClient);
    const tenantProfileRepo = new TenantProfileRepositorySQL(dbClient);
    const tenantBusinessConfigRepo = new TenantBusinessConfigRepositorySQL(dbClient);
    const metricsRepo = new MetricsRepositorySQL(dbClient);

    // Create MercadoPago provider only if the tenant has payment config
    const paymentProvider = tenantPaymentConfig && tenantPaymentConfig.is_active
      ? new MercadoPagoProvider({
          accessToken: tenantPaymentConfig.mp_access_token,
          frontendUrl: tenantPaymentConfig.frontend_url,
          backendUrl: tenantPaymentConfig.backend_url,
          tenant,
        })
      : null;

    return {
      userService: userServiceFactory(userRepo),
      fieldTypeService: fieldTypeServiceFactory(fieldTypeRepo),
      fieldTypeDurationPriceService: fieldTypeDurationPriceServiceFactory(fieldTypeDurationPriceRepo),
      fieldService: fieldServiceFactory(fieldRepo),
      availabilityService: availabilityServiceFactory(availabilityRepo),
      reservationService: reservationServiceFactory(reservationRepo),
      pricingRuleService: pricingRuleServiceFactory(pricingRuleRepo),
      paymentService: paymentServiceFactory(paymentRepo, paymentProvider as any),
      tenantPaymentConfigService: tenantPaymentConfigServiceFactory(tenantPaymentConfigRepo),
      tenantProfileService: tenantProfileServiceFactory(tenantProfileRepo),
      tenantBusinessConfigService: tenantBusinessConfigServiceFactory(tenantBusinessConfigRepo),
      metricsService: metricsServiceFactory(metricsRepo),
    };
  } else{
    throw new Error('Unsupported database kind')
  }
}