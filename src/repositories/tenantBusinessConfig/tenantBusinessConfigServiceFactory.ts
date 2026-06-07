import { ITenantBusinessConfigRepository } from '../../domain/tenantBusinessConfig/ITenantBusinessConfigRepository';

export function tenantBusinessConfigServiceFactory(
  repo: ITenantBusinessConfigRepository,
): ITenantBusinessConfigRepository {
  return repo;
}
