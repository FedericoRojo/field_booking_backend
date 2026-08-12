import { ITenantPaymentProviderConfigRepository } from '../../domain/tenantPaymentProviderConfig/ITenantPaymentProviderConfigRepository';

export function tenantPaymentProviderConfigServiceFactory(
  repo: ITenantPaymentProviderConfigRepository,
): ITenantPaymentProviderConfigRepository {
  return repo;
}
