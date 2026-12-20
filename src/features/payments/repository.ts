import { nowSeconds } from '../../shared/time.ts';
import type {
  PaginatedResult,
  Payment,
  PaymentListItem,
  Plan,
  ReusableCheckout,
  Subscription,
} from '../../shared/types.ts';
import { recomputeEndsAtFromPeriods } from '../promos/math.ts';

export interface ActivatePaidPaymentInput {
  orderId: number;
  provider: string;
  amount: number;
  currency: string;
  externalId?: string | null;
}

export interface RefundResult {
  refunded: boolean;
  stillActive: boolean;
  endsAt: number | null;
}

export interface CreatePaymentOptions {
  amount?: number;
  promoCode?: string | null;
  discountAmount?: number;
  provider?: string;
}

export interface PaymentRepository {
  findReusableCheckout(telegramId: number | string, planId: number, provider: string, currency: string, minCreatedAt: number): Promise<ReusableCheckout | null>;
  findPendingByUser(telegramId: number | string, minCreatedAt: number): Promise<ReusableCheckout | null>;
  create(subscription: Pick<Subscription, 'id'>, telegramId: number | string, plan: Pick<Plan, 'id' | 'name' | 'duration_days' | 'price'>, provider: string, currency: string, options?: CreatePaymentOptions): Promise<Payment | null>;
  findByOrderId(orderId: number | string): Promise<Payment | null>;
  findByExternalId(externalId: string): Promise<Payment | null>;
  saveCheckoutUrl(paymentId: number, url: string, externalId?: string | null): Promise<void>;
  markFailed(paymentId: number): Promise<void>;
  markManualReview(paymentId: number): Promise<void>;
  markFailedByProvider(paymentId: number, provider: string): Promise<void>;
  activatePaidPayment(event: ActivatePaidPaymentInput): Promise<boolean>;
  markRefunded(orderId: number, provider: string): Promise<RefundResult>;
  listPage(page?: number, pageSize?: number): Promise<PaginatedResult<PaymentListItem>>;
}

interface CountRow {
  count: number;
}

interface PeriodStatusRow {
  payment_id: number;
  status: string;
  ends_at: number;
}

