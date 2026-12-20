import type { ClubConfig } from '../../config/env.ts';

const GATEWAY_TIMEOUT_MS = 10_000;

export interface CreateCheckoutInput {
  orderId: number;
  amount: number;
  description: string;
  webhookUrl: string;
  returnUrl: string;
}

export interface CreateCheckoutResult {
  checkoutUrl: string;
  externalId: string;
}

export interface InvoiceStatusResponse {
  invoiceId?: string;
  reference?: string;
  status?: string;
  amount?: number;
  ccy?: number;
  errCode?: string;
  pageUrl?: string;
}

export interface PaymentGateway {
  createCheckout(input: CreateCheckoutInput): Promise<CreateCheckoutResult>;
  getInvoiceStatus(invoiceId: string): Promise<InvoiceStatusResponse>;
}

export function createPaymentGateway(
  config: Pick<ClubConfig, 'paymentApiBaseUrl' | 'paymentApiToken' | 'paymentCurrencyCode'>,
): PaymentGateway {
  const baseUrl = new URL(config.paymentApiBaseUrl);
  if (baseUrl.protocol !== 'https:') throw new Error('Paymock API URL must use HTTPS');

  async function request(path: string, init: RequestInit = {}): Promise<InvoiceStatusResponse> {
    const response = await fetch(new URL(path, baseUrl), {
      ...init,
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      headers: {
        'X-Token': config.paymentApiToken,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
    const result = (await response.json().catch(() => ({}))) as InvoiceStatusResponse;
    if (!response.ok) {
      const errorCode = typeof result.errCode === 'string' ? result.errCode : 'UNKNOWN_ERROR';
      throw new Error(`Paymock API request failed with HTTP ${response.status} (${errorCode})`);
    }
    return result;
  }

  return {
    async createCheckout({ orderId, amount, description, webhookUrl, returnUrl }: CreateCheckoutInput): Promise<CreateCheckoutResult> {
      const minorAmount = amount * 100;
      if (!Number.isSafeInteger(minorAmount) || minorAmount <= 0) {
        throw new Error('Paymock requires a positive integer amount in minor currency units');
      }
      const result = await request('/api/merchant/invoice/create', {
        method: 'POST',
        body: JSON.stringify({
          amount: minorAmount,
          ccy: config.paymentCurrencyCode,
          merchantPaymInfo: {
            reference: `club-payment-${orderId}`,
            destination: description,
          },
          redirectUrl: returnUrl,
          webHookUrl: webhookUrl,
          validity: 900,
          paymentType: 'debit',
        }),
      });
      if (typeof result.pageUrl !== 'string' || typeof result.invoiceId !== 'string') {
        throw new Error('Paymock response did not include a checkout URL and invoice ID');
      }
      const checkoutUrl = new URL(result.pageUrl);
      if (checkoutUrl.protocol !== 'https:' || checkoutUrl.origin !== baseUrl.origin) {
        throw new Error('Paymock returned a checkout URL outside the configured HTTPS origin');
      }
      return { checkoutUrl: checkoutUrl.href, externalId: result.invoiceId };
    },

    async getInvoiceStatus(invoiceId: string): Promise<InvoiceStatusResponse> {
      const url = new URL('/api/merchant/invoice/status', baseUrl);
      url.searchParams.set('invoiceId', invoiceId);
      return request(`${url.pathname}${url.search}`, { method: 'GET' });
    },
  };
}
