import { ITenantPaymentConfigRepository } from '../../domain/tenantPaymentConfig/ITenantPaymentConfigRepository';

export function tenantPaymentConfigServiceFactory(
  repo: ITenantPaymentConfigRepository,
): ITenantPaymentConfigRepository {
  return repo;
}
