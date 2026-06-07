import { ITenantProfileRepository } from '../../domain/tenantProfile/ITenantProfileRepository';

export function tenantProfileServiceFactory(
  repo: ITenantProfileRepository,
): ITenantProfileRepository {
  return repo;
}
