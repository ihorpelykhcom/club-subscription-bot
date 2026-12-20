import { nowSeconds } from '../../shared/time.ts';
import type { GiftCode, PromoCode, Subscription, UserFlags } from '../../shared/types.ts';
import { generateGiftCode, normalizeCode } from './math.ts';

export interface CreatePromoInput {
  code: string;
  percentOff: number;
  maxUses: number | null;
  expiresAt: number | null;
}

export interface PromoRepository {
  listPromos(): Promise<PromoCode[]>;
  findPromoByCode(code: string): Promise<PromoCode | null>;
  createPromo(input: CreatePromoInput): Promise<PromoCode | null>;
  togglePromoActive(promoId: number): Promise<void>;
  setPendingPromo(telegramId: number | string, code: string | null): Promise<void>;
  getUserFlags(telegramId: number | string): Promise<UserFlags | null>;
  saveReferralIfEmpty(telegramId: number | string, referrerId: string): Promise<boolean>;
  claimTrial(telegramId: number | string, days: number, currency: string): Promise<Subscription | null>;
  createGiftCodes(adminId: number | string, durationDays: number, count: number): Promise<GiftCode[]>;
  redeemGiftCode(telegramId: number | string, rawCode: string, currency: string): Promise<{ ok: true; subscription: Subscription; days: number } | { ok: false; reason: 'invalid_or_used' }>;
  grantBonusDays(telegramId: number | string, days: number, provider: 'referral', planName: string, currency: string): Promise<Subscription | null>;
  claimReferralBonus(referredTelegramId: number | string): Promise<string | null>;
}

