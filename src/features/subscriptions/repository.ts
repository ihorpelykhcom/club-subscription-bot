import { nowSeconds } from '../../shared/time.ts';
import type {
  NotificationType,
  PendingNotification,
  Plan,
  Subscription,
  TelegramUserInput,
} from '../../shared/types.ts';

export const MAX_NOTIFICATION_ATTEMPTS = 3;

export interface NotificationRecord {
  id: number;
  status: string;
}

export interface NotificationFailureResult {
  attempts: number;
  markedFailed: boolean;
}

export interface SubscriptionRepository {
  saveTelegramUser(user: TelegramUserInput): Promise<void>;
  findCurrent(telegramId: number | string): Promise<Subscription | null>;
  findActive(telegramId: number | string, at?: number): Promise<Subscription | null>;
  createPending(telegramId: number | string, plan: Pick<Plan, 'id' | 'name'>): Promise<Subscription | null>;
  cancelSubscription(telegramId: number | string, reason?: string | null): Promise<boolean>;
  hasValidAccess(telegramId: number | string, at?: number): Promise<boolean>;
  listExpiringBetween(start: number, end: number): Promise<Subscription[]>;
  markExpiring(subscriptionId: number): Promise<void>;
  listExpired(at: number): Promise<Subscription[]>;
  markExpired(subscriptionId: number, at: number): Promise<void>;
  createNotification(subscriptionId: number, type: NotificationType, periodEndsAt: number): Promise<NotificationRecord | null>;
  listPendingNotifications(limit?: number): Promise<PendingNotification[]>;
  markNotificationSent(id: number): Promise<void>;
  markNotificationFailed(id: number, permanent?: boolean): Promise<NotificationFailureResult>;
}

