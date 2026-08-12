import { PaymentProviderEnum, TenantPaymentProviderConfig } from '../models/models';

export type TenantPaymentProviderConfigInput = Partial<
  Omit<TenantPaymentProviderConfig, 'id' | 'provider' | 'created_at' | 'updated_at'>
>;

export interface ITenantPaymentProviderConfigRepository {
  /** The gateway currently taking payments, or null if the tenant has none. */
  getActiveConfig(): Promise<TenantPaymentProviderConfig | null>;

  getConfigByProvider(provider: PaymentProviderEnum): Promise<TenantPaymentProviderConfig | null>;

  /** Every gateway the tenant has configured, active or not. */
  listConfigs(): Promise<TenantPaymentProviderConfig[]>;

  /**
   * Creates or updates the credentials of one gateway. Only the fields present
   * in `config` are written. Passing `is_active: true` deactivates the others,
   * since a tenant charges through exactly one gateway.
   */
  upsertConfig(
    provider: PaymentProviderEnum,
    config: TenantPaymentProviderConfigInput,
  ): Promise<TenantPaymentProviderConfig>;

  /** Makes `provider` the active gateway and deactivates the rest. */
  activateProvider(provider: PaymentProviderEnum): Promise<TenantPaymentProviderConfig | null>;
}
