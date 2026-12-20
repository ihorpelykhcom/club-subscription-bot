export type LockTable = 'club_checkout_locks' | 'club_invite_locks';

export async function tryAcquireLock(
  db: D1Database,
  table: LockTable,
  telegramId: number | string,
  ttlSeconds: number,
  now = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const lockedUntil = now + ttlSeconds;
  const result = await db
    .prepare(`INSERT INTO ${table}(telegram_id, locked_until) VALUES (?, ?)
      ON CONFLICT(telegram_id) DO UPDATE SET locked_until = excluded.locked_until
      WHERE ${table}.locked_until <= ?`)
    .bind(String(telegramId), lockedUntil, now)
    .run();
  return (result.meta?.changes ?? 0) === 1;
}

export async function releaseLock(
  db: D1Database,
  table: LockTable,
  telegramId: number | string,
): Promise<void> {
  await db
    .prepare(`DELETE FROM ${table} WHERE telegram_id = ?`)
    .bind(String(telegramId))
    .run();
}
