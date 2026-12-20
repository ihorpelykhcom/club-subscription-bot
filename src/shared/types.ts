export type WaitUntilFn = (promise: Promise<unknown>) => void;

export interface TelegramUserInput {
  id: number | string;
  username?: string;
  first_name?: string;
}

export interface Plan {
  id: number;
  name: string;
  price: number;
  duration_days: number;
  description: string | null;
  active?: number;
}

export type SubscriptionStatus = 'active' | 'expiring' | 'expired' | 'cancelled' | 'pending' | 'grace';

export interface Subscription {
  id: number;
  telegram_id: string;
  plan_id?: number;
  plan_name: string;
  status: SubscriptionStatus;
  starts_at: number | null;
  ends_at: number;
}

export type PaymentStatus = 'created' | 'paid' | 'failed' | 'refunded' | 'manual_review';

export interface Payment {
  id: number;
  subscription_id: number;
  telegram_id: string;
  plan_name: string;
  duration_days: number;
  provider: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  checkout_url: string | null;
  external_id: string | null;
  promo_code?: string | null;
  discount_amount?: number;
}

export interface PaymentListItem {
  id: number;
  telegram_id: string;
  plan_name: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  created_at: number;
  paid_at: number | null;
}

export interface ReusableCheckout {
  id: number;
  checkout_url: string;
  external_id: string | null;
}

export interface InviteRecord {
  id: number;
  invite_link: string;
  expires_at: number;
  created_at: number;
}

export interface LastInviteRecord {
  id: number;
  created_at: number;
}

export type NotificationType = 'reminder_3d' | 'reminder_1d' | 'expired';

export interface PendingNotification {
  id: number;
  subscription_id: number;
  notification_type: NotificationType;
  telegram_id: string;
  ends_at: number;
}

export interface RevenueRow {
  currency: string;
  amount: number;
  count: number;
}

export interface AdminStats {
  activeCount: number;
  expiringCount: number;
  expiredCount: number;
  newUsersThisWeek: number;
  expiredThisMonth: number;
  totalUsers: number;
  payingUsers: number;
  conversionPercent: number;
  mrrEstimate: number;
  revenue: RevenueRow[];
  revenueAllTime: RevenueRow[];
}

export interface PromoCode {
  id: number;
  code: string;
  percent_off: number;
  max_uses: number | null;
  used_count: number;
  expires_at: number | null;
  active: number;
}

export interface GiftCode {
  id: number;
  code: string;
  duration_days: number;
  created_by: string;
  redeemed_by: string | null;
  redeemed_at: number | null;
}

export interface UserFlags {
  telegram_id: string;
  trial_used: number;
  referred_by: string | null;
  referral_bonus_granted: number;
  pending_promo_code: string | null;
}

export interface AnalyticsExportRow {
  telegram_id: string;
  username: string | null;
  status: string | null;
  plan_name: string | null;
  ends_at: number | null;
  total_paid: number;
  currency: string | null;
}

export interface AdminUserLookup {
  telegram_id: string;
  username: string | null;
  first_name: string | null;
  plan_name: string | null;
  status: SubscriptionStatus | null;
  ends_at: number | null;
}

export interface SubscriberListItem {
  telegram_id: string;
  username: string | null;
  plan_name: string;
  status: SubscriptionStatus;
  ends_at: number;
}

export interface PaginatedResult<T> {
  total: number;
  items: T[];
}