export function createPromoRepository(db: D1Database): PromoRepository {
  async function grantBonusDaysInternal(
    telegramId: number | string,
    days: number,
    provider: 'trial' | 'gift' | 'referral',
    planName: string,
    currency: string,
  ): Promise<Subscription | null> {
    const id = String(telegramId);
    const now = nowSeconds();
    const durationSec = days * 86400;
    await db.prepare(`INSERT INTO club_users(telegram_id, updated_at) VALUES (?, unixepoch())
      ON CONFLICT(telegram_id) DO UPDATE SET updated_at = unixepoch()`).bind(id).run();
    await db.prepare(`INSERT INTO club_subscriptions(telegram_id, plan_id, plan_name, status, starts_at, ends_at, updated_at)
      VALUES (?, NULL, ?, 'active', ?, ?, unixepoch())
      ON CONFLICT(telegram_id) DO UPDATE SET
        plan_name = CASE WHEN club_subscriptions.status IN ('active','expiring') AND club_subscriptions.ends_at > ?
          THEN club_subscriptions.plan_name ELSE excluded.plan_name END,
        starts_at = CASE WHEN club_subscriptions.status IN ('active','expiring') AND club_subscriptions.ends_at > ?
          THEN club_subscriptions.starts_at ELSE excluded.starts_at END,
        ends_at = CASE WHEN club_subscriptions.status IN ('active','expiring') AND club_subscriptions.ends_at > ?
          THEN club_subscriptions.ends_at + ? ELSE excluded.ends_at END,
        status = 'active', updated_at = unixepoch()`)
      .bind(id, planName, now, now + durationSec, now, now, now, durationSec).run();
    const sub = await db.prepare(`SELECT id, telegram_id, plan_id, plan_name, status, starts_at, ends_at
      FROM club_subscriptions WHERE telegram_id = ?`).bind(id).first<Subscription>();
    if (!sub) return null;
    const payRes = await db.prepare(`INSERT INTO club_payments(subscription_id, telegram_id, plan_id, plan_name,
        duration_days, provider, amount, currency, status, paid_at)
      VALUES (?, ?, NULL, ?, ?, ?, 0, ?, 'paid', ?)`).bind(sub.id, id, planName, days, provider, currency, now).run();
    const periodStart = Math.max(now, sub.ends_at - durationSec);
    await db.prepare(`INSERT INTO club_subscription_periods(payment_id, subscription_id, starts_at, ends_at)
      VALUES (?, ?, ?, ?)`).bind(payRes.meta.last_row_id, sub.id, periodStart, sub.ends_at).run();
    return sub;
  }

  return {
    async listPromos(): Promise<PromoCode[]> {
      const { results } = await db.prepare(`SELECT id, code, percent_off, max_uses, used_count, expires_at, active
        FROM club_promo_codes ORDER BY active DESC, id DESC LIMIT 30`).all<PromoCode>();
      return results;
    },

    async findPromoByCode(rawCode: string): Promise<PromoCode | null> {
      const code = normalizeCode(rawCode);
      if (!code) return null;
      return db.prepare(`SELECT id, code, percent_off, max_uses, used_count, expires_at, active
        FROM club_promo_codes WHERE code = ?`).bind(code).first<PromoCode>();
    },

    async createPromo({ code: rawCode, percentOff, maxUses, expiresAt }: CreatePromoInput): Promise<PromoCode | null> {
      const code = normalizeCode(rawCode);
      if (!code) return null;
      await db.prepare(`INSERT INTO club_promo_codes(code, percent_off, max_uses, expires_at, active)
        VALUES (?, ?, ?, ?, 1)`).bind(code, percentOff, maxUses, expiresAt).run();
      return this.findPromoByCode(code);
    },

    async togglePromoActive(promoId: number): Promise<void> {
      await db.prepare('UPDATE club_promo_codes SET active = CASE WHEN active = 1 THEN 0 ELSE 1 END WHERE id = ?')
        .bind(promoId).run();
    },

    async setPendingPromo(telegramId, code): Promise<void> {
      await db.prepare('UPDATE club_users SET pending_promo_code = ?, updated_at = unixepoch() WHERE telegram_id = ?')
        .bind(code ? normalizeCode(code) : null, String(telegramId)).run();
    },

    async getUserFlags(telegramId): Promise<UserFlags | null> {
      return db.prepare(`SELECT telegram_id, trial_used, referred_by, referral_bonus_granted, pending_promo_code
        FROM club_users WHERE telegram_id = ?`).bind(String(telegramId)).first<UserFlags>();
    },

    async saveReferralIfEmpty(telegramId, referrerId): Promise<boolean> {
      const id = String(telegramId);
      if (!/^\d+$/.test(referrerId) || id === referrerId) return false;
      const result = await db.prepare(`UPDATE club_users SET referred_by = ?, updated_at = unixepoch()
        WHERE telegram_id = ? AND referred_by IS NULL`).bind(referrerId, id).run();
      return (result.meta?.changes ?? 0) === 1;
    },

    async claimTrial(telegramId, days, currency): Promise<Subscription | null> {
      const claimed = await db.prepare(`UPDATE club_users SET trial_used = 1, updated_at = unixepoch()
        WHERE telegram_id = ? AND trial_used = 0`).bind(String(telegramId)).run();
      if ((claimed.meta?.changes ?? 0) !== 1) return null;
      return grantBonusDaysInternal(telegramId, days, 'trial', `Тріал (${days} дн.)`, currency);
    },

    async createGiftCodes(adminId, durationDays, count): Promise<GiftCode[]> {
      const created: GiftCode[] = [];
      for (let i = 0; i < count; i += 1) {
        const code = generateGiftCode();
        const res = await db.prepare(`INSERT INTO club_gift_codes(code, duration_days, created_by)
          VALUES (?, ?, ?)`).bind(code, durationDays, String(adminId)).run();
        created.push({
          id: res.meta.last_row_id,
          code,
          duration_days: durationDays,
          created_by: String(adminId),
          redeemed_by: null,
          redeemed_at: null,
        });
      }
      return created;
    },

    async redeemGiftCode(telegramId, rawCode, currency) {
      const code = normalizeCode(rawCode);
      if (!code) return { ok: false, reason: 'invalid_or_used' };
      const now = nowSeconds();
      const updated = await db.prepare(`UPDATE club_gift_codes SET redeemed_by = ?, redeemed_at = ?
        WHERE code = ? AND redeemed_by IS NULL`).bind(String(telegramId), now, code).run();
      if ((updated.meta?.changes ?? 0) !== 1) return { ok: false, reason: 'invalid_or_used' };
      const gift = await db.prepare('SELECT duration_days FROM club_gift_codes WHERE code = ?')
        .bind(code).first<{ duration_days: number }>();
      if (!gift) return { ok: false, reason: 'invalid_or_used' };
      const subscription = await grantBonusDaysInternal(
        telegramId,
        gift.duration_days,
        'gift',
        `Подарунок (${gift.duration_days} дн.)`,
        currency,
      );
      if (!subscription) return { ok: false, reason: 'invalid_or_used' };
      return { ok: true, subscription, days: gift.duration_days };
    },

    grantBonusDays: (telegramId, days, provider, planName, currency) =>
      grantBonusDaysInternal(telegramId, days, provider, planName, currency),

    async claimReferralBonus(referredTelegramId): Promise<string | null> {
      const user = await this.getUserFlags(referredTelegramId);
      if (!user || !user.referred_by || user.referral_bonus_granted === 1) return null;
      const updated = await db.prepare(`UPDATE club_users SET referral_bonus_granted = 1, updated_at = unixepoch()
        WHERE telegram_id = ? AND referral_bonus_granted = 0`).bind(String(referredTelegramId)).run();
      return (updated.meta?.changes ?? 0) === 1 ? user.referred_by : null;
    },
  };
}
