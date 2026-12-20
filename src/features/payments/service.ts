import type { ClubConfig } from '../../config/env.ts';
import { nowSeconds } from '../../shared/time.ts';
import type { Plan, Subscription } from '../../shared/types.ts';
import type { AccessService } from '../access/service.ts';
import { calculateDiscountedPrice, isPromoCodeUsable, REFERRAL_BONUS_DAYS } from '../promos/math.ts';
import type { PromoRepository } from '../promos/repository.ts';
import type { SubscriptionRepository } from '../subscriptions/repository.ts';
import type { PaymentGateway } from './gateway.ts';
import type { PaymentRepository } from './repository.ts';

const CHECKOUT_REUSE_WINDOW_SECONDS = 600;

export interface StartCheckoutInput {
  telegramId: number | string;
  plan: Plan;
  currentSubscription: Subscription | null;
  origin: string;
}
export interface StartCheckoutResult {
  paymentId: number; checkoutUrl: string; reused: boolean; freeActivated?: boolean; finalPrice: number; promoCode: string | null;
}
export interface PaymentWebhookEvent {
  orderId: number | null; invoiceId: string; providerStatus: string; amountMinor: number; currencyCode: number;
}
export interface PaymentWebhookResult {
  ok: true; action: string; orderId: number | null; telegramId?: string; kickSkipped?: boolean; referrerId?: string;
}

export interface PaymentService {
  startCheckout(input: StartCheckoutInput): Promise<StartCheckoutResult>;
  processWebhookEvent(event: PaymentWebhookEvent): Promise<PaymentWebhookResult>;
}

export interface PaymentServiceDeps {
  repository: Pick<
    PaymentRepository,
    | 'findReusableCheckout' | 'create' | 'findByOrderId' | 'findByExternalId'
    | 'saveCheckoutUrl' | 'markFailed' | 'markManualReview' | 'markFailedByProvider'
    | 'activatePaidPayment' | 'markRefunded'
  >;
  subscriptionRepository: Pick<SubscriptionRepository, 'createPending' | 'findCurrent'>;
  gateway: PaymentGateway;
  accessService: Pick<AccessService, 'deliverAccess' | 'revokeAccess'>;
  promoRepository?: Pick<PromoRepository, 'getUserFlags' | 'findPromoByCode' | 'claimReferralBonus' | 'grantBonusDays'>;
  config: Pick<ClubConfig, 'paymentProvider' | 'paymentCurrency' | 'paymentCurrencyCode'>;
}

const PROVIDER_STATUS_MAP: Record<string, 'paid' | 'failed' | 'refunded'> = {
  success: 'paid',
  failure: 'failed',
  reversed: 'refunded',
  expired: 'failed',
};

