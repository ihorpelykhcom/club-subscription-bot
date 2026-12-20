-- Additive enhancements: promo codes, gift codes, trial, referrals, retention feedback, and concurrency locks.
ALTER TABLE club_users ADD COLUMN trial_used INTEGER NOT NULL DEFAULT 0 CHECK(trial_used IN (0, 1));
ALTER TABLE club_users ADD COLUMN referred_by TEXT;
ALTER TABLE club_users ADD COLUMN referral_bonus_granted INTEGER NOT NULL DEFAULT 0 CHECK(referral_bonus_granted IN (0, 1));
ALTER TABLE club_users ADD COLUMN pending_promo_code TEXT;

ALTER TABLE club_subscriptions ADD COLUMN cancel_reason TEXT;

ALTER TABLE club_payments ADD COLUMN promo_code TEXT;
ALTER TABLE club_payments ADD COLUMN discount_amount INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS club_promo_codes (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  percent_off INTEGER NOT NULL CHECK(percent_off > 0 AND percent_off <= 100),
  max_uses INTEGER CHECK(max_uses IS NULL OR max_uses > 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK(used_count >= 0),
  expires_at INTEGER,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS club_gift_codes (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  duration_days INTEGER NOT NULL CHECK(duration_days > 0),
  created_by TEXT NOT NULL,
  redeemed_by TEXT,
  redeemed_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS club_gift_codes_code ON club_gift_codes(code);

CREATE TABLE IF NOT EXISTS club_checkout_locks (
  telegram_id TEXT PRIMARY KEY,
  locked_until INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS club_invite_locks (
  telegram_id TEXT PRIMARY KEY,
  locked_until INTEGER NOT NULL
);
