import { PaymentProviderEnum, TenantPaymentProviderConfig } from '../../domain/models/models';
import { IPaymentProvider } from '../../domain/payment/IPaymentProvider';
import { MercadoPagoProvider } from './MercadoPagoProvider';
import {
  buildAuthorizationUrl as mpBuildAuthorizationUrl,
  exchangeCodeForTokens as mpExchangeCodeForTokens,
  refreshAccessToken as mpRefreshAccessToken,
  MercadoPagoOAuthTokens,
} from './mercadoPagoOAuth';

/**
 * The single place that knows which payment gateways exist and how to build them.
 * Everything else (serviceLocator, webhook handler, OAuth controller, token
 * refresh) goes through here, so adding a gateway is: implement IPaymentProvider,
 * add an entry below, extend PaymentProviderEnum and payment_provider_enum.
 */

/** OAuth tokens as the app stores them, independent of any gateway's field names. */
export interface ProviderOAuthTokens {
  access_token: string;
  refresh_token: string | null;
  /** Seconds until access_token expires. */
  expires_in: number;
  /** Gateway-side account/seller id. */
  account_id: string | null;
  public_key: string | null;
  live_mode: boolean;
}

export interface ProviderOAuthStrategy {
  /** Authorization URL the tenant admin's browser is sent to. */
  buildAuthorizationUrl(state: string): string;
  /** Exchanges the callback's authorization code for the seller's tokens. */
  exchangeCodeForTokens(code: string): Promise<ProviderOAuthTokens>;
  /**
   * Refreshes an expiring access token.
   * ⚠️ Gateways may rotate the refresh token on every refresh (MercadoPago does),
   * so callers must persist both tokens atomically.
   */
  refreshAccessToken(refreshToken: string): Promise<ProviderOAuthTokens>;
}

export interface PaymentProviderDefinition {
  /** Name shown in the admin panel. */
  displayName: string;
  /** Builds a client for this gateway from a tenant's stored credentials. */
  create(config: TenantPaymentProviderConfig, tenant: string): IPaymentProvider;
  /** Absent for gateways configured with a static token instead of OAuth. */
  oauth?: ProviderOAuthStrategy;
}

function fromMercadoPagoTokens(tokens: MercadoPagoOAuthTokens): ProviderOAuthTokens {
  return {
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
    expires_in: tokens.expires_in,
    account_id: tokens.user_id,
    public_key: tokens.public_key,
    live_mode: tokens.live_mode,
  };
}

export const PAYMENT_PROVIDERS: Record<PaymentProviderEnum, PaymentProviderDefinition> = {
  [PaymentProviderEnum.MERCADO_PAGO]: {
    displayName: 'Mercado Pago',
    create: (config, tenant) =>
      new MercadoPagoProvider({
        accessToken: config.access_token as string,
        frontendUrl: config.frontend_url,
        backendUrl: config.backend_url,
        tenant,
      }),
    oauth: {
      buildAuthorizationUrl: mpBuildAuthorizationUrl,
      exchangeCodeForTokens: async (code) => fromMercadoPagoTokens(await mpExchangeCodeForTokens(code)),
      refreshAccessToken: async (refreshToken) => fromMercadoPagoTokens(await mpRefreshAccessToken(refreshToken)),
    },
  },
};

/** All gateways the app supports, for the admin panel to list. */
export const SUPPORTED_PAYMENT_PROVIDERS = Object.keys(PAYMENT_PROVIDERS) as PaymentProviderEnum[];

export function isSupportedPaymentProvider(value: unknown): value is PaymentProviderEnum {
  return typeof value === 'string' && value in PAYMENT_PROVIDERS;
}

export function getPaymentProviderDefinition(provider: PaymentProviderEnum): PaymentProviderDefinition {
  const definition = PAYMENT_PROVIDERS[provider];
  if (!definition) {
    throw new Error(`Unsupported payment provider: "${provider}"`);
  }
  return definition;
}

/**
 * Builds the payment client for a tenant's configuration, or null when the
 * tenant can't take online payments (no config, gateway not active, or no
 * credentials stored). Callers already handle null by rejecting online payments.
 */
export function createPaymentProvider(
  config: TenantPaymentProviderConfig | null,
  tenant: string,
): IPaymentProvider | null {
  if (!config || !config.is_active) return null;

  if (!isSupportedPaymentProvider(config.provider)) {
    console.warn(`[PaymentProvider] Tenant "${tenant}" is configured with unknown provider "${config.provider}".`);
    return null;
  }

  if (!config.access_token) {
    console.warn(`[PaymentProvider] Tenant "${tenant}" has provider "${config.provider}" active but no access token stored.`);
    return null;
  }

  return getPaymentProviderDefinition(config.provider).create(config, tenant);
}