export function createPaymentRepository(db: D1Database): PaymentRepository {
  return {
    async findReusableCheckout(telegramId, planId, provider, currency, minCreatedAt): Promise<ReusableCheckout | null> {
      return db
        .prepare(`SELECT id, checkout_url, external_id FROM club_payments
          WHERE telegram_id = ? AND plan_id = ? AND provider = ? AND currency = ?
            AND status = 'created' AND checkout_url IS NOT NULL AND created_at >= ?
          ORDER BY id DESC LIMIT 1`)
        .bind(String(telegramId), planId, provider, currency, minCreatedAt)
        .first<ReusableCheckout>();
    },

    async findPendingByUser(telegramId, minCreatedAt): Promise<ReusableCheckout | null> {
      return db
        .prepare(`SELECT id, checkout_url, external_id FROM club_payments
          WHERE telegram_id = ? AND status = 'created' AND checkout_url IS NOT NULL AND created_at >= ?
          ORDER BY id DESC LIMIT 1`)
        .bind(String(telegramId), minCreatedAt)
        .first<ReusableCheckout>();
    },

    async create(subscription, telegramId, plan, provider, currency, options = {}): Promise<Payment | null> {
      const result = await db
        .prepare(`INSERT INTO club_payments(subscription_id, telegram_id, plan_id, plan_name,
            duration_days, provider, amount, currency, status, promo_code, discount_amount)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'created', ?, ?)`)
        .bind(subscription.id, String(telegramId), plan.id, plan.name, plan.duration_days,
          options.provider ?? provider, options.amount ?? plan.price, currency,
          options.promoCode ?? null, options.discountAmount ?? 0)
        .run();
      return this.findByOrderId(result.meta.last_row_id);
    },

    async findByOrderId(orderId): Promise<Payment | null> {
      return db
        .prepare(`SELECT id, subscription_id, telegram_id, plan_name, duration_days, provider, amount, currency,
            status, checkout_url, external_id, promo_code, discount_amount FROM club_payments WHERE id = ?`)
        .bind(Number(orderId))
        .first<Payment>();
    },

    async findByExternalId(externalId): Promise<Payment | null> {
      return db
        .prepare(`SELECT id, subscription_id, telegram_id, plan_name, duration_days, provider, amount, currency,
            status, checkout_url, external_id, promo_code, discount_amount FROM club_payments WHERE external_id = ? LIMIT 1`)
        .bind(externalId)
        .first<Payment>();
    },

    async saveCheckoutUrl(paymentId, url, externalId): Promise<void> {
      await db
        .prepare(`UPDATE club_payments SET checkout_url = ?, external_id = ?, updated_at = unixepoch()
          WHERE id = ? AND status = 'created'`)
        .bind(url, externalId ?? null, paymentId)
        .run();
    },

    async markFailed(paymentId): Promise<void> {
      await db
        .prepare(`UPDATE club_payments SET status = 'failed', updated_at = unixepoch()
          WHERE id = ? AND status = 'created'`).bind(paymentId).run();
    },

    async markManualReview(paymentId): Promise<void> {
      await db
        .prepare(`UPDATE club_payments SET status = 'manual_review', updated_at = unixepoch()
          WHERE id = ? AND status IN ('created','paid','failed')`).bind(paymentId).run();
    },

    async markFailedByProvider(paymentId, provider): Promise<void> {
      await db
        .prepare(`UPDATE club_payments SET status = 'failed', updated_at = unixepoch()
          WHERE id = ? AND provider = ? AND status = 'created'`).bind(paymentId, provider).run();
    },

    async activatePaidPayment(event): Promise<boolean> {
      const paidAt = nowSeconds();
      const results = await db.batch([
        db.prepare(`UPDATE club_payments SET status = 'paid', external_id = COALESCE(?, external_id),
          paid_at = ?, updated_at = unixepoch() WHERE id = ? AND provider = ? AND status = 'created'
          AND amount = ? AND currency = ?`)
          .bind(event.externalId ?? null, paidAt, event.orderId, event.provider, event.amount, event.currency),
        db.prepare(`INSERT OR IGNORE INTO club_subscription_periods(payment_id, subscription_id, starts_at, ends_at)
          SELECT p.id, p.subscription_id, MAX(COALESCE(s.ends_at, 0), ?),
          MAX(COALESCE(s.ends_at, 0), ?) + p.duration_days * 86400
          FROM club_payments p JOIN club_subscriptions s ON s.id = p.subscription_id
          WHERE p.id = ? AND p.status = 'paid' AND s.status != 'cancelled'`)
          .bind(paidAt, paidAt, event.orderId),
        db.prepare(`UPDATE club_subscriptions SET
          plan_id = (SELECT plan_id FROM club_payments WHERE id = ?),
          plan_name = (SELECT plan_name FROM club_payments WHERE id = ?),
          starts_at = CASE WHEN starts_at IS NULL THEN (SELECT starts_at FROM club_subscription_periods WHERE payment_id = ?)
            ELSE MIN(starts_at, (SELECT starts_at FROM club_subscription_periods WHERE payment_id = ?)) END,
          ends_at = MAX(COALESCE(ends_at, 0), (SELECT ends_at FROM club_subscription_periods WHERE payment_id = ?)),
          status = CASE WHEN MAX(COALESCE(ends_at, 0), (SELECT ends_at FROM club_subscription_periods WHERE payment_id = ?)) > ?
            THEN 'active' ELSE 'expired' END,
          updated_at = unixepoch()
          WHERE id = (SELECT subscription_id FROM club_subscription_periods WHERE payment_id = ?)
            AND status != 'cancelled'`)
          .bind(event.orderId, event.orderId, event.orderId, event.orderId, event.orderId, event.orderId, paidAt, event.orderId),
        db.prepare(`UPDATE club_promo_codes SET used_count = used_count + 1
          WHERE code = (SELECT promo_code FROM club_payments WHERE id = ? AND status = 'paid' AND promo_code IS NOT NULL)`).bind(event.orderId),
        db.prepare(`UPDATE club_users SET pending_promo_code = NULL, updated_at = unixepoch()
          WHERE telegram_id = (SELECT telegram_id FROM club_payments WHERE id = ? AND status = 'paid' AND promo_code IS NOT NULL)`).bind(event.orderId),
      ]);
      return results[0]?.meta?.changes === 1;
    },

    async markRefunded(orderId, provider): Promise<RefundResult> {
      const refundedAt = nowSeconds();
      const upd = await db.prepare(`UPDATE club_payments SET status = 'refunded', updated_at = unixepoch()
        WHERE id = ? AND provider = ? AND status = 'paid'`).bind(orderId, provider).run();
      if ((upd.meta?.changes ?? 0) !== 1) return { refunded: false, stillActive: false, endsAt: null };
      const payment = await db.prepare('SELECT subscription_id FROM club_payments WHERE id = ?')
        .bind(orderId).first<{ subscription_id: number }>();
      if (!payment) return { refunded: true, stillActive: false, endsAt: refundedAt };
      const { results } = await db.prepare(`SELECT sp.payment_id, p.status, sp.ends_at
        FROM club_subscription_periods sp JOIN club_payments p ON p.id = sp.payment_id
        WHERE sp.subscription_id = ?`).bind(payment.subscription_id).all<PeriodStatusRow>();
      const recomputed = recomputeEndsAtFromPeriods(
        results.map((r) => ({ paymentId: r.payment_id, status: r.status, endsAt: r.ends_at })),
        refundedAt,
      );
      await db.prepare(`UPDATE club_subscriptions SET status = ?, ends_at = ?, updated_at = unixepoch()
        WHERE id = ?`).bind(recomputed.stillActive ? 'active' : 'cancelled', recomputed.endsAt, payment.subscription_id).run();
      return { refunded: true, stillActive: recomputed.stillActive, endsAt: recomputed.endsAt };
    },

    async listPage(page = 0, pageSize = 10): Promise<PaginatedResult<PaymentListItem>> {
      const offset = page * pageSize;
      const [countRes, rowsRes] = await db.batch([
        db.prepare('SELECT COUNT(*) AS count FROM club_payments'),
        db.prepare(`SELECT id, telegram_id, plan_name, amount, currency, status, created_at, paid_at
          FROM club_payments ORDER BY id DESC LIMIT ? OFFSET ?`).bind(pageSize, offset),
      ]);
      return { total: (countRes.results as CountRow[])[0]?.count ?? 0, items: rowsRes.results as PaymentListItem[] };
    },
  };
}