export function createSubscriptionRepository(db: D1Database): SubscriptionRepository {
  return {
    async saveTelegramUser(user: TelegramUserInput): Promise<void> {
      await db.prepare(`INSERT INTO club_users(telegram_id, username, first_name, updated_at)
        VALUES (?, ?, ?, unixepoch()) ON CONFLICT(telegram_id) DO UPDATE SET
        username = excluded.username, first_name = excluded.first_name, updated_at = unixepoch()`)
        .bind(String(user.id), user.username ?? null, user.first_name ?? null).run();
    },

    async findCurrent(telegramId: number | string): Promise<Subscription | null> {
      return db.prepare(`SELECT id, telegram_id, plan_id, plan_name, status, starts_at, ends_at
        FROM club_subscriptions WHERE telegram_id = ?`).bind(String(telegramId)).first<Subscription>();
    },

    async findActive(telegramId: number | string, at = nowSeconds()): Promise<Subscription | null> {
      return db.prepare(`SELECT id, telegram_id, plan_id, plan_name, status, starts_at, ends_at
        FROM club_subscriptions WHERE telegram_id = ? AND status IN ('active','expiring') AND ends_at > ?`)
        .bind(String(telegramId), at).first<Subscription>();
    },

    async createPending(telegramId: number | string, plan: Pick<Plan, 'id' | 'name'>): Promise<Subscription | null> {
      const now = nowSeconds();
      await db.prepare(`INSERT INTO club_subscriptions(telegram_id, plan_id, plan_name, status, starts_at, ends_at, updated_at)
        VALUES (?, ?, ?, 'pending', NULL, NULL, ?)
        ON CONFLICT(telegram_id) DO UPDATE SET
          plan_id = excluded.plan_id,
          plan_name = excluded.plan_name,
          status = 'pending',
          starts_at = NULL,
          ends_at = NULL,
          updated_at = excluded.updated_at
        WHERE club_subscriptions.status NOT IN ('active', 'expiring')
          OR club_subscriptions.ends_at IS NULL
          OR club_subscriptions.ends_at <= excluded.updated_at`)
        .bind(String(telegramId), plan.id, plan.name, now).run();
      return this.findCurrent(telegramId);
    },

    async cancelSubscription(telegramId: number | string, reason?: string | null): Promise<boolean> {
      const now = nowSeconds();
      const res = await db.prepare(`UPDATE club_subscriptions
        SET status = 'cancelled', ends_at = ?, cancel_reason = COALESCE(?, cancel_reason), updated_at = ?
        WHERE telegram_id = ? AND status IN ('active','expiring','grace')`)
        .bind(now, reason ?? null, now, String(telegramId)).run();
      return (res.meta?.changes ?? 0) === 1;
    },

    async hasValidAccess(telegramId: number | string, at = nowSeconds()): Promise<boolean> {
      return Boolean(await this.findActive(telegramId, at));
    },

    async listExpiringBetween(start: number, end: number): Promise<Subscription[]> {
      const { results } = await db.prepare(`SELECT id, telegram_id, plan_name, status, ends_at
        FROM club_subscriptions WHERE status IN ('active','expiring') AND ends_at BETWEEN ? AND ? ORDER BY ends_at`)
        .bind(start, end).all<Subscription>();
      return results;
    },

    async markExpiring(subscriptionId: number): Promise<void> {
      await db.prepare(`UPDATE club_subscriptions SET status = 'expiring', updated_at = unixepoch()
        WHERE id = ? AND status = 'active'`).bind(subscriptionId).run();
    },

    async listExpired(at: number): Promise<Subscription[]> {
      const { results } = await db.prepare(`SELECT id, telegram_id, plan_name, ends_at FROM club_subscriptions
        WHERE status IN ('active','expiring') AND ends_at <= ? ORDER BY ends_at`).bind(at).all<Subscription>();
      return results;
    },

    async markExpired(subscriptionId: number, at: number): Promise<void> {
      await db.prepare(`UPDATE club_subscriptions SET status = 'expired', updated_at = unixepoch()
        WHERE id = ? AND status IN ('active','expiring') AND ends_at <= ?`).bind(subscriptionId, at).run();
    },

    async createNotification(subscriptionId: number, type: NotificationType, periodEndsAt: number): Promise<NotificationRecord | null> {
      await db.prepare(`INSERT OR IGNORE INTO club_notifications(subscription_id, notification_type, reference_ends_at)
        VALUES (?, ?, ?)`).bind(subscriptionId, type, periodEndsAt).run();
      return db.prepare('SELECT id, status FROM club_notifications WHERE subscription_id = ? AND notification_type = ? AND reference_ends_at = ?')
        .bind(subscriptionId, type, periodEndsAt).first<NotificationRecord>();
    },

    async listPendingNotifications(limit = 100): Promise<PendingNotification[]> {
      const { results } = await db.prepare(`SELECT n.id, n.subscription_id, n.notification_type, s.telegram_id, s.ends_at
        FROM club_notifications n JOIN club_subscriptions s ON s.id = n.subscription_id
        WHERE n.status = 'pending' AND n.attempts < ? AND n.reference_ends_at = s.ends_at ORDER BY n.id LIMIT ?`)
        .bind(MAX_NOTIFICATION_ATTEMPTS, limit).all<PendingNotification>();
      return results;
    },

    async markNotificationSent(id: number): Promise<void> {
      await db.prepare(`UPDATE club_notifications SET status = 'sent', sent_at = unixepoch(), attempts = attempts + 1
        WHERE id = ? AND status = 'pending'`).bind(id).run();
    },

    async markNotificationFailed(id: number, permanent = false): Promise<NotificationFailureResult> {
      await db.prepare(`UPDATE club_notifications SET
          attempts = attempts + 1,
          status = CASE WHEN ? = 1 OR attempts + 1 >= ? THEN 'failed' ELSE 'pending' END
        WHERE id = ? AND status = 'pending'`)
        .bind(permanent ? 1 : 0, MAX_NOTIFICATION_ATTEMPTS, id).run();
      const row = await db.prepare('SELECT attempts, status FROM club_notifications WHERE id = ?')
        .bind(id).first<{ attempts: number; status: string }>();
      return { attempts: row?.attempts ?? MAX_NOTIFICATION_ATTEMPTS, markedFailed: row?.status === 'failed' };
    },
  };
}
