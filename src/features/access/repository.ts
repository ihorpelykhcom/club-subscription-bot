import type { InviteRecord, LastInviteRecord } from '../../shared/types.ts';

export interface AccessRepository {
  findCurrentInvite(subscriptionId: number): Promise<InviteRecord | null>;
  saveInvite(subscriptionId: number, inviteUrl: string, expiresAt: number): Promise<number>;
  revokeInvite(inviteId: number): Promise<void>;
  findLastInvite(subscriptionId: number): Promise<LastInviteRecord | null>;
  listActiveSubscribers(at: number): Promise<Array<{ telegram_id: string }>>;
}

export function createAccessRepository(db: D1Database): AccessRepository {
  return {
    async findCurrentInvite(subscriptionId: number): Promise<InviteRecord | null> {
      return db.prepare(`SELECT id, invite_link, expires_at, created_at
        FROM club_invites WHERE subscription_id = ? AND revoked_at IS NULL
        ORDER BY id DESC LIMIT 1`).bind(subscriptionId).first<InviteRecord>();
    },

    async saveInvite(subscriptionId: number, inviteUrl: string, expiresAt: number): Promise<number> {
      const result = await db.prepare(`INSERT INTO club_invites(subscription_id, invite_link, expires_at)
        VALUES (?, ?, ?)`).bind(subscriptionId, inviteUrl, expiresAt).run();
      return result.meta.last_row_id;
    },

    async revokeInvite(inviteId: number): Promise<void> {
      await db.prepare('UPDATE club_invites SET revoked_at = unixepoch() WHERE id = ? AND revoked_at IS NULL')
        .bind(inviteId).run();
    },

    async findLastInvite(subscriptionId: number): Promise<LastInviteRecord | null> {
      return db.prepare('SELECT id, created_at FROM club_invites WHERE subscription_id = ? ORDER BY id DESC LIMIT 1')
        .bind(subscriptionId).first<LastInviteRecord>();
    },

    async listActiveSubscribers(at: number): Promise<Array<{ telegram_id: string }>> {
      const { results } = await db.prepare(`SELECT telegram_id FROM club_subscriptions
        WHERE status IN ('active','expiring') AND ends_at > ?`).bind(at).all<{ telegram_id: string }>();
      return results;
    },
  };
}