export function createPaymentService({
  repository, subscriptionRepository, gateway, accessService, promoRepository, config,
}: PaymentServiceDeps): PaymentService {
  async function resolvePromo(telegramId: number | string, planPrice: number, now: number) {
    if (!promoRepository) return { finalPrice: planPrice, discountAmount: 0, promoCode: null as string | null };
    const flags = await promoRepository.getUserFlags(telegramId);
    if (!flags?.pending_promo_code) return { finalPrice: planPrice, discountAmount: 0, promoCode: null as string | null };
    const promo = await promoRepository.findPromoByCode(flags.pending_promo_code);
    if (!isPromoCodeUsable(promo, now) || !promo) return { finalPrice: planPrice, discountAmount: 0, promoCode: null as string | null };
    const calc = calculateDiscountedPrice(planPrice, promo.percent_off);
    return { finalPrice: calc.finalPrice, discountAmount: calc.discountAmount, promoCode: promo.code };
  }

  return {
    async startCheckout({ telegramId, plan, currentSubscription, origin }: StartCheckoutInput): Promise<StartCheckoutResult> {
      const now = nowSeconds();
      const promo = await resolvePromo(telegramId, plan.price, now);

      if (!promo.promoCode) {
        const reusable = await repository.findReusableCheckout(
          telegramId, plan.id, config.paymentProvider, config.paymentCurrency, now - CHECKOUT_REUSE_WINDOW_SECONDS,
        );
        if (reusable) {
          return { paymentId: reusable.id, checkoutUrl: reusable.checkout_url, reused: true, finalPrice: plan.price, promoCode: null };
        }
      }

      let subscription = currentSubscription;
      if (!subscription || !['active', 'expiring'].includes(subscription.status) || subscription.ends_at <= now) {
        subscription = await subscriptionRepository.createPending(telegramId, plan);
      }
      if (!subscription) throw new Error('Failed to create pending subscription');
      const payment = await repository.create(subscription, telegramId, plan, config.paymentProvider, config.paymentCurrency, {
        amount: promo.finalPrice, promoCode: promo.promoCode, discountAmount: promo.discountAmount,
      });
      if (!payment) throw new Error('Failed to create payment record');

      if (promo.finalPrice === 0) {
        await repository.activatePaidPayment({
          orderId: payment.id, amount: 0, currency: config.paymentCurrency, provider: config.paymentProvider,
        });
        const refreshed = await subscriptionRepository.findCurrent(telegramId);
        if (refreshed) await accessService.deliverAccess(refreshed, telegramId);
        return { paymentId: payment.id, checkoutUrl: '', reused: false, freeActivated: true, finalPrice: 0, promoCode: promo.promoCode };
      }

      try {
        const { checkoutUrl, externalId } = await gateway.createCheckout({
          orderId: payment.id,
          amount: payment.amount,
          description: `${plan.name} · ${plan.duration_days} днів${promo.promoCode ? ` (${promo.promoCode})` : ''}`,
          webhookUrl: `${origin}/payments/webhook`,
          returnUrl: `${origin}/payment-return`,
        });
        await repository.saveCheckoutUrl(payment.id, checkoutUrl, externalId);
        return { paymentId: payment.id, checkoutUrl, reused: false, finalPrice: promo.finalPrice, promoCode: promo.promoCode };
      } catch (error) {
        await repository.markFailed(payment.id);
        throw error;
      }
    },

    async processWebhookEvent(event: PaymentWebhookEvent): Promise<PaymentWebhookResult> {
      const payment = event.orderId
        ? await repository.findByOrderId(event.orderId)
        : await repository.findByExternalId(event.invoiceId);
      if (!payment) return { ok: true, action: 'unknown_order', orderId: event.orderId };
      if (payment.provider !== config.paymentProvider) return { ok: true, action: 'provider_mismatch', orderId: payment.id };
      if (payment.external_id && payment.external_id !== event.invoiceId) return { ok: true, action: 'provider_mismatch', orderId: payment.id };

      const invoice = await gateway.getInvoiceStatus(event.invoiceId);
      if (invoice.invoiceId !== event.invoiceId || invoice.reference !== `club-payment-${payment.id}`) {
        return { ok: true, action: 'invalid_event', orderId: payment.id };
      }
      if (invoice.status !== event.providerStatus) return { ok: true, action: 'stale_event', orderId: payment.id };
      if (invoice.amount !== event.amountMinor || invoice.ccy !== event.currencyCode) {
        return { ok: true, action: 'invalid_event', orderId: payment.id };
      }
      if (invoice.amount !== payment.amount * 100 || invoice.ccy !== config.paymentCurrencyCode) {
        await repository.markManualReview(payment.id);
        return { ok: true, action: 'amount_mismatch', orderId: payment.id, telegramId: payment.telegram_id };
      }

      const status = invoice.status ? PROVIDER_STATUS_MAP[invoice.status] : undefined;
      if (!status) return { ok: true, action: 'ignored', orderId: payment.id };

      if (status === 'failed') {
        if (payment.status !== 'created') return { ok: true, action: 'ignored', orderId: payment.id };
        await repository.markFailedByProvider(payment.id, config.paymentProvider);
        return { ok: true, action: 'failed', orderId: payment.id, telegramId: payment.telegram_id };
      }

      if (status === 'refunded') {
        if (payment.status === 'refunded') {
          return { ok: true, action: 'duplicate_refund', orderId: payment.id, telegramId: payment.telegram_id };
        }
        const refund = await repository.markRefunded(payment.id, config.paymentProvider);
        if (!refund.refunded) return { ok: true, action: 'ignored', orderId: payment.id };
        if (refund.stillActive) {
          return { ok: true, action: 'refunded_partial', orderId: payment.id, telegramId: payment.telegram_id };
        }
        const revoke = await accessService.revokeAccess(payment.telegram_id);
        if (!revoke.ok) throw new Error('Payment refund was recorded, but channel access removal failed');
        return { ok: true, action: 'refunded', orderId: payment.id, telegramId: payment.telegram_id, kickSkipped: revoke.skipped };
      }

      if (payment.status === 'failed') {
        await repository.markManualReview(payment.id);
        return { ok: true, action: 'late_success_manual_review', orderId: payment.id, telegramId: payment.telegram_id };
      }
      if (payment.status === 'refunded' || payment.status === 'manual_review') {
        return { ok: true, action: 'ignored', orderId: payment.id };
      }

      const applied = await repository.activatePaidPayment({
        orderId: payment.id, amount: payment.amount, currency: payment.currency, externalId: event.invoiceId, provider: config.paymentProvider,
      });
      const refreshedPayment = await repository.findByOrderId(payment.id);
      if (!applied && refreshedPayment?.status !== 'paid') return { ok: true, action: 'ignored', orderId: payment.id };

      const subscription = await subscriptionRepository.findCurrent(payment.telegram_id);
      if (!subscription || subscription.status === 'cancelled' || !['active', 'expiring'].includes(subscription.status)) {
        await repository.markManualReview(payment.id);
        return { ok: true, action: 'late_success_manual_review', orderId: payment.id, telegramId: payment.telegram_id };
      }

      await accessService.deliverAccess(subscription, payment.telegram_id);
      let referrerId: string | undefined;
      if (applied && payment.amount > 0 && promoRepository) {
        const claimedReferrer = await promoRepository.claimReferralBonus(payment.telegram_id);
        if (claimedReferrer) {
          await promoRepository.grantBonusDays(claimedReferrer, REFERRAL_BONUS_DAYS, 'referral', `Реферальний бонус (+${REFERRAL_BONUS_DAYS} дн.)`, config.paymentCurrency);
          referrerId = claimedReferrer;
        }
      }
      return { ok: true, action: applied ? 'paid' : 'duplicate_paid', orderId: payment.id, telegramId: payment.telegram_id, referrerId };
    },
  };
}
