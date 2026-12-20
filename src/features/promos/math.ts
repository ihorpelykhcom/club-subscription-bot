import type { AnalyticsExportRow, PromoCode } from '../../shared/types.ts';

export const TRIAL_DURATION_DAYS = 3;
export const REFERRAL_BONUS_DAYS = 7;

export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

export function isPromoCodeUsable(promo: PromoCode | null, now: number): boolean {
  if (!promo || promo.active !== 1) return false;
  if (promo.expires_at !== null && promo.expires_at <= now) return false;
  if (promo.max_uses !== null && promo.used_count >= promo.max_uses) return false;
  return true;
}

export interface DiscountResult {
  finalPrice: number;
  discountAmount: number;
  appliedPercent: number;
}

export function calculateDiscountedPrice(price: number, percentOff: number): DiscountResult {
  const safePrice = Math.max(0, Math.round(price));
  const safePercent = Math.min(100, Math.max(0, Math.round(percentOff)));
  const discountAmount = Math.round((safePrice * safePercent) / 100);
  const finalPrice = Math.max(0, safePrice - discountAmount);
  return { finalPrice, discountAmount, appliedPercent: safePercent };
}

export interface PeriodLike {
  paymentId: number;
  status: string;
  endsAt: number;
}

export function recomputeEndsAtFromPeriods(
  periods: readonly PeriodLike[],
  now: number,
): { stillActive: boolean; endsAt: number } {
  let maxEnd = 0;
  for (const period of periods) {
    if (period.status === 'paid' && period.endsAt > maxEnd) {
      maxEnd = period.endsAt;
    }
  }
  if (maxEnd > now) {
    return { stillActive: true, endsAt: maxEnd };
  }
  return { stillActive: false, endsAt: now };
}

export function generateGiftCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const part = (offset: number): string =>
    Array.from(bytes.slice(offset, offset + 4), (b) => chars[b % chars.length]).join('');
  return `CLUB-${part(0)}-${part(4)}`;
}

export function formatCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const escaped = str.replace(/"/g, '""');
  if (/[",\n\r]/.test(escaped) || /^[=+\-@]/.test(escaped)) {
    const safe = /^[=+\-@]/.test(escaped) ? `'${escaped}` : escaped;
    return `"${safe}"`;
  }
  return escaped;
}

export function buildAnalyticsCsv(rows: readonly AnalyticsExportRow[]): string {
  const header = ['telegram_id', 'username', 'status', 'plan_name', 'ends_at_iso', 'total_paid', 'currency'];
  const lines = [header.join(',')];
  for (const row of rows) {
    const endsIso = row.ends_at ? new Date(row.ends_at * 1000).toISOString() : '';
    lines.push([
      row.telegram_id,
      row.username ?? '',
      row.status ?? '',
      row.plan_name ?? '',
      endsIso,
      row.total_paid,
      row.currency ?? '',
    ].map(formatCsvCell).join(','));
  }
  return lines.join('\n');
}
