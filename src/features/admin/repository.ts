import { nowSeconds } from '../../shared/time.ts';
import type {
  AdminStats,
  AdminUserLookup,
  AnalyticsExportRow,
  PaginatedResult,
  Plan,
  RevenueRow,
  SubscriberListItem,
  Subscription,
} from '../../shared/types.ts';

interface CountRow {
  count: number;
}

interface MrrRow {
  mrr: number | null;
}

export interface AdminRepository {
  getStats(): Promise<AdminStats>;
  listAnalyticsExport(): Promise<AnalyticsExportRow[]>;
  findUser(query: string): Promise<AdminUserLookup | null>;
  listSubscribersPage(page?: number, pageSize?: number): Promise<PaginatedResult<SubscriberListItem>>;
  grantAccess(adminId: number | string, telegramId: number | string, plan: Plan): Promise<Subscription | null>;
  revokeAccess(adminId: number | string, telegramId: number | string): Promise<{ id: number } | null>;
}

export function createAdminRepository(db: D1Database): AdminRepository {
  return {
    async getStats(): Promise<AdminStats> {
      const now = nowSeconds();
      const weekAgo = now - 7 * 86400;
      const monthAgo = now - 30 * 86400;
      const [
        activeRes, expiringRes, expiredTotalRes, newUsersRes, expiredMonthRes,
        totalUsersRes, payingUsersRes, mrrRes, revenueRes, revenueAllRes,
      ] = await db.batch([
        db.prepare(`SELECT COUNT(*) AS count FROM club_subscriptions WHERE status = 'active' AND ends_at > ?`).bind(now),
        db.prepare(`SELECT COUNT(*) AS count FROM club_subscriptions WHERE status = 'expiring' AND ends_at > ?`).bind(now),
        db.prepare(`SELECT COUNT(*) AS count FROM club_subscriptions WHERE status = 'expired' OR (status IN ('active','expiring') AND ends_at <= ?)`).bind(now),
        db.prepare('SELECT COUNT(*) AS count FROM club_users WHERE created_at >= ?').bind(weekAgo),
        db.prepare("SELECT COUNT(*) AS count FROM club_subscriptions WHERE status = 'expired' AND updated_at >= ?").bind(monthAgo),
        db.prepare('SELECT COUNT(*) AS count FROM club_users'),
        db.prepare("SELECT COUNT(DISTINCT telegram_id) AS count FROM club_payments WHERE status = 'paid' AND amount > 0"),
        db.prepare(`SELECT SUM(CASE WHEN pl.duration_days > 0 THEN pl.price * 30.0 / pl.duration_days ELSE 0 END) AS mrr
          FROM club_subscriptions s JOIN club_plans pl ON pl.id = s.plan_id
          WHERE s.status IN ('active','expiring') AND s.ends_at > ?`).bind(now),
        db.prepare(`SELECT currency, SUM(amount) AS amount, COUNT(*) AS count FROM club_payments
          WHERE status = 'paid' AND amount > 0 AND paid_at >= ? GROUP BY currency`).bind(monthAgo),
        db.prepare(`SELECT currency, SUM(amount) AS amount, COUNT(*) AS count FROM club_payments
          WHERE status = 'paid' AND amount > 0 GROUP BY currency`),
      ]);
      const activeCount = (activeRes.results as CountRow[])[0]?.count ?? 0;
      const expiringCount = (expiringRes.results as CountRow[])[0]?.count ?? 0;
      const expiredCount = (expiredTotalRes.results as CountRow[])[0]?.count ?? 0;
      const newUsersThisWeek = (newUsersRes.results as CountRow[])[0]?.count ?? 0;
      const expiredThisMonth = (expiredMonthRes.results as CountRow[])[0]?.count ?? 0;
      const totalUsers = (totalUsersRes.results as CountRow[])[0]?.count ?? 0;
      const payingUsers = (payingUsersRes.results as CountRow[])[0]?.count ?? 0;
      const conversionPercent = totalUsers > 0 ? Math.round((payingUsers / totalUsers) * 1000) / 10 : 0;
      const mrrEstimate = Math.round(((mrrRes.results as MrrRow[])[0]?.mrr ?? 0) * 100) / 100;
      return {
        activeCount: activeCount + expiringCount,
        expiringCount,
        expiredCount,
        newUsersThisWeek,
        expiredThisMonth,
        totalUsers,
        payingUsers,
        conversionPercent,
        mrrEstimate,
        revenue: revenueRes.results as RevenueRow[],
        revenueAllTime: revenueAllRes.results as RevenueRow[],
      };
    },

    async listAnalyticsExport(): Promise<AnalyticsExportRow[]> {
      const { results } = await db.prepare(`SELECT u.telegram_id, u.username, s.status, s.plan_name, s.ends_at,
          COALESCE(SUM(CASE WHEN p.status = 'paid' THEN p.amount ELSE 0 END), 0) AS total_paid,
          MAX(p.currency) AS currency
        FROM club_users u
        LEFT JOIN club_subscriptions s ON s.telegram_id = u.telegram_id
        LEFT JOIN club_payments p ON p.telegram_id = u.telegram_id AND p.amount > 0
        GROUP BY u.telegram_id
        ORDER BY u.created_at DESC
        LIMIT 5000`).all<AnalyticsExportRow>();
      return results;
    },

    async findUser(query: string): Promise<AdminUserLookup | null> {
      const normalized = String(query).trim().replace(/^@/, '');
      return db
        .prepare(`SELECT u.telegram_id, u.username, u.first_name, s.plan_name, s.status, s.ends_at
          FROM club_users u LEFT JOIN club_subscriptions s ON s.telegram_id = u.telegram_id
          WHERE u.telegram_id = ? OR LOWER(u.username) = LOWER(?) LIMIT 1`)
        .bind(normalized, normalized)
        .first<AdminUserLookup>();
    },

    async listSubscribersPage(page = 0, pageSize = 10): Promise<PaginatedResult<SubscriberListItem>> {
      const now = nowSeconds();
      const offset = page * pageSize;
      const [countRes, rowsRes] = await db.batch([
        db.prepare(`SELECT COUNT(*) AS count FROM club_subscriptions
          WHERE status IN ('active','expiring') AND ends_at > ?`).bind(now),
        db.prepare(`SELECT s.telegram_id, u.username, s.plan_name, s.status, s.ends_at
          FROM club_subscriptions s LEFT JOIN club_users u ON u.telegram_id = s.telegram_id
          WHERE s.status IN ('active','expiring') AND s.ends_at > ?
          ORDER BY s.ends_at LIMIT ? OFFSET ?`).bind(now, pageSize, offset),
      ]);
      return {
        total: (countRes.results as CountRow[])[0]?.count ?? 0,
        items: rowsRes.results as SubscriberListItem[],
      };
    },

    async grantAccess(adminId: number | string, telegramId: number | string, plan: Plan): Promise<Subscription | null> {
      const now = nowSeconds();
      const endsAt = now + plan.duration_days * 86400;
      await db.batch([
        db.prepare(`INSERT INTO club_users(telegram_id, updated_at) VALUES (?, unixepoch())
          ON CONFLICT(telegram_id) DO UPDATE SET updated_at = unixepoch()`).bind(String(telegramId)),
        db.prepare(`INSERT INTO club_subscriptions(telegram_id, plan_id, plan_name, status, starts_at, ends_at, updated_at)
          VALUES (?, ?, ?, 'active', ?, ?, unixepoch())
          ON CONFLICT(telegram_id) DO UPDATE SET plan_id = excluded.plan_id, plan_name = excluded.plan_name,
          starts_at = CASE WHEN club_subscriptions.status IN ('active','expiring') AND club_subscriptions.ends_at > ?
            THEN club_subscriptions.starts_at ELSE excluded.starts_at END,
          ends_at = CASE WHEN club_subscriptions.status IN ('active','expiring') AND club_subscriptions.ends_at > ?
            THEN club_subscriptions.ends_at + ? ELSE excluded.ends_at END,
          status = 'active', updated_at = unixepoch()`)
          .bind(String(telegramId), plan.id, plan.name, now, endsAt, now, now, plan.duration_days * 86400),
        db.prepare(`INSERT INTO club_admin_audit(admin_telegram_id, action, target_telegram_id, details)
          VALUES (?, 'grant_access', ?, ?)`).bind(
            String(adminId),
            String(telegramId),
            JSON.stringify({ planId: plan.id, planName: plan.name, durationDays: plan.duration_days }),
          ),
      ]);
      return db
        .prepare(`SELECT id, telegram_id, plan_name, status, starts_at, ends_at
          FROM club_subscriptions WHERE telegram_id = ?`)
        .bind(String(telegramId))
        .first<Subscription>();
    },

    async revokeAccess(adminId: number | string, telegramId: number | string): Promise<{ id: number } | null> {
      const now = nowSeconds();
      const subscription = await db
        .prepare('SELECT id FROM club_subscriptions WHERE telegram_id = ?')
        .bind(String(telegramId))
        .first<{ id: number }>();
      if (!subscription) return null;
      const updateRes = await db
        .prepare(`UPDATE club_subscriptions SET status = 'cancelled', ends_at = ?, updated_at = unixepoch()
          WHERE telegram_id = ? AND status IN ('active','expiring','pending','grace')`)
        .bind(now, String(telegramId))
        .run();
      if ((updateRes.meta?.changes ?? 0) === 1) {
        await db
          .prepare(`INSERT INTO club_admin_audit(admin_telegram_id, action, target_telegram_id, details)
            VALUES (?, 'manual_kick', ?, '{}')`)
          .bind(String(adminId), String(telegramId))
          .run();
      }
      return subscription;
    },
  };
}
